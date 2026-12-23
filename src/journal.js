import path from 'node:path'

// Keep short diagnostics local. Never store raw reasoning, tool output or input.
export function diagnostic(text,limit=2000) {
  return String(text??'')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'')
    .replace(/(authorization|password|token|secret|api[_-]?key|credential)\s*["']?\s*[:=]\s*[^\r\n]+/gi,'$1=[redacted]')
    .replace(/-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?-----END [^-\r\n]*PRIVATE KEY-----/g,'[redacted private key]')
    .replace(/\bBearer\s+\S+/gi,'Bearer [redacted]')
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi,'$1[redacted]@')
    .replace(/\b(?:gh[pousr]_|github_pat_|sk-)[A-Za-z0-9_-]+/g,'[redacted]')
    .slice(-limit)
}

// Successful test listings can be thousands of lines. Preserve error excerpts
// independently of the output tail, including assertion details and stacks.
export function checkDiagnostics(contextLimit) {
  // Bound memory for untrusted command streams. Allow a full estimated window
  // of code when known, retaining the legacy diagnostic capacity as a floor.
  const half=Math.max(32000,Math.ceil((contextLimit||0)*3/2))
  const limit=6000
  let first='',last='',tail='',remaining=0,overflow=false,dropped=false
  let head='',end='',truncated=false,privateKey=false
  const failure=/^\s*(?:[✖✗×]|not ok\b|\[error\]|FAIL(?:ED)?\b|(?:npm\s+(?:ERR!|error)|error\b|(?:[A-Za-z]*Error|AssertionError):)|.*?\berror TS\d+:)/i
  const passed=/^\s*(?:[✔✓]|ok\s+\d+\b|PASS\b)/i
  return {
    add(raw) {
      if(/-----BEGIN [^-]*PRIVATE KEY-----/.test(raw)) privateKey=true
      const safeRaw=privateKey?'[redacted private key]':raw
      if(/-----END [^-]*PRIVATE KEY-----/.test(raw)) privateKey=false
      const sanitized=diagnostic(safeRaw,Infinity)+'\n'
      const room=half-head.length
      head+=sanitized.slice(0,room)
      const rest=end+sanitized.slice(room)
      truncated ||= rest.length>half
      end=rest.slice(-half)
      const line=diagnostic(safeRaw,2000)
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
    get truncated(){return truncated},
    full(output) {
      return (head+(truncated?'\n[… output omitted if over capture limit …]\n':'')+end).trimEnd() || diagnostic(output,half*2)
    },
    finish(output) {
      const ending=tail.trimEnd()||diagnostic(output,4000)
      const excerpt=first+(dropped?'\n[… additional diagnostic lines omitted …]\n':'')+last
      if(!excerpt) return ending
      return 'Error excerpts:\n'+excerpt.trimEnd()+(ending&&!excerpt.includes(ending)?'\n\nOutput tail:\n'+ending:'')
    },
  }
}

function projectPath(work,value,entry) {
  if(typeof value!=='string' || !value || value.length>1000 || /[\r\n\0]/.test(value)) return
  const rel=path.relative(work,path.resolve(work,value))
  if(!rel) {entry.scope='root';return}
  if(rel==='..' || rel.startsWith('..'+path.sep) || path.isAbsolute(rel)) {
    entry.scope='external'
    return
  }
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
  const entry={at,kind:'tool',name:String(part.tool??'unknown').slice(0,80)}
  const value=input.filePath??input.path??input.relative_path
  const file=projectPath(work,value,entry)
  if(!file && !entry.scope && ['glob','grep','read','list'].includes(entry.name)) {
    entry.scope=value==null?'unspecified':'hidden'
  }
  if(entry.name==='skill') {
    const id=input.id??input.name
    if(typeof id==='string'&&/^[a-zA-Z0-9._-]{1,100}$/.test(id)) entry.skill=diagnostic(id)
    if(state.status==='completed') entry.loaded=true
  } else if(file) entry.file=file
  if(part.tool==='serena_find_symbol' && file) {
    const symbol=input.name_path_pattern??input.name_path
    if(typeof symbol==='string' && /^[a-zA-Z_$][\w$./]{0,119}$/.test(symbol)) entry.symbol=symbol
  }
  if(part.tool==='read'&&file) {
    for(const key of ['offset','limit']) if(Number.isSafeInteger(input[key])&&input[key]>=0) entry[key]=input[key]
    if(typeof state.output==='string') entry.outputBytes=Buffer.byteLength(state.output)
  }
  if(state.status==='error') {
    entry.failed=true
    if(/permission denied:\s*external_directory/i.test(state.error)) {
      entry.scope='external'
      entry.error='Permission denied: external_directory'
    } else entry.error=diagnostic(state.error)
  }
  recordJournal(call,entry)
}
