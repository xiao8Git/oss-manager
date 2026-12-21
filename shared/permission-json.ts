export function record(value: unknown, name: string): Record<string, unknown> {
  if (value === null || Array.isArray(value) || typeof value !== 'object') throw new Error(name + ' 必须是 JSON 对象。')
  return value as Record<string, unknown>
}

// JSON.parse keeps only the last occurrence of a property. Silently dropping
// an earlier Principal, Effect or Grants would make permission review unsafe.
export function readDocument(text: string) {
  if (!text.trim()) throw new Error('请输入 JSON 内容。')
  if (text.length > 131072) throw new Error('JSON 内容过长，请检查输入。')
  let value: unknown
  try { value = JSON.parse(text) } catch (e) {
    const pos = /position (\d+)/.exec((e as Error).message)
    const line = text.slice(0, pos ? Number(pos[1]) : text.length).split('\n')
    throw new Error('JSON 格式错误' + (pos ? '，请检查第 ' + line.length + ' 行第 ' + (line.at(-1)!.length + 1) + ' 列' : '') + '。')
  }
  // Syntax is already valid. Skip quoted values and compare decoded field
  // names in the same object, including names containing Unicode escapes.
  const scope: Set<string>[] = []
  for (const [token] of text.matchAll(/[[\]{}]|"(?:\\.|[^"\\])*"\s*:?|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
    if (token === '{' || token === '[') {
      if (scope.length >= 40) throw new Error('JSON 嵌套层级过多。')
      scope.push(new Set())
    } else if (token === '}' || token === ']') scope.pop()
    else if (token.endsWith(':')) {
      const name: string = JSON.parse(token.slice(0, -1))
      if (scope.at(-1)!.has(name)) throw new Error('同一个对象包含重复字段 ' + name.slice(0, 64) + '。')
      scope.at(-1)!.add(name)
    } else if (!token.startsWith('"') && (!Number.isFinite(Number(token)) || Math.abs(Number(token)) > Number.MAX_SAFE_INTEGER)) {
      throw new Error('数字超出安全范围，账号或标识符请用带双引号的字符串表示。')
    }
  }
  return record(value, '最外层')
}

export function checked<T>(read: () => T): { data: T; error?: undefined } | { data?: undefined; error: string } {
  try { return { data: read() } }
  catch (e) { return { error: e instanceof Error ? e.message : '无法解析该 JSON。' } }
}
