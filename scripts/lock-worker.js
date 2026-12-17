import { executeRun } from '../src/runner.js'

const [, , root, id] = process.argv
process.once('message', async () => {
  try {
    await executeRun(root, id, {
      agent() {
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
