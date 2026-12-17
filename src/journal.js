import path from 'node:path'

// Keep short diagnostics local. Never store raw reasoning, tool output or input.
export function diagnostic(text,limit=2000) {
  return String(text??'')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'')
    .replace(/(authorization|password|token|secret|api[_-]?key|credential)\s*["']?\s*[:=]\s*[^\r\n]+/gi,'$1=[redacted]')
    .replace(/\bBearer\s+\S+/gi,'Bearer [redacted]')
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi,'$1[redacted]@')
    .replace(/\b(?:gh[pousr]_|github_pat_|sk-)[A-Za-z0-9_-]+/g,'[redacted]')
    .slice(-limit)
}

function projectPath(work,value) {
  if(typeof value!=='string' || !value || value.length>1000 || /[\r\n\0]/.test(value)) return
  const rel=path.relative(work,path.resolve(work,value))
  if(!rel || rel==='..' || rel.startsWith('..'+path.sep) || path.isAbsolute(rel)) return
  if(rel.split(path.sep).some(p=>/^\.env(?:\.|$)|^\.git$|\.(?:pem|key)$/i.test(p))) return
  return rel.slice(0,240)
}

export function recordJournal(call,entry) {
  const events=call.journal??=[]
  events.push(entry)
  if(events.length>200) {
    events.shift()
    call.journalDropped=(call.journalDropped??0)+1
  }
}

export function toolJournal(call,part,work,at=Date.now()) {
  const state=part.state??{}, input=state.input??{}
  const file=projectPath(work,input.filePath??input.path)
  const entry={at,kind:'tool',name:String(part.tool??'unknown').slice(0,80)}
  if(file) entry.file=file
  if(state.status==='error') {
    entry.failed=true
    entry.error=diagnostic(state.error)
  }
  recordJournal(call,entry)
}
