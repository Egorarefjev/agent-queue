const $ = id => document.getElementById(id)
const { call, listen } = window.queue
const fields = ['repo','base','workDirectory','model','opencodeExecutable','opencodeConfig','opencodeData','contextLimit','fixContextThreshold','setup','format','checks','plan','chain','push']
let queues = [], busy = false, loaded = false, saveVersion = 0, currentView = 'editor'
let latestRun, profiles=[]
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
    .replace('Each formatter must have exactly one {files} argument','Каждая команда форматирования должна содержать один аргумент {files}.')
    .replace('Invalid context limit','Укажите целое положительное число токенов контекста.')
    .replace('Invalid fix context threshold','Порог новой сессии должен быть от 0 до 100%.')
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
    const toggle = button(row,q.collapsed?'Развернуть':'Свернуть',()=>{q.collapsed=!q.collapsed;draw();void saveDraft()})
    toggle.setAttribute('aria-expanded',String(!q.collapsed))
    button(row,'Удалить',()=>{
      if (confirm('Удалить очередь из черновика?')) {
        queues = queues.filter(x=>x!==q); draw(); changed()
      }
    })
    item(card,'p').className = 'task-error'
    const body = item(card,'div'); body.hidden = !!q.collapsed
    const actions = item(body,'div'); actions.className = 'queue-actions'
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
    for (const t of q.tasks) {
      const task = item(body,'div'); task.className = 'task'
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
  return {...data,setup:commands(data.setup),format:commands(data.format),checks:commands(data.checks)}
}
function switchView(view) {
  currentView = view
  $('editor').hidden = view !== 'editor'
  $('monitor').hidden = view !== 'monitor'
  $('editor-tab').setAttribute('aria-pressed',String(view==='editor'))
  $('history').setAttribute('aria-pressed',String(view==='monitor'))
}
const labels = {running:'В работе',completed:'Готово',pending:'Ожидает',needs_attention:'Нужно исправить',deferred:'Отложено'}
const phases = {prepare:'Подготовка',setup:'Зависимости',format:'Форматирование',plan:'План',build:'Разработка',fix:'Исправление',verify:'Проверка',requested:'Проверка по запросу',review:'Ревью'}
const phaseLabel = name => phases[name?.split(':')[0]] || name || '—'
const number = n => Number.isFinite(n) ? n.toLocaleString('ru-RU') : '—'
function duration(ms) {
  const sec = Math.max(0,Math.floor(ms/1000))
  return [Math.floor(sec/3600),Math.floor(sec/60)%60,sec%60].map(n=>String(n).padStart(2,'0')).join(':')
}
function timed(node,start,end) {
  if (!Number.isFinite(start)) {node.textContent='—';return}
  node.dataset.start = start
  if (Number.isFinite(end)) node.dataset.end = end
  node.classList.add('clock')
}
function updateTimers() {
  const now = Date.now()
  for (const node of $('monitor').querySelectorAll('[data-start]')) {
    const ms = Math.max(0,Number(node.dataset.end ?? now)-Number(node.dataset.start))
    if (node.classList.contains('phase-segment')) {
      node.style.flexGrow = Math.max(1,ms)
      node.title = node.dataset.label + ' · ' + duration(ms)
    } else node.textContent = duration(ms)
  }
}
setInterval(updateTimers,1000)
function progress(parent,tasks) {
  const counts = Object.keys(labels).map(state=>[state,tasks.filter(t=>t.state===state).length])
  const done = counts.find(([s])=>s==='completed')[1]
  const line = item(parent,'div');line.className='progress-caption'
  item(line,'strong',done+' / '+tasks.length+' задач · '+(tasks.length?Math.round(done/tasks.length*100):0)+'%')
  item(line,'small',counts.filter(([s,n])=>n && s!=='completed').map(([s,n])=>labels[s]+': '+n).join(' · '))
  const bar = item(parent,'div');bar.className='progress-track'
  bar.setAttribute('role','img');bar.setAttribute('aria-label',line.textContent)
  for (const [state,n] of counts) if(n) {
    const segment = item(bar,'div');segment.className='progress-segment '+state
    segment.style.flexGrow=n;segment.title=labels[state]+': '+n
  }
}
function timeline(parent,t,active) {
  const data = (t.timeline || []).filter(p=>Number.isFinite(p.started))
  if (!data.length) return
  item(parent,'small','Время этапов (включая повторные попытки)')
  const bar = item(parent,'div');bar.className='timeline-track'
  const legend = item(parent,'div');legend.className='chart-legend'
  for (const p of data) {
    const key=p.name.split(':')[0], label=phaseLabel(p.name)
    const end=p.finished ?? (active?undefined:Math.max(p.started,t.finished??p.started))
    const segment=item(bar,'div');segment.className='phase-segment phase-'+key
    segment.dataset.label=label;timed(segment,p.started,end)
    const entry=item(legend,'span');entry.className='legend-entry'
    item(entry,'i').className='phase-'+key
    item(entry,'span',label+' ')
    timed(item(entry,'span'),p.started,end)
  }
}
function callMetrics(parent,c,active,ordinal,contextLimit) {
  const head=item(parent,'div');head.className='call-heading'
  item(head,'strong',phaseLabel(c.role) + (ordinal ? ' #' + ordinal : ''))
  if(c.sessionDecision) {
    const d=c.sessionDecision
    const reason={threshold:'достигнут порог',below_threshold:'ниже порога',unknown:'нет надёжной оценки',disabled:'адаптация отключена',no_session:'нет предыдущей сессии'}[d.reason]
    item(head,'small',(d.fresh?'Новая сессия':'Продолжение сессии')+' · '+reason+(Number.isFinite(d.percent)?' · ~'+d.percent.toFixed(1)+'% / порог '+d.threshold+'%':''))
  }
  timed(item(head,'span'),c.started,c.finished??(Number.isFinite(c.ms)?c.started+c.ms:active?undefined:c.lastOutputAt??c.started))
  item(head,'small','Шагов: '+(c.steps??0))
  if(c.compactions) item(head,'small','Сжатий в сессии: '+c.compactions.count)
  if(c.lastTool) item(head,'small','Последний инструмент: '+c.lastTool.name)
  if(active && c.lastOutputAt) {
    item(head,'small','С последнего вывода:')
    timed(item(head,'span'),c.lastOutputAt)
  }
  const sample=c.samples?.at(-1)
  if(sample) {
    const metrics=item(parent,'div');metrics.className='metric-grid'
    for(const [label,value] of [['Вход',sample.input],['Чтение кэша',sample.cacheRead],['Выход',sample.output]]) {
      const m=item(metrics,'div');item(m,'small',label);item(m,'strong',number(value))
    }
    const samples=c.samples.slice(-24)
    item(parent,'small','Выходные токены за последние '+samples.length+' шагов')
    const chart=item(parent,'div');chart.className='token-chart'
    chart.setAttribute('role','img');chart.setAttribute('aria-label','Выходные токены по шагам: '+samples.map(s=>s.step+': '+number(s.output)).join(', '))
    const max=Math.max(1,...samples.map(s=>s.output??0))
    for(const s of samples) {
      const col=item(chart,'div');col.className='chart-column';col.title='Шаг '+s.step+' · '+number(s.output)+' токенов'
      const bar=item(col,'div');bar.style.height=(100*(s.output??0)/max)+'%'
    }
    if(Number.isFinite(contextLimit) && contextLimit>0 && Number.isFinite(sample.total) && sample.total>0 && sample.total<=contextLimit) {
      item(parent,'small','Оценка контекста последнего завершённого шага: ~'+(sample.total/contextLimit*100).toFixed(1)+'% ('+number(sample.total)+' / '+number(contextLimit)+'). Не показание KV-кэша.')
    } else item(parent,'small','Последний завершённый шаг. Заполненность контекста неизвестна.')
  }
  item(parent,'small','Накопленные токены: '+JSON.stringify(c.tokens??{})+' · '+JSON.stringify(c.tools??{}))
}
function compactionSummary(task) {
  const sessions=new Map(), measured=new Map()
  for(const c of task.calls??[]) {
    if(!c.session) continue
    sessions.set(c.session,c)
    if(Number.isInteger(c.compactions?.count)) measured.set(c.session,c.compactions.count)
  }
  if(!measured.size) return 'Сжатия: нет данных'
  const total=[...measured.values()].reduce((a,b)=>a+b,0)
  return 'Сжатия: '+total+([...sessions.values()].some(c=>!c.compactions)?' (частичные данные)':'')+' · после завершённых вызовов'
}
function taskJournal(parent,t,key) {
  const logs=[]
  for(const c of t.calls??[]) {
    for(const entry of c.journal??[]) logs.push({...entry,role:c.role})
  }
  for(const r of t.results??[]) logs.push({at:r.finished,role:r.kind,kind:'check',name:'Код '+r.code,error:r.diagnostic,failed:r.code!==0})
  if(t.error) logs.push({at:t.finished,kind:'error',role:t.phase,error:t.error})
  if(!logs.length) return
  const sorted=logs.sort((a,b)=>(a.at??0)-(b.at??0)), shown=sorted.slice(-200).reverse()
  const details=item(parent,'details');details.dataset.key=key;details.className='journal'
  const dropped=(t.calls??[]).reduce((n,c)=>n+(c.journalDropped??0),0)
  item(details,'summary','Журнал действий и ошибок · '+(sorted.length+dropped)+' событий')
  const body=item(details,'div');body.className='journal-body'
  const render=()=>{
    if(!details.open || body.childNodes.length) return
    if(dropped+sorted.length-shown.length>0) item(body,'small','Показаны последние '+shown.length+' событий.')
    for(const e of shown) {
      const row=item(body,'div');row.className='journal-row'+(e.failed || e.kind==='error'?' journal-error':'')
      item(row,'small',(Number.isFinite(e.at)?new Date(e.at).toLocaleTimeString('ru-RU')+' · ':'')+phaseLabel(e.role))
      item(row,'span',[e.kind==='tool'?e.name:e.kind==='check'?'Проверка · '+e.name:'Ошибка',e.file].filter(Boolean).join(' · '))
      if(e.error) item(row,'pre',e.error)
    }
  }
  details.addEventListener('toggle',render)
}
function report(run, live) {
  const box = item($('monitor'),'div'); box.className='report-card'
  item(box,'small',run.repo+' · '+run.model+' · '+run.id)
  if (live) {
    button(box,'Пауза',()=>call('pause',{id:run.id}))
    button(box,'Отложить текущую',()=>call('skip',{id:run.id}))
  }
  const tasks=run.queues.flatMap(q=>q.tasks)
  progress(box,tasks)
  const activeTask=live && tasks.find(t=>t.state==='running' && !t.finished)
  if(activeTask) {
    const current=item(box,'div');current.className='call-heading'
    item(current,'strong',activeTask.id+' · '+phaseLabel(activeTask.phase))
    const phase=activeTask.timeline?.at(-1)
    item(current,'small','Время этапа:')
    timed(item(current,'span'),phase?.started,phase?.finished)
  }
  run.queues.forEach((q,i)=>{
    const queue=item(box,'details');queue.className='run-queue';queue.dataset.key=run.id+':queue:'+i
    queue.open=run.queues.length===1 || q.tasks.some(t=>t.state==='running')
    const summary=item(queue,'summary',q.name)
    progress(summary,q.tasks)
    const working=q.tasks.find(t=>t.state==='running')
    if(live && working) item(summary,'small',working.id+' · '+phaseLabel(working.phase))
    item(queue,'small',q.branch+(q.pushError?' · Отправка ожидает повтора':''))
    for (const t of q.tasks) {
      const task=item(queue,'section');task.className='run-task'
      const waiting=t.needs.filter(id=>!q.tasks.some(x=>x.id===id && x.state==='completed'))
      const active=live && t.state==='running' && !t.finished
      const state=!live && t.state==='running'?'Прервано':labels[t.state]
      const heading=item(task,'div');heading.className='task-status'
      item(heading,'strong',t.id)
      item(heading,'span',state).className='status-label '+t.state
      if(t.phase && t.state!=='pending') item(heading,'small',phaseLabel(t.phase))
      if(t.calls?.length) item(heading,'small',compactionSummary(t))
      if(t.started) timed(item(heading,'span'),t.started,t.finished??(active?undefined:Math.max(t.started,...(t.timeline??[]).map(p=>p.finished??p.started),...(t.calls??[]).map(c=>c.finished??c.lastOutputAt??c.started??0))))
      if(waiting.length || t.commit || t.error) item(task,'small',[waiting.length?'Ждёт '+waiting.join(', '):'',t.commit?.slice(0,8),t.error].filter(Boolean).join(' · '))
      if(active) {
        timeline(task,t,true)
        const c=t.calls?.at(-1)
        if(c && !c.finished && c.ms===undefined) callMetrics(task,c,true,t.calls.filter(x=>x.role===c.role).length,run.contextLimit)
      }
      taskJournal(task,t,run.id+':'+i+':'+t.id+':journal')
      if(t.plan) {
        const plan=item(task,'details');plan.dataset.key=run.id+':'+i+':'+t.id+':plan'
        item(plan,'summary','План реализации · '+t.plan.length+' символов');item(plan,'p',t.plan)
      }
      if(t.work) {
        const details=item(task,'details');details.dataset.key=run.id+':'+i+':'+t.id
        item(details,'summary','Отчёт · вызовов '+t.calls.length+' · проверок '+t.results.length)
        item(details,'small',t.work)
        if(t.conflict) item(details,'p','Конфликт · '+t.conflict)
        if(!active) timeline(details,t,false)
        for(const c of t.calls) {
          if(active && c===t.calls.at(-1) && !c.finished && c.ms===undefined) continue
          callMetrics(item(details,'div'),c,false,t.calls.slice(0,t.calls.indexOf(c)+1).filter(x=>x.role===c.role).length,run.contextLimit)
        }
        for(const r of t.results) item(details,'p',phaseLabel(r.kind)+' · '+duration(r.ms)+' · код '+r.code)
      }
      if(!live && ['needs_attention','deferred'].includes(t.state)) {
        button(task,'Повторить '+t.id,()=>launch('resume',{id:run.id,retry:{queue:i,id:t.id}}))
        if($('format').value.trim()) button(task,'Повторить с автоформатированием',()=>resumeWithFormat(run.id,{queue:i,id:t.id}))
      }
    }
  })
  if(!live && run.queues.some(q=>q.pushError || q.tasks.some(t=>t.state!=='completed'))) {
    button(box,'Продолжить запуск',()=>launch('resume',{id:run.id}))
    if($('format').value.trim()) button(box,'Продолжить с автоформатированием',()=>resumeWithFormat(run.id))
  }
}
function renderRuns(runs,live) {
  const open = new Map([...$('monitor').querySelectorAll('details')].map(x=>[x.dataset.key,x.open]))
  $('monitor').replaceChildren()
  item($('monitor'),'h1',live?'Текущий запуск':'Запуски')
  if(!runs.length) item($('monitor'),'p','Запусков пока нет')
  runs.forEach(run=>report(run,live))
  for(const d of $('monitor').querySelectorAll('details')) if(open.has(d.dataset.key)) d.open=open.get(d.dataset.key)
  updateTimers()
}
function resumeWithFormat(id,retry) {
  const format=commands($('format').value)
  if(!format.length) throw Error('Укажите команду форматирования в настройках.')
  if(confirm('Применить команды автоформатирования к существующему запуску?')) return launch('resume',{id,retry,format})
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
$('collapse-all').onclick = () => {for(const q of queues) q.collapsed=true;draw();void saveDraft()}
$('expand-all').onclick = () => {for(const q of queues) q.collapsed=false;draw();void saveDraft()}
$('add').onclick = () => { queues.push({name:'',selected:true,tasks:[emptyTask()]});draw();changed() }
$('pick').onclick = async () => {
  const path = await call('pick')
  if (path) { $('repo').value = path; changed() }
}
$('pick-work').onclick = async () => {
  const path = await call('pick')
  if (path) { $('workDirectory').value = path; changed() }
}
function drawProfiles(selection='') {
  const select=$('profile-select')
  select.replaceChildren()
  item(select,'option','Не выбран').value=''
  for(const p of profiles) item(select,'option',p.name).value=p.name
  select.value=selection
  $('profile-load').disabled=$('profile-delete').disabled=!select.value
}
$('profile-select').onchange=()=>{
  const name=$('profile-select').value
  $('profile-load').disabled=$('profile-delete').disabled=!name
  $('profile-name').value=name
}
$('profile-save').onclick=async()=>{
  try {
    const name=$('profile-name').value.trim()
    const exists=profiles.some(p=>p.name===name)
    if(exists && !confirm('Обновить профиль «'+name+'»?')) return
    profiles=await call('save-profile',{name,settings:config(),replace:exists})
    drawProfiles(name)
  } catch(error) { showError(error) }
}
$('profile-load').onclick=()=>{
  const p=profiles.find(p=>p.name===$('profile-select').value)
  if(!p) return
  for(const key of fields) if(p.settings[key]!==undefined) $(key)[$(key).type==='checkbox'?'checked':'value']=p.settings[key]
  $('format').value=p.settings.format??''
  $('profile-name').value=p.name
  changed()
}
$('profile-delete').onclick=async()=>{
  try {
    const name=$('profile-select').value
    if(!name || !confirm('Удалить профиль «'+name+'»?')) return
    profiles=await call('delete-profile',name)
    $('profile-name').value=''
    drawProfiles()
  } catch(error) {showError(error)}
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
$('prettier-format').onclick = () => {
  if($('format').value.trim() && !confirm('Заменить текущую команду форматирования?')) return
  $('format').value='npm exec --offline --yes=false -- prettier --write --ignore-unknown -- {files}'
  changed()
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
  try { profiles=await call('profiles');drawProfiles() } catch(error) {showError(error)}
}).catch(error=>{ $('save-status').textContent = 'Не удалось прочитать черновик'; showError(error) })
