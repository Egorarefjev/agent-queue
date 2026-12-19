import { executeRun } from '../src/runner.js'

const [, , root, id] = process.argv
process.once('message', async () => {
  try {
    await executeRun(root, id, {
      agent() {
        process.channel.ref() // Keep the simulated stalled agent alive independently of the lock.
        process.send('entered')
        return new Promise(() => {})
      },
    })
    process.send('unexpected completion')
  } catch (error) {
    process.send(error.message)
  }
  process.disconnect()
})
process.send('ready')
