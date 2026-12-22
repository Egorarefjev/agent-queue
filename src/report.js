import fs from 'node:fs'
import { join, relative, isAbsolute, resolve, dirname, sep } from 'node:path'
import { defaultReportDirectory } from './store.js'
import { randomUUID } from 'node:crypto'
import { diagnostic } from './journal.js'

const states={completed:'Готово',needs_attention:'Нужно исправить',deferred:'Отложена',running:'В работе / приостановлена',pending:'Ожидает'}
const verdicts={APPROVE:'Одобрено',CHANGES_REQUIRED:'Требуются исправления',INVALID:'Неоднозначный ответ'}
const quoted=text=>diagnostic(text,Infinity).split(/\r?\n/).map(line=>'> '+line).join('\n')

function callStats(c,index) {
  const fields=['input','output','reasoning','cacheRead','cacheWrite']
    .filter(key=>Number.isFinite(c.tokens?.[key])).map(key=>key+' '+c.tokens[key])
  if(Number.isFinite(c.ms)) fields.unshift(Math.round(c.ms/1000)+' с')
  const longest=c.samples?.reduce((best,s)=>Number.isFinite(s.ms)&&(!best||s.ms>best.ms)?s:best,null)
  if(longest) fields.push('самый долгий шаг №'+longest.step+' ('+Math.round(longest.ms/1000)+' с)')
  if(Number.isFinite(c.compactions?.count)) fields.push('сжатий в сессии '+c.compactions.count)
  if(Number.isFinite(c.lastEditMs) && Number.isFinite(c.ms)) {
    fields.push('после последней правки '+Math.round(Math.max(0,c.ms-c.lastEditMs)/1000)+' с, чтений и поисков '+c.lookupsAfterEdit)
  }
  return '- №'+(index+1)+' '+c.role+' · '+fields.join(' · ')
}

export function renderReport(run) {
  const lines=['# '+run.queues.map(q=>q.name).join(' · '),'','Запуск: '+run.id]
  for(const queue of run.queues) {
    const settings=queue.settings??run
    lines.push('','## '+queue.name,'','Профиль: '+(queue.profile??'Настройки по умолчанию'),'','Репозиторий: '+settings.repo,'','Модель: '+settings.model,'','Ветка: '+queue.branch)
    if(queue.pushError)lines.push('',quoted(queue.pushError))
    if(queue.preflightError)lines.push('',quoted(queue.preflightError))
    for(const task of queue.tasks) {
      lines.push('','### '+task.id,'','Состояние: '+(states[task.state]??task.state))
      const phases=(task.timeline??[]).filter(p=>Number.isFinite(p.finished)&&Number.isFinite(p.started))
      if(phases.length) lines.push('','Время работы: '+Math.round(phases.reduce((n,p)=>n+Math.max(0,p.finished-p.started),0)/1000)+' с')
      if(task.reusedChecks) lines.push('', 'Повторно использовано проверок синтаксиса: '+task.reusedChecks)
      const calls=task.calls??[]
      if(calls.length) {
        const repeats=calls.reduce((n,c)=>n+(c.repeats??0),0)
        const tools=calls.reduce((n,c)=>n+Object.values(c.tools??{}).reduce((a,b)=>a+b,0),0)
        lines.push('', 'Вызовы инструментов: '+tools+' · повторные запросы: '+repeats+' · ревью по изменениям: '+calls.filter(c=>c.incremental).length)
        const times=new Map()
        for(const c of calls) times.set(c.role,(times.get(c.role)??0)+(c.ms??0))
        lines.push('', 'Время модели по ролям (с): '+[...times].map(([k,v])=>k+' '+Math.round(v/1000)).join(' · '))
        lines.push('', 'Обращения к OpenCode', '', ...calls.map(callStats))
      }
      const tokens=['input','output','reasoning','cacheRead','cacheWrite'].flatMap(key=>{
        const values=(task.calls??[]).map(c=>c.tokens?.[key]).filter(Number.isFinite)
        return values.length?[key+': '+values.reduce((a,b)=>a+b,0)]:[]
      })
      if(tokens.length) lines.push('','Токены: '+tokens.join(' · '))
      if(task.commit) lines.push('','Коммит: '+task.commit)
      if(task.summary) lines.push('','**Результат разработки**','',quoted(task.summary))
      if(task.results?.length) {
        lines.push('','**Проверки (все попытки)**','')
        for(const result of task.results) {
          const [kind,index]=result.kind.split(':')
          const cmd=(kind==='setup'?settings.setup:kind==='format'?settings.format:settings.checks)?.[index===undefined?-1:Number(index)]
          lines.push('- '+(result.command??(cmd?diagnostic(cmd.slice(0,3).join(' '),300):result.kind))+': '+(result.code===0?'Успешно':'Ошибка, код '+result.code))
        }
      }
      if(task.reviews?.length) {
        lines.push('','**Ревью**')
        for(const review of task.reviews) {
          lines.push('','Вердикт: '+(review.previousTree?'Проверка исправлений · ':review.final?'Итоговое ревью · ':review.parts?'Часть '+review.part+' / '+review.parts+' · ':'')+(verdicts[review.verdict]??review.verdict)+' · дерево '+review.tree.slice(0,12))
          if(review.notes) lines.push('',quoted(review.notes))
        }
      } else if(task.state==='completed') lines.push('','Текст ревью не был сохранён этой версией.')
      if(task.error) lines.push('','**Причина остановки**','',quoted(task.errorDetail??task.error))
      if(task.lastIssue?.message) lines.push('',quoted(task.lastIssue.message))
    }
  }
  return lines.join('\n')+'\n'
}

// A PR description is per branch, not per run. Exclude local metadata,
// internal diagnostics, raw prompts and historical failed review notes.
// Model summaries still need human review before publishing.
export function renderPullRequest(queue) {
  const completed=queue.tasks.filter(t=>t.state==='completed')
  const lines=['## Изменения','',...completed.flatMap(t=>[
    '- **'+diagnostic(t.id,300)+'**'+(t.commit?' ('+t.commit.slice(0,12)+')':''),
    ...(t.summary?['',quoted(t.summary),'']:[]),
  ])]
  if(!completed.length) lines.push('Нет завершённых задач.')
  lines.push('','## Проверки','')
  for(const task of completed) {
    const latest=new Map((task.results??[]).map(r=>[r.kind,r]))
    const checks=[...latest.values()].filter(r=>r.kind.startsWith('verify:')||r.kind.startsWith('requested:'))
    lines.push('- '+diagnostic(task.id,300)+': '+(checks.length?checks.map(r=>(r.command?diagnostic(r.command,300):r.kind)+' — '+(r.code===0?'успешно':'ошибка')).join('; '):'нет сохранённых результатов'))
  }
  const remaining=queue.tasks.filter(t=>t.state!=='completed')
  if(remaining.length) lines.push('','## Не завершено','',...remaining.map(t=>'- '+diagnostic(t.id,300)+': '+(states[t.state]??t.state)))
  return lines.join('\n')+'\n'
}

const safeName=value=>String(value??'').replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').replace(/\s+/g,' ').trim().replace(/[. ]+$/,'')
const projectName=repo=>String(repo??'').split(/[\\/]/).filter(Boolean).at(-1)||'Проект'
export function reportDirectory(run) {
  return run.reportDirectory || defaultReportDirectory
}
export function reportStartedAt(run) {
  const starts=run.queues.flatMap(q=>q.tasks.flatMap(t=>[t.started,...(t.timeline??[]).map(p=>p.started),...(t.calls??[]).map(c=>c.started)])).filter(Number.isFinite)
  return run.createdAt??(starts.length?Math.min(...starts):run.updatedAt??Date.now())
}
function realLocation(path) {
  const abs=resolve(path)
  if(fs.existsSync(abs)) return fs.realpathSync(abs)
  const parent=dirname(abs)
  return parent===abs?abs:join(realLocation(parent),relative(parent,abs))
}
function inside(parent,child) {
  const rel=relative(realLocation(parent),realLocation(child))
  return rel===''||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep))
}
export function writeRunReport(run) {
  if(!/^[a-f0-9-]{36}$/.test(run.id)) throw Error('Invalid run ID')
  const dir=reportDirectory(run)
  if(!isAbsolute(dir)) throw Error('Expected an absolute path for reportDirectory')
  for(const q of run.queues) {
    const settings=q.settings??run
    if([settings.workDirectory,...q.tasks.map(t=>t.work)].filter(Boolean).some(path=>inside(path,dir))) throw Error('Reports must be outside worktrees')
    if(settings.repo&&isAbsolute(settings.repo)&&inside(settings.repo,dir)&&resolve(dir)!==defaultReportDirectory) throw Error('Reports must be outside target repositories')
  }
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  const date=new Date(reportStartedAt(run)).toISOString().slice(0,10)
  const projects=[...new Set(run.queues.map(q=>projectName((q.settings??run).repo)))].join(' + ')
  let name=''
  for(const char of safeName(projects+' — '+run.queues.map(q=>q.name).join(' + '))) {
    if(Buffer.byteLength(name+char)>110) break
    name+=char
  }
  const prefix=date+' — '+(name.trim()||'Отчёт')+' — '
  let file=join(dir,prefix+run.id.slice(0,8)+'.md')
  if(fs.existsSync(file)&&!fs.readFileSync(file,'utf8').includes('\nЗапуск: '+run.id+'\n')) file=join(dir,prefix+run.id+'.md')
  const tmp=join(dir,'.'+randomUUID()+'.tmp')
  try {
    fs.writeFileSync(tmp,renderReport(run),{mode:0o600,flush:true})
    fs.renameSync(tmp,file)
  } finally {fs.rmSync(tmp,{force:true})}
  return file
}
