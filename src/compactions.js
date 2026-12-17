import { execute } from './process.js'

const exportSyntax = new Map()

// Only count explicit completed records. A context drop is not a compaction.
export function countCompactions(data,session) {
  if(data?.info?.id!==session || !Array.isArray(data.messages)) return undefined
  const messages=data.messages
  const v1=messages.some(m=>m?.info?.role==='assistant' || m?.info?.role==='user')
  const v2=messages.some(m=>['assistant','user','compaction'].includes(m?.type))
  if(!v1 && !v2) return undefined
  const completed=new Set()
  for(const m of messages) {
    if(m?.type==='compaction' && m.status==='completed' && typeof m.id==='string') completed.add(m.id)
    const info=m?.info
    if(info?.role==='assistant' && info.summary===true && info.mode==='compaction' &&
      info.time?.completed && info.finish==='stop' && !info.error && typeof info.id==='string') completed.add(info.id)
  }
  return completed.size
}

export async function inspectCompactions({work,session,command,env,signal,invocation}) {
  if(signal?.aborted || !/^ses_[A-Za-z0-9_-]{1,128}$/.test(session??'')) return undefined
  // v2 and v1 CLI export. Bound stdout and execution time; never save transcripts.
  const key=JSON.stringify(command)
  const known=exportSyntax.get(key)
  for(const prefix of known?[known]:[['session','export'],['export']]) {
    const args=[...prefix,session]
    if(signal?.aborted) return undefined
    try {
      const cmd=invocation([...command,...args])
      const {code,stdout}=await execute(work,cmd.args,{
        signal,env,windowsVerbatimArguments:cmd.windowsVerbatimArguments,
        stdoutLimit:8*1024*1024,timeout:12000,idle:12000,
      })
      if(code===0) {
        const count=countCompactions(JSON.parse(stdout),session)
        if(count!==undefined) {exportSyntax.set(key,prefix);return {count,at:Date.now()}}
      }
    } catch { /* telemetry must not affect task success or retry */ }
  }
}
