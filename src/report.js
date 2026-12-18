import fs from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { diagnostic } from './journal.js'

const states={completed:'Готово',needs_attention:'Нужно исправить',deferred:'Отложена',running:'В работе / приостановлена',pending:'Ожидает'}
const verdicts={APPROVE:'Одобрено',CHANGES_REQUIRED:'Требуются исправления',INVALID:'Неоднозначный ответ'}
const quoted=text=>diagnostic(text,17000).split(/\r?\n/).map(line=>'> '+line).join('\n')

export function renderReport(run) {
  const lines=['# Отчёт запуска '+run.id]
  for(const queue of run.queues) {
    const settings=queue.settings??run
    lines.push('','## '+queue.name,'','Профиль: '+(queue.profile??'Настройки по умолчанию'),'','Репозиторий: '+settings.repo,'','Модель: '+settings.model,'','Ветка: '+queue.branch)
    if(queue.preflightError)lines.push('',quoted(queue.preflightError))
    for(const task of queue.tasks) {
      lines.push('','### '+task.id,'','Состояние: '+(states[task.state]??task.state))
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
          lines.push('','Вердикт: '+(verdicts[review.verdict]??review.verdict)+' · дерево '+review.tree.slice(0,12))
          if(review.notes) lines.push('',quoted(review.notes))
        }
      } else if(task.state==='completed') lines.push('','Текст ревью не был сохранён этой версией.')
      if(task.error) lines.push('','**Причина остановки**','',quoted(task.error))
      if(task.lastIssue?.message) lines.push('',quoted(task.lastIssue.message))
    }
  }
  return lines.join('\n')+'\n'
}

// Report is outside every target worktree; it may never enter the task commit.
export function writeRunReport(root,run) {
  if(!/^[a-f0-9-]{36}$/.test(run.id)) throw Error('Invalid run ID')
  const dir=join(root,'reports')
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  const file=join(dir,run.id+'.md')
  const tmp=file+'.'+randomUUID()
  try {
    fs.writeFileSync(tmp,renderReport(run),{mode:0o600,flush:true})
    fs.renameSync(tmp,file)
  } finally {fs.rmSync(tmp,{force:true})}
  return file
}
