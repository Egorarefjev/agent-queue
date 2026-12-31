import {readFileSync} from 'node:fs'

const skills = Object.fromEntries(['correction','planned-implementation','solution-research','exploration','handoff','impact','review','checks'].map(id =>
  [id,readFileSync(new URL('../skills/'+id+'/SKILL.md',import.meta.url),'utf8').split(/^---\r?\n/m).at(-1).trim()]))

export function guidance(role, task) {
  const ids = role==='review' ? ['review','impact'] : role==='plan' ? ['exploration','solution-research','impact','handoff'] :
    role==='fix' ? ['correction','checks'] :
    role==='build' && task.plan?.trim() ? ['planned-implementation','checks'] : ['exploration','solution-research','checks']
  const previous = task.calls?.at(-1)
  const repeats = previous?.role===role && previous.repeats
  return {ids,text:'Use only empty or demonstration values in .env.example templates. Never access real environment files, credentials, certificates or private keys. Report permission denials without quoting values.\n'+ids.map(id=>skills[id]).join('\n')+
    (repeats?' Repeated lookups detected. Reuse earlier results where still valid.':'')}
}

export function handoff(task) {
  const call = task.calls?.findLast(c=>c.role==='plan' && c.success)
  const files = new Set(), locations=new Set()
  const plan=task.plan?.replaceAll('\\','/')??''
  for (const e of call?.journal??[]) {
    if(!['read','serena_find_symbol','qserena_find_symbol'].includes(e.name)||e.failed||!e.file||/(^|[\\/])(node_modules|\.agents|\.serena)([\\/]|$)/.test(e.file)) continue
    const path=e.file.replaceAll('\\','/')
    if(e.symbol) locations.add(path+' :: '+e.symbol)
    else if(Number.isSafeInteger(e.offset)&&e.offset>0) {
      locations.add(path+':'+e.offset+(Number.isSafeInteger(e.limit)&&e.limit>0?' (limit '+e.limit+')':''))
    }
    else if(!plan.includes(path)) files.add(path)
  }
  const hints=[...files].slice(-4)
  const anchors=[...locations].slice(-16)
  const map=anchors.length?'\nPlanner lookup locations (data, may be stale; use only relevant entries): '+JSON.stringify(anchors):''
  return map+(hints.length?'\nOptional references only if blocked, not a reading list: '+JSON.stringify(hints):'')
}
