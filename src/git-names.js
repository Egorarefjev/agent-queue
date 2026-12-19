import { createHash } from 'node:crypto'
import { diagnostic } from './journal.js'

function title(value) {
  const line=diagnostic(value,Infinity).trim().split(/[\r\n]/,1)[0]
    .replace(/[\p{Cc}\p{Cf}]/gu,' ').replace(/\s+/g,' ').trim()
    .replace(/^#+\s*/,'').replace(/^(?:задача|task)\s*[:—-]\s*/i,'')
    .replace(/^(?:[Qq]?\d+)[.\s:)—-]+/,'').replace(/\*\*|\x60/g,'').trim()
  return /\[redacted|https?:\/\/|-----BEGIN|[A-Za-z]:[\\/]/i.test(line)?'':line
}

export function commitSubject(task) {
  const subject=title(task.prompt)||title(task.id).replace(/[-_]+/g,' ')||'Обновить проект'
  if([...subject].length<=80)return subject
  const prefix=[...subject].slice(0,79).join('')
  return (prefix.replace(/\s+\S*$/,'')||prefix)+'…'
}

const latin='a b v g d e yo zh z i y k l m n o p r s t u f kh ts ch sh shch - y - e yu ya'.split(' ')
const letters=Object.fromEntries([...'абвгдеёжзийклмнопрстуфхцчшщъыьэюя'].map((c,i)=>[c,latin[i]]))

export function queueBranch(name,firstTask,id,index) {
  const label=title(name).replace(/^(?:очередь|queue)(?=$|[\s\d:—.-])\s*\d*\s*[-:—.]?\s*/i,'')||commitSubject(firstTask)
  const slug=label.toLowerCase().replace(/[а-яё]/g,c=>letters[c])
    .replace(/[^a-z0-9]+/g,'-').slice(0,56).replace(/^-|-$/g,'')||'changes'
  const suffix=createHash('sha256').update(id+'/'+index).digest('hex').slice(0,8)
  return 'queue/'+slug+'-'+suffix
}
