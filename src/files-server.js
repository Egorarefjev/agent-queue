import {lstatSync, mkdirSync, realpathSync, renameSync, unlinkSync} from 'node:fs'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {protectedPath} from './sensitive.js'

const root=realpathSync(process.argv[2])
const tools=[
  ['delete','Delete one regular file, including binary assets.', ['path']],
  ['move','Move or rename one regular file without overwriting. Creates parent directories.', ['path','destination']]
].map(([name,description,required])=>({name,description:description+' Use worktree-relative paths.',
  inputSchema:{type:'object',properties:Object.fromEntries(required.map(key=>[key,{type:'string'}])),required,additionalProperties:false}}))

// Inspect each component before descending, including Windows junctions.
function resolveFile(value,create) {
  if(typeof value!=='string'||protectedPath(value)) throw Error('Forbidden path')
  const parts=value.replace(/^\.[\\/]/,'').split(/[\\/]/)
  if(parts.some(p=>!p||/[. ]$|[:\x00-\x1f]/.test(p)||/^(\.git|git~\d+|(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?)$/i.test(p)))
    throw Error('Use a relative file path without traversal or Git metadata')
  const file=parts.pop()
  let dir=root
  for(const part of parts) {
    dir=join(dir,part)
    if(create&&!lstatSync(dir,{throwIfNoEntry:false})) mkdirSync(dir)
    if(!lstatSync(dir).isDirectory()) throw Error('Expected real directory')
  }
  const path=join(dir,file)
  const stat=lstatSync(path,{throwIfNoEntry:false})
  if(create&&stat) throw Error('Destination exists')
  if(!create&&!stat?.isFile()) throw Error('Expected existing regular file')
  return path
}

function respond({method,params,id}) {
  if(id===undefined) return
  let result
  if(method==='initialize') result={protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'qfiles',version:'1.0.0'}}
  else if(method==='tools/list') result={tools}
  else if(method==='ping') result={}
  else if(method==='tools/call'&&tools.some(t=>t.name===params?.name)) {
    try {
      const source=resolveFile(params.arguments?.path,false)
      if(params.name==='delete') unlinkSync(source)
      else renameSync(source,resolveFile(params.arguments.destination,true))
      result={content:[{type:'text',text:'Done'}]}
    } catch(error) {
      result={isError:true,content:[{type:'text',text:error.code??error.message}]}
    }
  } else return {jsonrpc:'2.0',id,error:{code:-32601,message:'Unsupported method'}}
  return {jsonrpc:'2.0',id,result}
}

for await(const line of createInterface({input:process.stdin})) {
  try {
    const reply=respond(JSON.parse(line))
    if(reply) console.log(JSON.stringify(reply))
  } catch {console.log(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Invalid request'}}))}
}
