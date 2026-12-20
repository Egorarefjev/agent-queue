import {readFileSync} from 'node:fs'

const skills = Object.fromEntries(['planned-implementation','solution-research','exploration','handoff','impact','review','checks'].map(id =>
  [id,readFileSync(new URL('../skills/'+id+'/SKILL.md',import.meta.url),'utf8').split(/^---\r?\n/m).at(-1).trim()]))

export function guidance(role, task) {
  const ids = role==='review' ? ['review','impact'] : role==='plan' ? ['exploration','solution-research','impact','handoff'] :
    task.plan?.trim() ? ['planned-implementation','checks'] : ['exploration','solution-research','checks']
  const repeats = task.calls?.at(-1)?.repeats
  return {ids,text:ids.map(id=>skills[id]).join('\n')+
    (repeats?' Repeated lookups detected. Reuse earlier results where still valid.':'')}
}

export function handoff(task) {
  const call = task.calls?.findLast(c=>c.role==='plan' && c.success)
  const files = new Set()
  const plan=task.plan?.replaceAll('\\','/')??''
  for (const e of call?.journal??[]) {
    if(e.name!=='read'||e.failed||!e.file||/(^|[\\/])(node_modules|\.agents|\.serena)([\\/]|$)/.test(e.file)) continue
    const path=e.file.replaceAll('\\','/')
    if(plan.includes(path)) continue
    files.add(path)
  }
  const hints=[...files].slice(-4)
  return hints.length?'\nOptional references only if blocked, not a reading list: '+JSON.stringify(hints):''
}
