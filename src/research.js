import {accessSync,constants} from 'node:fs'
import {delimiter,isAbsolute,join} from 'node:path'
import {fileURLToPath} from 'node:url'

export function research(work, permission) {
  const mcp = {qdocs:{type:'local',command:['node',fileURLToPath(new URL('./docs-server.js',import.meta.url))]}}
  permission.qdocs_lookup='allow'
  // Exact normalized MCP actions only. Never grant a server wildcard:
  // browser code execution, file uploads and Serena writes bypass file rules.
  for(const tool of [
    'context7_resolve-library-id','context7_query-docs','context7_get-library-docs',
    'serena_find_symbol','serena_find_referencing_symbols','serena_get_symbols_overview',
    'playwright_browser_navigate','playwright_browser_snapshot','playwright_browser_close',
    'playwright_browser_resize','playwright_browser_wait_for',
  ]) permission[tool]='allow'
  const name=process.platform==='win32'?'serena.exe':'serena'
  for (const dir of (process.env.PATH??'').split(delimiter).filter(isAbsolute)) {
    const bin=join(dir,name)
    try {accessSync(bin,constants.X_OK)} catch {continue}
    mcp.qserena={type:'local',command:[bin,'start-mcp-server','--context','ide','--project',work,'--enable-web-dashboard','false'],timeout:30000}
    for (const tool of ['find_symbol','find_referencing_symbols','get_symbols_overview']) permission['qserena_'+tool]='allow'
    break
  }
  return mcp
}
