import { spawn, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'

const windows = process.platform === 'win32'
export function environment() {
  const keys = ['PATH','HOME','USERPROFILE','APPDATA','LOCALAPPDATA','SYSTEMROOT','TEMP',
    'TMP','TMPDIR','COMSPEC','PATHEXT','LANG','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME']
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => keys.includes(k.toUpperCase())))
}

export async function execute(cwd, [bin, ...args], { signal, line, outputLine, stderrLine, activity, env = {}, input, idle = 900000, windowsVerbatimArguments = false, stdoutLimit, timeout } = {}) {
  signal?.throwIfAborted()
  // npm is commonly a .cmd shim on Windows. Use npm's JS entrypoint instead of a shell.
  if (windows && bin === 'npm' && process.env.npm_execpath?.endsWith('npm-cli.js')) {
    args.unshift(process.env.npm_execpath)
    bin = 'node'
  }
  const child = spawn(bin, args, {
    cwd, detached: !windows, windowsHide: true, windowsVerbatimArguments, env: {...environment(), ...env},
  })
  let output = '', failure, timer, deadline, stdoutBytes=0
  const stdoutChunks=[]
  function stop(reason) {
    if (failure) return
    failure = reason
    if (!child.pid) return
    if (windows) spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'])
    else {
      try { process.kill(-child.pid, 'SIGKILL') } catch {}
    }
  }
  function reset() {
    clearTimeout(timer)
    timer = setTimeout(() => stop(Object.assign(Error(`Процесс не выводил данные ${idle/1000} с`),{code:'IDLE_TIMEOUT'})), idle)
  }
  const abort = () => stop(signal.reason)
  signal?.addEventListener('abort', abort, {once:true})
  reset()
  if(timeout) deadline=setTimeout(()=>stop(Error('Process time limit exceeded')),timeout)
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', chunk => {
      reset()
      if (activity) {
        try { activity() } catch (error) { stop(error) }
      }
      if(stdoutLimit && stream===child.stdout && !failure) {
        stdoutBytes+=chunk.length
        if(stdoutBytes>stdoutLimit) stop(Error('Captured output exceeded limit'))
        else stdoutChunks.push(chunk)
      }
      output = (output + chunk.toString()).slice(-5000)
    })
  }
  if (outputLine) for (const stream of [child.stdout,child.stderr]) {
    createInterface({input:stream,crlfDelay:Infinity}).on('line',value=>{
      try { outputLine(value) } catch(error) { stop(error) }
    })
  }
  if (stderrLine) createInterface({input:child.stderr,crlfDelay:Infinity}).on('line', value=>{
    try {stderrLine(value)} catch(error) {stop(error)}
  })
  if (line) createInterface({ input: child.stdout }).on('line', value => {
    if(failure) return
    try { line(value) } catch (error) { stop(error) }
  })
  child.stdin.on('error', () => {})
  child.stdin.end(input)
  try {
    const code = await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('close', resolve)
    })
    if (failure) throw failure
    return {code, output, ...(stdoutLimit?{stdout:Buffer.concat(stdoutChunks).toString('utf8')}:{})}
  } finally {
    clearTimeout(timer)
    clearTimeout(deadline)
    signal?.removeEventListener('abort', abort)
  }
}
