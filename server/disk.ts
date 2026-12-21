import { randomUUID } from 'node:crypto'
import { writeFileSync, renameSync, rmSync } from 'node:fs'

export function atomicJSON(path: string, value: unknown) {
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temp, JSON.stringify(value), { mode: 0o600, flag: 'wx', flush: true })
    renameSync(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
}
