import {readFileSync} from 'node:fs'

const skills = Object.fromEntries(['solution-research','exploration','handoff','impact','review','checks'].map(id =>
  [id,readFileSync(new URL('../skills/'+id+'/SKILL.md',import.meta.url),'utf8').split('---\n').at(-1).trim()]))

export function guidance(role, task) {
  const ids = role==='review' ? ['review','impact'] : role==='plan' ? ['exploration','solution-research','impact','handoff'] :
    ['exploration','solution-research','checks']
  const repeats = task.calls?.at(-1)?.repeats
  return {ids,text:ids.map(id=>skills[id]).join('\n')+
    (repeats?' Repeated lookups detected. Reuse earlier results where still valid.':'')}
}

export function handoff(task) {
  const call = task.calls?.findLast(c=>c.role==='plan' && c.success)
  const files = [...new Set((call?.journal??[]).filter(e=>e.name==='read' && e.file && !e.failed).map(e=>e.file))]
  return files.length?'\nPlanner read these paths (hints only, verify as needed): '+JSON.stringify(files.slice(-30)).slice(0,2400):''
}
