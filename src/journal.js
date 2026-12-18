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

// Successful test listings can be thousands of lines. Preserve error excerpts
// independently of the output tail, including assertion details and stacks.
export function checkDiagnostics() {
  const limit=6000
  let first='',last='',tail='',remaining=0,overflow=false,dropped=false
  const failure=/^\s*(?:[✖✗×]|not ok\b|\[error\]|FAIL(?:ED)?\b|(?:npm\s+(?:ERR!|error)|error\b|(?:[A-Za-z]*Error|AssertionError):)|.*?\berror TS\d+:)/i
  const passed=/^\s*(?:[✔✓]|ok\s+\d+\b|PASS\b)/i
  return {
    add(raw) {
      const line=diagnostic(raw,2000)
      if(passed.test(line)) {remaining=0;return}
      tail=(tail+line+'\n').slice(-4000)
      if(failure.test(line)) remaining=9
      if(!remaining) return
      remaining--
      if(!line.trim()) return
      const entry=line+'\n'
      if(!overflow&&first.length+entry.length<=limit) first+=entry
      else {overflow=true;dropped ||= last.length+entry.length>limit;last=(last+entry).slice(-limit)}
    },
    finish(output) {
      const ending=tail.trimEnd()||diagnostic(output,4000)
      const excerpt=first+(dropped?'\n[… additional diagnostic lines omitted …]\n':'')+last
      if(!excerpt) return ending
      return 'Error excerpts:\n'+excerpt.trimEnd()+(ending&&!excerpt.includes(ending)?'\n\nOutput tail:\n'+ending:'')
    },
  }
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
