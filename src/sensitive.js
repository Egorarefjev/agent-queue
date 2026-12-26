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
const placeholder=/^(?:|<[^<>\s]+>|\$\{\w+\}|(?:your|example|dummy|sample|demo|fake|test|replace|change|not)[_-][\w.-]+|changeme|change-me|example|dummy|test|demo|placeholder|x{3,})$/i

export function redact(value) {
  return value
    .replace(/-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|$)/g,'[redacted private key]')
    .replace(uri,'$1[redacted]@')
    .replace(marker,'[redacted]')
    .replace(assignment,'$1=[redacted]')
}

// Look for credential assignments, including examples inside comments and JSON.
// UUIDs, checksums and other identifiers are not secrets just because of length.
const credential=/(?:^|[^\w.-])([\w.-]+)(?=(?:["']?\s*[:=])\s*("[^"]*"|'[^']*'|\$\{\w+\}|[^\s,}\]]*))/g
const credentialName=new RegExp(field.source+'(?:[_-](?:value|hash|base64|key))?$','i')

export function validateTemplate(file,text,source='worktree') {
  for(const [index,raw] of text.split(/\r?\n/).entries()) {
    function fail(reason) {
      throw Error('Blocked '+file+':'+(index+1)+' ('+source+'): '+reason)
    }
    if(/[\0\uFFFD]/.test(raw)) fail('invalid text encoding')
    if(raw.match(marker)) fail('private key, certificate or token marker')
    for(const match of raw.matchAll(uri)) {
      const password=match[0].slice(match[1].length,-1).split(':').slice(1).join(':')
      const host=raw.slice(match.index+match[0].length)
      if(!/^(?:localhost|127\.0\.0\.1|\[::1\])(?=[:/\s]|$)/i.test(host) ||
        !(placeholder.test(password) || /^[a-z]+[-_]local[-_][a-z]+$/i.test(password))) {
        fail('URL contains credentials')
      }
    }
    const line=raw.trim().replace(/^#+\s*/,'').replace(/^export\s+/,'')
    if(!line) continue
    const match=/^([\w.-]+)\s*=\s*(.*)$/.exec(line)
    if(!match && !raw.trimStart().startsWith('#')) fail('expected NAME=value or a comment')
    if(match && credentialName.test(match[1]) && !match[2].startsWith('#')) {
      const value=match[2].replace(/\s+#.*$/,'').trim().replace(/^(['"])(.*)\1$/,'$2')
      if(!placeholder.test(value)) fail('credential field requires an empty value or placeholder')
    }
    for(const entry of line.matchAll(credential)) {
      if(!credentialName.test(entry[1]) || entry[2].startsWith('#')) continue
      const value=entry[2].replace(/^(['"])(.*)\1$/,'$2')
      if(!placeholder.test(value)) fail('possible embedded credential')
    }
  }
}
