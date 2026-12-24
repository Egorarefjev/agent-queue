import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { once } from 'node:events'

// Ownership lasts only as long as the OS handle. Never unlink another runner's lock.
export async function acquireRunLock(root) {
  if(process.platform!=='win32') {
    // Abstract sockets are Linux-only and may be denied in sandboxes.
    // Use a file-backed OS lock, released even after SIGKILL. No stale PID cleanup.
    const {DatabaseSync}=await import('node:sqlite')
    // Briefly wait for simultaneous readers to release their shared locks during promotion.
    const lock=new DatabaseSync(join(root,'runner.lock.sqlite'), {timeout:100})
    try {lock.exec('BEGIN EXCLUSIVE')}
    catch(error) {
      lock.close()
      if(error.errcode===5) throw Error('Another run is active',{cause:error})
      throw error
    }
    return ()=>lock.close()
  }
  const key=createHash('sha256').update(realpathSync.native(root).toLowerCase()).digest('hex')
  const address='\\\\.\\pipe\\agent-queue-'+key
  const server = createServer(socket => socket.destroy())
  try {
    server.listen({path:address, exclusive:true})
    await once(server, 'listening')
  } catch (error) {
    if (error.code === 'EADDRINUSE' || error.code === 'EACCES') {
      throw Error('Another run is active', {cause:error})
    }
    throw error
  }
  return () => new Promise(resolve => server.close(resolve))
}
