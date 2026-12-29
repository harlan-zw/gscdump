import type { HttpV1OperationDefinition } from '@gscdump/contracts/v1'
import { createGscdumpV1Documents, createGscdumpV1Protocol, listHttpOperations } from '@gscdump/contracts/v1'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

interface JsonSchema {
  $ref?: string
  $defs?: Record<string, JsonSchema>
  description?: string
  properties?: Record<string, JsonSchema>
  items?: JsonSchema
  anyOf?: JsonSchema[]
  oneOf?: JsonSchema[]
  allOf?: JsonSchema[]
}

// A caller copies these from an earlier answer and changes nothing in them, so
// one description is enough for all their fields.
const COPIED = new Set(['identity', 'preview'])

const operations: readonly HttpV1OperationDefinition[] = listHttpOperations(createGscdumpV1Protocol()).map(entry => entry.operation)

/** Every input of an operation by its path, with its description. */
function inputs(operation: HttpV1OperationDefinition): [path: string, description: string][] {
  return (['params', 'query', 'headers', 'body'] as const).flatMap((location) => {
    const schema = operation.request[location]
    if (!schema)
      return []
    const root = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as JsonSchema
    const seen = new Set<JsonSchema>()
    const found: [path: string, description: string][] = []
    const walk = (node: JsonSchema, path: string): void => {
      const resolved = node.$ref ? node.$ref === '#' ? root : root.$defs![node.$ref.slice('#/$defs/'.length)]! : node
      if (seen.has(resolved))
        return
      seen.add(resolved)
      for (const [name, property] of Object.entries(resolved.properties ?? {})) {
        const at = `${path}.${name}`
        found.push([at, property.description ?? ''])
        if (!COPIED.has(name))
          walk(property, at)
      }
      if (resolved.items)
        walk(resolved.items, path)
      for (const [index, option] of [...resolved.anyOf ?? [], ...resolved.oneOf ?? [], ...resolved.allOf ?? []].entries())
        walk(option, `${path}<${index}>`)
    }
    walk(root, `${operation.id} ${location}`)
    return found
  })
}

describe('the inputs of the hosted v1 operations', () => {
  it('all have a description', () => {
    expect(operations.flatMap(inputs).filter(([, description]) => !description).map(([path]) => path)).toEqual([])
  })

  it('are described in sentences that a person can read in one look', () => {
    expect(operations.flatMap(inputs).filter(([, description]) => description && !/^[A-Z0-9].{10,280}\.$/.test(description))).toEqual([])
  })

  it('have the same words for the same path input', () => {
    const words = new Map<string, Set<string>>()
    for (const [path, description] of operations.flatMap(inputs).filter(([path]) => / (?:params|headers)\./.test(path))) {
      const name = path.split('.').at(-1)!
      words.set(name, (words.get(name) ?? new Set()).add(description))
    }
    expect([...words].filter(([, descriptions]) => descriptions.size > 1)).toEqual([])
  })

  it('show their description on the parameter in the OpenAPI documents', () => {
    const documents = createGscdumpV1Documents() as Record<string, { paths?: Record<string, Record<string, { operationId: string, parameters: { name: string, description?: string, schema: JsonSchema }[] }>> }>
    const parameters = Object.values(documents)
      .flatMap(document => Object.values(document.paths ?? {}))
      .flatMap(path => Object.values(path))
      .flatMap(operation => operation.parameters.map(parameter => ({ at: `${operation.operationId} ${parameter.name}`, ...parameter })))
    expect(parameters.length).toBeGreaterThan(300)
    expect(parameters.filter(parameter => !parameter.description || parameter.schema.description).map(parameter => parameter.at)).toEqual([])
  })
})
