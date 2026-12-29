function fileList(keys: string[]): string {
  return keys.length === 0
    ? '[]'
    : `[${keys.map(key => `'${key.replace(/'/g, '\'\'')}'`).join(', ')}]`
}

/** Replace each `{{NAME}}` in the SQL with its list of files. */
export function substituteNamedFiles(sql: string, sets: Record<string, string[]>): string {
  let out = sql
  for (const [name, keys] of Object.entries(sets))
    out = out.replace(new RegExp(`\\{\\{${name}\\}\\}`, 'g'), fileList(keys))
  return out
}
