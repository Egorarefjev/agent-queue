const keys=['pem','key','crt','cer','der','p12','pfx','p7b','p7c','jks','keystore','ppk']
const ssh=['rsa','dsa','ecdsa','ed25519','ecdsa_sk','ed25519_sk'].map(id=>'id_'+id)
const template='.env.example'

export function isTemplate(file) {
  return file.split(/[\\/]/).at(-1)===template
}

export function protectedPath(file) {
  return file.split(/[\\/]/).some((part,i,parts)=>{
    if(i===parts.length-1 && part===template) return false
    const name=part.toLowerCase().replace(/[. ]+$/,'')
    return /^\.env(?:\.|$)/.test(name) || ssh.includes(name) || keys.some(ext=>name.endsWith('.'+ext))
  })
}

// OpenCode evaluates matching rules in order. Only allow the exact basename.
export function fileRules() {
  const rules={'*':'allow','*.env':'deny','*.env.*':'deny'}
  for(const name of [...ssh,...keys.map(ext=>'.'+ext)]) rules['*'+name]='deny'
  return {...rules,[template]:'allow',['*/'+template]:'allow'}
}

const marker=/-----BEGIN [^-\r\n]*(?:PRIVATE KEY|CERTIFICATE)-----|\bBearer\s+\S+|\b(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-|AKIA|ASIA)[A-Za-z0-9_-]+|\beyJ[\w-]+\.[\w-]+\.[\w-]+/gi
const uri=/([a-z][\w+.-]{0,20}:\/\/)[^\s/@:]*:[^\s/@]+@/gi
const field=/(?:password|passwd|passphrase|pwd|token|secret|api[_-]?key|access[_-]?key|private[_-]?key|credentials?|authorization)/i
const assignment=new RegExp('('+field.source+')\\s*["\']?\\s*[:=]\\s*[^\\r\\n]+','gi')
const opaque=/\b(?=[\w+-]*\d)(?=[\w+-]*[a-zA-Z])[\w+-]{32,}={0,2}\b/
const placeholder=/^(?:|<[^<>\s]+>|\$\{\w+\}|(?:your|example|dummy|sample|demo|fake|test|replace|change|not)[_-][\w.-]+|changeme|change-me|example|dummy|test|demo|placeholder|x{3,})$/i

export function redact(value) {
  return value
    .replace(/-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|$)/g,'[redacted private key]')
    .replace(uri,'$1[redacted]@')
    .replace(marker,'[redacted]')
    .replace(assignment,'$1=[redacted]')
}

export function validateTemplate(file,text) {
  const fail=()=>{throw Error('Blocked '+file+': potential secret or invalid template. Use empty values or placeholders.')}
  if(/[\0\uFFFD]/.test(text) || text.match(marker)) fail()
  // Only explicit demo credentials on loopback may appear in URL examples.
  for(const match of text.matchAll(uri)) {
    const password=match[0].slice(match[1].length,-1).split(':').slice(1).join(':')
    const host=text.slice(match.index+match[0].length)
    if(!/^(?:localhost|127\.0\.0\.1|\[::1\])(?=[:/\s]|$)/i.test(host) ||
      !(placeholder.test(password) || /^[a-z]+[-_]local[-_][a-z]+$/i.test(password))) fail()
  }
  for(const raw of text.split(/\r?\n/)) {
    const line=raw.trim().replace(/^#+\s*/,'').replace(/^export\s+/,'')
    if(!line) continue
    const match=/^([\w.-]+)\s*=\s*(.*)$/.exec(line)
    if(!match && !raw.trimStart().startsWith('#')) fail()
    if(!match && line.match(assignment)) fail()
    if(match) {
      const value=match[2].replace(/\s+#.*$/,'').trim().replace(/^(['"])(.*)\1$/,'$2')
      if(field.test(match[1]) && !/_(?:ttl|timeout|interval|length|enabled|expires_in)(?:_\w+)?$/i.test(match[1])) {
        if(!placeholder.test(value)) fail()
        continue
      }
    }
    if(opaque.test(match?.[2]??line)) fail()
  }
}
