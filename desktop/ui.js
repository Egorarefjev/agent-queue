const $ = id => document.getElementById(id)
const { call, listen } = window.queue
const fields = ['repo','base','workDirectory','model','opencodeExecutable','opencodeConfig','opencodeData','setup','checks','plan','chain','push']
let queues = [], busy = false, loaded = false, saveVersion = 0, currentView = 'editor'
let latestRun
const emptyTask = () => ({id:'',prompt:'',after:''})

function item(parent, tag, text = '') {
  const node = document.createElement(tag)
  node.textContent = text
  parent.append(node)
  return node
}
function errorText(error) {
  return String(error?.message ?? error).replace(/^Error invoking remote method 'queue': Error: /,'')
    .replace('Provide at least one check as an argument array','Добавьте хотя бы одну команду проверки в настройках.')
    .replace('Choose a repository, base branch and model','Укажите репозиторий, исходную ветку и модель.')
    .replace('Expected an absolute path for workDirectory','Укажите абсолютный путь к папке рабочих копий.')
    .replace('Select queues','Выберите хотя бы одну очередь.')
    .replace('Expected tasks','В выбранной очереди нет задач.')
    .replace('Invalid or duplicate task ID','У задач должны быть уникальные непустые имена.')
    .replace('Unknown dependency: ','Не найдена зависимость: ')
    .replace('Dependency cycle at ','Циклическая зависимость: ')
    .replace('Missing name or prompt','Заполните название очереди и промпты задач.')
}
function showError(error) {
  $('error').textContent = errorText(error)
  $('error').hidden = false
}
function clearError() { $('error').hidden = true; $('error').textContent = '' }
function button(parent, text, action) {
  const node = item(parent,'button',text)
  node.onclick = async () => {
    try { await action() } catch (error) { showError(error) }
  }
  return node
}
function config() {
  const data = {queues}
  for (const key of fields) data[key] = $(key).type === 'checkbox' ? $(key).checked : $(key).value
  return data
}
async function saveDraft() {
  if (!loaded) return false
  const version = ++saveVersion
  $('save-status').textContent = 'Сохранение…'
  $('save-status').classList.remove('error-text')
  try {
    await call('save',config())
    if (version === saveVersion) $('save-status').textContent = 'Сохранено автоматически'
    return true
  } catch (error) {
    if (version === saveVersion) {
      $('save-status').textContent = 'Не сохранено: ' + errorText(error)
      $('save-status').classList.add('error-text')
    }
    return false
  }
}
function changed() {
  clearError()
  refreshValidation()
  void saveDraft()
}
function dependencies(task) {
  return task.after.split(',').map(x=>x.trim()).filter(Boolean)
}
function refreshValidation() {
  const count = queues.filter(q=>q.selected).reduce((n,q)=>n+q.tasks.length,0)
  $('queue-count').textContent = 'Выбрано задач: ' + count
  const checksMissing = !$('checks').value.trim()
  $('checks-hint').textContent = checksMissing ? 'Добавьте команду проверки перед запуском.' : 'Одна команда или JSON-массив аргументов на строку.'
  $('checks-hint').classList.toggle('error-text',checksMissing)
  for (const [i,q] of queues.entries()) {
    const card = $('queues').children[i]
    if (!card) continue
    const ids = q.tasks.map(t=>t.id.trim())
    const issues = []
    const duplicates = ids.filter((id,j)=>id && ids.indexOf(id)!==j)
    if (duplicates.length) issues.push('Повторяющиеся имена: ' + [...new Set(duplicates)].join(', '))
    const missing = [...new Set(q.tasks.flatMap(dependencies).filter(id=>!ids.includes(id)))]
    if (missing.length) issues.push('Нет зависимостей: ' + missing.join(', ') +
      '. Добавьте эти задачи либо удалите связи с уже выполненными задачами.')
    card.querySelector('.task-error').textContent = issues.join('\n')
  }
}
function edit(parent, obj, key, label, tag = 'input', update) {
  const wrapper = item(parent,'label',label)
  const field = item(wrapper,tag)
  field.value = obj[key]
  field.oninput = () => { obj[key] = field.value; update?.(); changed() }
  return field
}
function draw() {
  $('queues').replaceChildren()
  for (const q of queues) {
    const card = item($('queues'),'article')
    const row = item(card,'div'); row.className = 'queue-heading'
    const selection = item(row,'label'); selection.className = 'checkbox'
    const select = item(selection,'input')
    select.type = 'checkbox'; select.checked = q.selected; select.setAttribute('aria-label','Выбрать очередь')
    select.onchange = () => { q.selected = select.checked; changed() }
    const name = item(row,'input')
    name.value = q.name; name.placeholder = 'Название очереди'; name.setAttribute('aria-label','Название очереди')
    name.oninput = () => { q.name = name.value; changed() }
    item(row,'span',q.tasks.length + ' задач')
    button(row,'Удалить',()=>{
      if (confirm('Удалить очередь из черновика?')) {
        queues = queues.filter(x=>x!==q); draw(); changed()
      }
    })
    const actions = item(card,'div'); actions.className = 'queue-actions'
    button(actions,'Импорт .md',async ()=>{
      const imported = await call('import-markdown')
      if (!imported.length || !queues.includes(q)) return
      const existing = q.tasks.filter(t=>t.id.trim() || t.prompt.trim() || t.after.trim())
      const ids = new Set(existing.map(t=>t.id.trim()))
      for (const t of imported) {
        if (ids.has(t.id)) throw Error('Задача уже существует: ' + t.id)
        ids.add(t.id)
      }
      q.tasks = [...existing,...imported]
      draw(); changed()
    })
    button(actions,'+ Задача',()=>{q.tasks.push(emptyTask());draw();changed()})
    item(card,'p').className = 'task-error'
    for (const t of q.tasks) {
      const task = item(card,'div'); task.className = 'task'
      const head = item(task,'div'); head.className = 'task-head'
      edit(head,t,'id','Имя задачи')
      const after = edit(head,t,'after','Зависимости (необязательно)')
      after.placeholder = 'Нет зависимостей'
      button(head,'Убрать',()=>{q.tasks=q.tasks.filter(x=>x!==t);draw();changed()})
      const details = item(task,'details'); details.className = 'task-body'
      const summary = item(details,'summary')
      const title = () => { summary.textContent = t.prompt.trim().split('\n')[0]?.replace(/^#+\s*/,'').slice(0,100) || 'Добавить промпт' }
      title()
      details.open = !t.prompt.trim()
      const prompt = edit(details,t,'prompt','Промпт задачи','textarea',title)
      prompt.rows = 10
    }
  }
  refreshValidation()
}
function commands(value) {
  return value.trim().split('\n').filter(x=>x.trim()).map((line,i)=>{
    try {
      const args = line.trim().startsWith('[') ? JSON.parse(line) : line.trim().split(/\s+/)
      if (!Array.isArray(args) || !args.length || args.some(x=>typeof x!=='string')) throw Error()
      return args
    } catch { throw Error('Некорректная команда в строке ' + (i+1) + '. Используйте JSON-массив строк или обычную команду.') }
  })
}
function selected() {
  const data = config()
  data.queues = queues.filter(q=>q.selected).map(q=>({
    name:q.name, tasks:q.tasks.map(t=>({id:t.id.trim(),prompt:t.prompt,needs:dependencies(t)})),
  }))
  return {...data,setup:commands(data.setup),checks:commands(data.checks)}
}
function switchView(view) {
  currentView = view
  $('editor').hidden = view !== 'editor'
  $('monitor').hidden = view !== 'monitor'
  $('editor-tab').setAttribute('aria-pressed',String(view==='editor'))
  $('history').setAttribute('aria-pressed',String(view==='monitor'))
}
const labels = {running:'В работе',completed:'Готово',pending:'Ожидает',needs_attention:'Нужно исправить',deferred:'Отложено'}
function report(run, live) {
  const box = item($('monitor'),'div'); box.className='report-card'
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
      if (t.plan) {
        const plan = item(box,'details')
        plan.dataset.key = run.id+':'+i+':'+t.id+':plan'
        item(plan,'summary','План реализации · ' + t.plan.length + ' символов')
        item(plan,'p',t.plan)
      }
      if (t.work) {
        const details = item(box,'details')
        details.dataset.key = run.id+':'+i+':'+t.id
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
function renderRuns(runs,live) {
  const open = new Set([...$('monitor').querySelectorAll('details[open]')].map(x=>x.dataset.key))
  $('monitor').replaceChildren()
  item($('monitor'),'h1',live?'Текущий запуск':'Запуски')
  if (!runs.length) item($('monitor'),'p','Запусков пока нет')
  runs.forEach(run=>report(run,live))
  for (const d of $('monitor').querySelectorAll('details')) d.open = open.has(d.dataset.key)
}
async function historyView() {
  switchView('monitor')
  if (busy) { renderRuns(latestRun ? [latestRun] : [],true); return }
  const runs = await call('history')
  if (!busy && currentView==='monitor') renderRuns(runs,false)
}
async function launch(action,data) {
  if (busy) return
  clearError()
  busy = true
  $('start').disabled = true
  if (action==='start') {
    try {
      await call('validate',data)
      if (!await saveDraft()) throw Error('Не удалось сохранить черновик. Проверьте сообщение в настройках.')
    } catch (error) {
      showError(error); busy = false; $('start').disabled = false; return
    }
  }
  latestRun = null
  $('state').textContent = 'Выполняется'
  switchView('monitor')
  renderRuns([],true)
  try {
    await call(action,data)
    $('state').textContent = 'Запуск остановлен'
    if (currentView==='monitor') {
      const runs = await call('history'); renderRuns(runs,false)
    }
  } catch (error) {
    $('state').textContent = 'Ошибка запуска'
    showError(error)
    if (!latestRun) switchView('editor')
  } finally {
    busy = false; $('start').disabled = false
  }
}
listen(run=>{
  latestRun = run
  if (currentView==='monitor') renderRuns([run],true)
})
window.onunhandledrejection = e => { showError(e.reason) }
$('add').onclick = () => { queues.push({name:'',selected:true,tasks:[emptyTask()]});draw();changed() }
$('pick').onclick = async () => {
  const path = await call('pick')
  if (path) { $('repo').value = path; changed() }
}
$('pick-work').onclick = async () => {
  const path = await call('pick')
  if (path) { $('workDirectory').value = path; changed() }
}
$('import-config').onclick = async () => {
  try {
    const settings = await call('import-config')
    if (!settings) return
    for (const key of fields) {
      if (settings[key] === undefined) continue
      $(key)[$(key).type==='checkbox'?'checked':'value'] = settings[key]
    }
    changed()
  } catch(error) { showError(error) }
}
$('npm-checks').onclick = () => {
  if ($('checks').value.trim() && $('checks').value.trim()!=='node --test' && !confirm('Заменить текущие команды проверок?')) return
  $('checks').value = 'npm test\nnpm run lint --if-present\nnpm run check --if-present\nnpm run build --if-present'
  changed()
}
$('save').onclick = async () => { if (await saveDraft()) $('save-status').textContent = 'Сохранено' }
$('history').onclick = historyView
$('editor-tab').onclick = () => switchView('editor')
$('start').onclick = async () => {
  if (busy) return
  try { await launch('start',selected()) } catch(error) { showError(error) }
}
for (const key of fields) $(key).addEventListener('input',changed)
call('load').then(async data=>{
  if (data) {
    queues = Array.isArray(data.queues) ? data.queues : []
    for (const key of fields) {
      if (data[key]!==undefined) $(key)[$(key).type==='checkbox'?'checked':'value'] = data[key]
    }
  } else queues = [{name:'',selected:true,tasks:[emptyTask()]}]
  if (!$('workDirectory').value.trim()) $('workDirectory').value = await call('default-work-directory')
  loaded = true
  $('start').disabled = false
  $('save-status').textContent = data ? 'Настройки восстановлены' : 'Автосохранение включено'
  draw()
}).catch(error=>{ $('save-status').textContent = 'Не удалось прочитать черновик'; showError(error) })
