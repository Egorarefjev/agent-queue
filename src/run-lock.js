import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { createServer } from 'node:net'
import { once } from 'node:events'

// Ownership lasts only as long as the OS handle. Never unlink another runner's lock.
export async function acquireRunLock(root) {
  const windows = process.platform === 'win32'
  const path = realpathSync.native(root)
  const key = createHash('sha256').update(windows ? path.toLowerCase() : path).digest('hex')
  const name = 'agent-queue-' + key
  const address = windows ? '\\\\.\\pipe\\' + name : '\0' + name
  const server = createServer(socket => socket.destroy())
  try {
    server.listen({path:address, exclusive:true})
    await once(server, 'listening')
  } catch (error) {
    if (error.code === 'EADDRINUSE' || (windows && error.code === 'EACCES')) {
      throw Error('Another run is active', {cause:error})
    }
    throw error
  }
  return () => new Promise(resolve => server.close(resolve))
}
