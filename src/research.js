import {accessSync,constants} from 'node:fs'
import {delimiter,isAbsolute,join} from 'node:path'
import {fileURLToPath} from 'node:url'

export function research(work, permission) {
  const mcp = {qdocs:{type:'local',command:['node',fileURLToPath(new URL('./docs-server.js',import.meta.url))]}}
  permission.qdocs_lookup='allow'
  const name=process.platform==='win32'?'serena.exe':'serena'
  for (const dir of (process.env.PATH??'').split(delimiter).filter(isAbsolute)) {
    const bin=join(dir,name)
    try {accessSync(bin,constants.X_OK)} catch {continue}
    mcp.serena={type:'local',command:[bin,'start-mcp-server','--context','ide','--project',work,'--enable-web-dashboard','false'],timeout:30000}
    for (const tool of ['find_symbol','find_referencing_symbols','get_symbols_overview']) permission['serena_'+tool]='allow'
    break
  }
  return mcp
}
