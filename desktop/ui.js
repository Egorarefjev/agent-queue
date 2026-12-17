const $ = id => document.getElementById(id)
const { call, listen } = window.queue
const fields = ['repo','base','model','opencodeExecutable','opencodeConfig','opencodeData','setup','checks','plan','chain','push']
let queues = [], busy = false
function item(parent, tag, text = '') {
  const node = document.createElement(tag)
  node.textContent = text
  parent.append(node)
  return node
}
function button(parent, text, action) {
  const node = item(parent,'button',text)
  node.onclick = action
}
function edit(parent, obj, key, placeholder, tag = 'input') {
  const field = item(parent,tag)
  field.placeholder = placeholder
  field.value = obj[key]
  field.oninput = () => obj[key] = field.value
  return field
}
function draw() {
  $('queues').replaceChildren()
  for (const q of queues) {
    const card = item($('queues'),'article')
    const row = item(card,'div')
    row.className = 'row'
    const select = item(row,'input')
    select.type = 'checkbox'
    select.checked = q.selected
    select.onchange = () => q.selected = select.checked
    edit(row,q,'name','Название очереди')
    button(row,'Удалить',()=>{
      if (confirm('Удалить очередь из черновика?')) {
        queues = queues.filter(x=>x!==q)
        draw()
      }
    })
    for (const t of q.tasks) {
      const line = item(card,'div')
      line.className = 'row task'
      edit(line,t,'id','Имя задачи')
      edit(line,t,'after','Зависит от · имена через запятую')
      button(line,'Убрать',()=>{ q.tasks=q.tasks.filter(x=>x!==t); draw() })
      edit(card,t,'prompt','Что сделать и как проверить результат','textarea').rows = 3
    }
    button(card,'+ Задача',()=>{q.tasks.push({id:'',prompt:'',after:''});draw()})
    button(card,'Импорт .md',async ()=>{
      const imported = await call('import-markdown')
      if (!imported.length || !queues.includes(q)) return
      const existing = q.tasks.filter(t=>t.id.trim() || t.prompt.trim() || t.after.trim())
      const ids = new Set(existing.map(t=>t.id.trim()))
      for (const t of imported) {
        if (ids.has(t.id)) throw Error('Задача уже существует: ' + t.id)
        ids.add(t.id)
      }
      q.tasks = [...existing,...imported]
      draw()
      $('error').textContent = ''
      const missing = [...new Set(imported.flatMap(t=>t.after.split(',').map(x=>x.trim()).filter(x=>x && !ids.has(x))))]
      if (missing.length) $('error').textContent = 'Отсутствуют зависимости: ' + missing.join(', ') +
        '. Добавьте задачи или уберите связи с уже выполненными задачами перед запуском.'
    })
  }
}
function config() {
  const data = {queues}
  for (const key of fields) data[key] = $(key).type === 'checkbox' ? $(key).checked : $(key).value
  return data
}
function commands(value) {
  return value.trim().split('\n').filter(x=>x.trim()).map(x=>
    x.trim().startsWith('[') ? JSON.parse(x) : x.trim().split(/\s+/))
}
function selected() {
  const data = config()
  data.queues = queues.filter(q=>q.selected).map(q=>({
    name:q.name, tasks:q.tasks.map(t=>({
      id:t.id.trim(),prompt:t.prompt,needs:t.after.split(',').map(x=>x.trim()).filter(Boolean),
    })),
  }))
  return {...data,setup:commands(data.setup),checks:commands(data.checks)}
}
const labels = {running:'В работе',completed:'Готово',pending:'Ожидает',needs_attention:'Нужно исправить',deferred:'Отложено'}
function report(run, live) {
  const box = item($('monitor'),'div')
  item(box,'small',run.repo + ' · ' + run.model + ' · ' + run.id)
  if (live) {
    button(box,'Пауза',()=>call('pause',{id:run.id}))
    button(box,'Отложить текущую',()=>call('skip',{id:run.id}))
  }
  run.queues.forEach((q,i)=>{
    item(box,'h3',q.name)
    item(box,'small',q.branch + (q.pushError ? ' · Отправка ожидает повтора' : ''))
    for (const t of q.tasks) {
      const waiting = t.needs.filter(id=>!q.tasks.some(x=>x.id===id && x.state==='completed'))
      const state = !live && t.state==='running' ? 'Прервано' : labels[t.state]
      item(box,'p',[t.id,state,waiting.length ? 'Ждёт ' + waiting.join(', ') : '',t.phase,t.commit?.slice(0,8),t.error].filter(Boolean).join(' · '))
      if (t.work) {
        const details = item(box,'details')
        item(details,'summary','Отчёт · вызовов ' + t.calls.length + ' · проверок ' + t.results.length)
        item(details,'small',t.work)
        if (t.conflict) item(details,'p','Конфликт · ' + t.conflict)
        for (const c of t.calls) item(details,'p',c.role + ' · ' + Math.round((c.ms??0)/1000) + ' c · ' + JSON.stringify(c.tokens) + ' ' + JSON.stringify(c.tools))
        for (const r of t.results) item(details,'p',r.kind + ' · ' + r.ms + ' мс · код ' + r.code)
      }
      if (!live && ['needs_attention','deferred'].includes(t.state)) {
        button(box,'Повторить ' + t.id,()=>launch('resume',{id:run.id,retry:{queue:i,id:t.id}}))
      }
    }
  })
  if (!live && run.queues.some(q=>q.pushError || q.tasks.some(t=>t.state!=='completed'))) {
    button(box,'Продолжить запуск',()=>launch('resume',{id:run.id}))
  }
}
async function historyView() {
  if (busy) return
  const runs = await call('history')
  $('monitor').replaceChildren()
  item($('monitor'),'h2',runs.length ? 'Запуски' : 'Запусков пока нет')
  runs.forEach(run=>report(run,false))
  $('monitor').scrollIntoView()
}
async function launch(action,data) {
  if (busy) return
  delete $('monitor').dataset.visible
  busy = true
  $('start').disabled = true
  $('error').textContent = ''
  $('state').textContent = 'Выполняется'
  $('settings').open = false
  try { await call(action,data) }
  finally {
    busy = false
    $('start').disabled = false
    $('state').textContent = 'Остановлено · см. результаты'
    await historyView()
  }
}
listen(run=>{
  $('monitor').replaceChildren()
  report(run,true)
  if (!$('monitor').dataset.visible) {
    $('monitor').scrollIntoView()
    $('monitor').dataset.visible = 'true'
  }
})
window.onunhandledrejection = e => {
  $('error').textContent = e.reason?.message || String(e.reason)
  $('error').scrollIntoView()
}
$('add').onclick = () => {
  queues.push({name:'',selected:true,tasks:[{id:'',prompt:'',after:''}]})
  draw()
}
$('pick').onclick = async () => { $('repo').value = await call('pick') || $('repo').value }
$('save').onclick = async () => {
  await call('save',config())
  $('state').textContent = 'Черновик сохранён'
}
$('history').onclick = historyView
$('start').onclick = async () => {
  await call('save',config())
  await launch('start',selected())
}
call('load').then(data=>{
  if (!data) return $('add').click()
  queues = data.queues
  for (const key of fields) $(key)[$(key).type==='checkbox'?'checked':'value'] = data[key] ?? ($(key).type==='checkbox' ? false : '')
  draw()
})
