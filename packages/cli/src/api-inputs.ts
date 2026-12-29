import type { HttpV1OperationDefinition } from '@gscdump/contracts/v1/http'
import { z } from 'zod'

type Location = 'params' | 'query' | 'headers' | 'body'

/** One value that a caller can send, as plain data. */
export interface OperationInput {
  location: Location
  name: string
  /** The option of `gscdump api`, without its dashes. */
  flag: string
  required: boolean
  /** `list` holds strings. `json` is a value that needs JSON, such as an object. */
  type: 'boolean' | 'integer' | 'json' | 'list' | 'number' | 'string'
  description?: string
  options?: readonly string[]
  minimum?: number
  maximum?: number
  default?: unknown
}

interface JsonSchema {
  $ref?: string
  $defs?: Record<string, JsonSchema>
  type?: string
  enum?: unknown[]
  const?: unknown
  anyOf?: JsonSchema[]
  oneOf?: JsonSchema[]
  allOf?: JsonSchema[]
  items?: JsonSchema
  properties?: Record<string, JsonSchema>
  /** False for a closed object. A schema for one that takes other fields too. Absent when the server drops them. */
  additionalProperties?: boolean | JsonSchema
  required?: string[]
  description?: string
  default?: unknown
  minimum?: number
  exclusiveMinimum?: number
  maximum?: number
}

/** The CLI fills these itself: `--site` gives the Site, and the login gives the user. */
const RESOLVED_PARAMS = new Set(['siteId', 'userId'])

/** The SDK sends the correlation ID. */
const OWN_HEADERS = new Set(['x-request-id'])

const BOOLEAN_WORDS = new Set(['0', '1', 'true', 'false'])

function jsonSchemaOf(schema: z.ZodType, io: 'input' | 'output'): JsonSchema {
  return z.toJSONSchema(schema, { io, unrepresentable: 'any' }) as JsonSchema
}

const shapesOf = (schema: JsonSchema): JsonSchema[] => schema.anyOf ?? schema.oneOf ?? [schema]

function kebab(name: string): string {
  return name.replace(/^x-gscdump-/, '').replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)
}

/** A query carries text, so the contracts spell one boolean in several ways. */
function isBoolean(schema: JsonSchema): boolean {
  return shapesOf(schema).some(shape => shape.type === 'boolean')
    || Boolean(schema.enum?.every(value => BOOLEAN_WORDS.has(String(value))))
}

function typeOf(schema: JsonSchema): Pick<OperationInput, 'maximum' | 'minimum' | 'options' | 'type'> {
  if (isBoolean(schema))
    return { type: 'boolean' }
  const shapes = shapesOf(schema).filter(shape => shape.type !== 'null')
  const list = shapes.find(({ type }) => type === 'array')
  if (list)
    return list.items?.type === 'string' ? { type: 'list', ...(list.items.enum ? { options: list.items.enum.map(String) } : {}) } : { type: 'json' }
  // A query takes `20` as a number and as text. The number has the limits.
  const figure = shapes.find(({ type }) => type === 'integer' || type === 'number')
  if (figure) {
    const minimum = figure.minimum ?? (figure.exclusiveMinimum === undefined ? undefined : figure.exclusiveMinimum + (figure.type === 'integer' ? 1 : 0))
    return {
      type: figure.type as 'integer' | 'number',
      ...(minimum === undefined || minimum === Number.MIN_SAFE_INTEGER ? {} : { minimum }),
      // Zod gives every integer the largest safe one as its limit.
      ...(figure.maximum === undefined || figure.maximum === Number.MAX_SAFE_INTEGER ? {} : { maximum: figure.maximum }),
    }
  }
  const options = shapes.flatMap(shape => shape.enum ?? (shape.const === undefined ? [] : [shape.const]))
  if (options.length > 0 && shapes.every(shape => shape.enum || shape.const !== undefined))
    return { type: 'string', options: options.map(String) }
  return shapes.some(({ type }) => type === 'string') ? { type: 'string' } : { type: 'json' }
}

function fieldsOf(schema: JsonSchema, location: Location): OperationInput[] {
  return Object.entries(schema.properties ?? {}).map(([name, field]) => ({
    location,
    name,
    flag: kebab(name),
    required: schema.required?.includes(name) ?? false,
    ...typeOf(field),
    ...(field.description === undefined ? {} : { description: field.description }),
    ...(field.default === undefined ? {} : { default: field.default }),
  }))
}

/**
 * What an operation takes, from its request schemas. The CLI makes its options
 * from this. A body that is not one flat object has no options: it needs
 * `--body`.
 */
export function operationInputs({ request }: HttpV1OperationDefinition): OperationInput[] {
  const own = (['params', 'query', 'headers', 'body'] as const).flatMap(location => request[location] ? fieldsOf(jsonSchemaOf(request[location], 'input'), location) : [])
  return own.filter(({ location, name }) => !(location === 'params' && RESOLVED_PARAMS.has(name)) && !(location === 'headers' && OWN_HEADERS.has(name)))
}

/** The fields of each form that a body can take, when it is not one flat object. */
export function bodyShapes({ request }: HttpV1OperationDefinition): OperationInput[][] {
  const schema = request.body && jsonSchemaOf(request.body, 'input')
  return (schema?.oneOf ?? schema?.anyOf ?? []).map(shape => fieldsOf(shape, 'body'))
}

function resolve(schema: JsonSchema | undefined, root: JsonSchema): JsonSchema | undefined {
  return schema?.$ref ? root.$defs?.[schema.$ref.replace('#/$defs/', '')] : schema
}

function unreadKeys(input: JsonSchema | undefined, value: unknown, root: JsonSchema, path = ''): string[] {
  const schema = resolve(input, root)
  if (!schema)
    return []
  if (Array.isArray(value))
    return value.flatMap((entry, index) => unreadKeys(schema.items, entry, root, `${path}${index}.`))
  if (value === null || typeof value !== 'object')
    return []
  const options = schema.oneOf ?? schema.anyOf
  if (options) {
    // A constant such as `action: 'delete'` says which shape the caller means.
    const meant = options.filter(option => Object.entries(resolve(option, root)?.properties ?? {}).every(([key, { const: fixed }]) => fixed === undefined || fixed === (value as Record<string, unknown>)[key]))
    const unread = (meant.length ? meant : options).map(option => unreadKeys(option, value, root, path))
    return unread.toSorted((left, right) => left.length - right.length)[0] ?? []
  }
  const { properties, additionalProperties } = schema
  return properties
    ? Object.entries(value).flatMap(([key, entry]) => Object.hasOwn(properties, key) ? unreadKeys(properties[key], entry, root, `${path}${key}.`) : additionalProperties ? [] : [`${path}${key}`])
    : []
}

/**
 * The fields of a body that the operation does not read. A server can drop such
 * a field without a word, so a command that takes a whole body must refuse it.
 * Else `"dryRun": true` reads like a promise that nobody made.
 */
export function unreadBodyKeys({ request }: HttpV1OperationDefinition, body: unknown): string[] {
  const schema = request.body && jsonSchemaOf(request.body, 'input')
  return schema ? unreadKeys(schema, body, schema) : []
}

/** Whether an answer has this path, in any of its shapes. */
function answerHas(schema: JsonSchema | undefined, path: readonly string[], root: JsonSchema): boolean {
  const own = resolve(schema, root)
  if (!own)
    return false
  const [key, ...rest] = path
  if (key === undefined)
    return true
  return Boolean(own.properties?.[key] && answerHas(own.properties[key], rest, root))
    || [...own.anyOf ?? [], ...own.oneOf ?? [], ...own.allOf ?? []].some(shape => answerHas(shape, path, root))
}

export type Paging = 'offset' | 'cursor'

/** How a request names the next page, when the answer says that there is one. Null without both. */
export function pagingOf(operation: HttpV1OperationDefinition): Paging | null {
  const names = new Set(operationInputs(operation).map(({ name }) => name))
  const [response] = Object.values(operation.responses)
  if (!response || (!names.has('offset') && !names.has('cursor')))
    return null
  const schema = jsonSchemaOf(response.client, 'output')
  if (names.has('offset') && answerHas(schema, ['data', 'pagination', 'hasMore'], schema))
    return 'offset'
  return names.has('cursor') && answerHas(schema, ['data', 'page', 'nextCursor'], schema) ? 'cursor' : null
}
