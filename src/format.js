import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { git, snapshot } from './git.js'

export function validateFormat(value=[]) {
  if(!Array.isArray(value) || value.some(cmd=>!Array.isArray(cmd) || !cmd.length ||
    cmd.some(arg=>typeof arg!=='string' || arg.includes('\0')) ||
    cmd[0]==='{files}' || !cmd[0].trim() || cmd.filter(arg=>arg==='{files}').length!==1)) {
    throw Error('Each formatter must have exactly one {files} argument')
  }
  return value
}
const names = (work,from,to) => git(work,'diff','--no-renames','--name-only','-z',from,to).split('\0').filter(Boolean)

// Keep command lines bounded on Windows and pass filenames as separate argv
// elements, never through a shell. Only files actually changed by this task.
function batches(files) {
  const result=[]
  let batch=[], size=0
  for(const name of files) {
    const file='./'+name
    if(batch.length && (size+file.length>6000 || batch.length>=40)) {
      result.push(batch);batch=[];size=0
    }
    batch.push(file);size+=file.length+3
  }
  if(batch.length) result.push(batch)
  return result
}

export async function formatChanges({work,base,commands,runCheck}) {
  if(!commands?.length) return
  validateFormat(commands)
  // Do not reject whitespace before the formatter has had a chance to fix it.
  // Sensitive-file and HEAD checks are still enforced.
  const before=snapshot(work,base,{checkWhitespace:false})
  const changed=names(work,base,before)
  const files=changed.filter(name=>{
    try {return lstatSync(join(work,name)).isFile()} catch {return false}
  })
  if(!files.length) return
  const allowed=new Set(files)
  for(const [index,command] of commands.entries()) {
    for(const batch of batches(files)) {
      const args=command.flatMap(arg=>arg==='{files}'?batch:[arg])
      const error=await runCheck(args,'format:'+index)
      if(error) throw Error('Formatting failed; inspect the format step')
      const after=snapshot(work,base,{checkWhitespace:false})
      if(names(work,before,after).some(name=>!allowed.has(name))) {
        throw Error('Formatter changed files outside the task')
      }
    }
  }
}
