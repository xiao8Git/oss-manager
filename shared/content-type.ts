// Accept concrete media types, including vendor subtypes and quoted parameters.
// An HTTP header must fit on one line. Ranges such as image/* are for Accept.
export const maxContentTypeLength = 512
export function validContentType(value: string): boolean {
  if (!value || value.length > maxContentTypeLength || /[^\x20-\x7e]/.test(value) || value.trim() !== value) return false
  const type = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}/i.exec(value)
  if (!type) return false
  const parameter = / *; *([a-z0-9!#$%&'*+.^_\x60|~-]+)=(?:[a-z0-9!#$%&'*+.^_\x60|~-]+|"(?:[^"\\]|\\.)*")/iy
  const names = new Set<string>()
  parameter.lastIndex = type[0].length
  while (parameter.lastIndex < value.length) {
    const match = parameter.exec(value)
    if (!match || names.has(match[1].toLowerCase())) return false
    names.add(match[1].toLowerCase())
  }
  return true
}
