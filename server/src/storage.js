import { randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'

// File storage for lab reports. Drivers share one contract: put(buffer) -> key, get(key) -> Buffer, remove(key).
//   STORAGE_DRIVER=db   (default) keeps files base64 in the lab_requests row (fine for development)
//   STORAGE_DRIVER=disk keeps files outside the database under STORAGE_DIR (a mounted/encrypted volume)
// To use S3/GCS/Supabase, add a driver with the same three methods; callers do not change.
// Keys are random hex generated here, never user input, so there is no path traversal.
const KEY = /^[0-9a-f]{32}$/

const disk = {
  name: 'disk',
  dir: () => path.resolve(process.env.STORAGE_DIR ?? './data/files'),
  async put(buf) {
    const key = randomBytes(16).toString('hex')
    await mkdir(this.dir(), { recursive: true })
    await writeFile(path.join(this.dir(), key), buf, { flag: 'wx', mode: 0o600 })
    return key
  },
  async get(key) {
    if (!KEY.test(key)) throw new Error('bad storage key')
    return readFile(path.join(this.dir(), key))
  },
  async remove(key) {
    if (KEY.test(key)) await rm(path.join(this.dir(), key), { force: true })
  },
}

export const storage = () => {
  const name = process.env.STORAGE_DRIVER ?? 'db'
  if (name === 'disk') return disk
  if (name === 'db') return null // inline in the database row
  throw new Error(`Unknown STORAGE_DRIVER "${name}"`)
}
export const readStored = (key) => disk.get(key)
