let completedMatch, dependencies, restoreQueue
const $ = id => document.getElementById(id)
const { call, listen } = window.queue
const promptFields=['instructions','planPrompt','buildPrompt','fixPrompt','reviewPrompt']
const fields = [...promptFields,'repo','base','workDirectory','model','opencodeExecutable','opencodeConfig','opencodeData','contextLimit','fixContextThreshold','maxFixAttempts','idleTimeout','commandTimeout','agentTimeout','polystrataPort','preflight','eslintFix','setup','format','checks','plan','push']
let queues = [], busy = false, loaded = false, saveVersion = 0, currentView = 'editor'
let latestRun, profiles=[], editingProfile='', draftDefaults, savingProfile=false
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
    .replace('Expected an absolute path for reportDirectory','Укажите абсолютный путь к папке отчётов.')
    .replace('No verified commits to push','Нет проверенных коммитов для отправки.')
    .replace('Expected an absolute path for workDirectory','Укажите абсолютный путь к папке рабочих копий.')
    .replace('Each formatter must have exactly one {files} argument','Каждая команда форматирования должна содержать один аргумент {files}.')
    .replace('Invalid context limit','Укажите целое положительное число токенов контекста.')
    .replace('Invalid fix budget','Укажите целое положительное число попыток исправления.')
    .replace('Invalid fix context threshold','Порог новой сессии должен быть от 0 до 100%.')
    .replace('Select queues','Выберите хотя бы одну очередь.')
    .replace('Expected tasks','В выбранной очереди нет задач.')
    .replace('Invalid or duplicate task ID','У задач должны быть уникальные непустые имена.')
    .replace('Unknown dependency: ','Не найдена зависимость: ')
    .replace('Dependency cycle at ','Циклическая зависимость: ')
    .replace('Missing name or prompt','Заполните название очереди и промпты задач.')
    .replace('Missing saved worktree','Сохранённая рабочая папка отсутствует')
    .replace('Another run is active','Другой запуск уже выполняется')
    .replace('Deferred','Задача отложена')
    .replace('No progress or repeated changes','Исправления повторяются. Проверьте последнее замечание и журнал попыток.')
    .replace('Fix budget exhausted','Лимит попыток исправления исчерпан.')
    .replace('Repeated steps without new tool activity','Инструменты повторяют действия без новых результатов.')
    .replace('Ambiguous review verdict','Ревьюер дважды не предоставил однозначный вердикт.')
    .replace('Error excerpts:','Фрагменты ошибок:')
    .replace('Output tail:','Конец вывода:')
    .replace('additional diagnostic lines omitted','часть диагностических строк пропущена')
}
let copyTimer
function copyFeedback(message) {
  $('copy-status').textContent=message;$('copy-status').hidden=false
  clearTimeout(copyTimer);copyTimer=setTimeout(()=>$('copy-status').hidden=true,2000)
}
function copyError(parent,text) {
  const node=button(parent,'⧉',async()=>{
    try {
      await call('copy-error',String(text))
      node.textContent='✓';node.title='Скопировано';copyFeedback('Скопировано')
    } catch {
      node.textContent='!';node.title='Не удалось скопировать';copyFeedback(node.title);node.setAttribute('aria-label',node.title)
    }
    setTimeout(()=>{node.textContent='⧉';node.title='Копировать ошибку';node.setAttribute('aria-label',node.title)},2000)
  })
  node.className='copy-error';node.title='Копировать ошибку';node.setAttribute('aria-label',node.title)
}
function showError(error) {
  $('error').textContent = errorText(error)
  copyError($('error'),String(error?.message??error))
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
function formSettings() {
  return Object.fromEntries(fields.map(key=>[key,$(key).type==='checkbox'?$(key).checked:$(key).value]))
}
const defaultSettings = formSettings()
function applySettings(settings) {
  for(const key of fields) $(key)[$(key).type==='checkbox'?'checked':'value']=settings[key]??defaultSettings[key]
}
function config() {
  return {queues,reportDirectory:$('reportDirectory').value,chain:$('chain').checked,
    ...(editingProfile?draftDefaults:formSettings())}
}
const settingsFor = q => q.profile ? profiles.find(p=>p.name===q.profile)?.settings : config()
const currentProfile = () => profiles.find(p=>p.name===editingProfile)
function profileDirty() {
  const profile=currentProfile()
  if(!profile) return false
  const values=formSettings()
  return fields.some(key=>values[key] !== (profile.settings[key]??defaultSettings[key]))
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
function removeCompleted(completed) {
  let removed=false
  for(let i=queues.length-1;i>=0;i--) {
    const draft=queues[i]
    if(!completed.some(q=>completedMatch(draft,q,settingsFor(draft)))) continue
    queues.splice(i,1)
    $('queues').children[i].remove()
    removed=true
  }
  if(removed) {
    $('empty-queues').hidden=queues.length>0
    refreshValidation()
    void saveDraft()
  }
}
$('old-completed').onclick=async()=>{
  try {
    const completed=(await call('history')).flatMap(run=>run.queues.filter(q=>!q.draftId))
    const matches=queues.filter(d=>!d.draftId&&completed.some(q=>completedMatch(d,q,settingsFor(d))))
    if(!matches.length) return alert('Совпадений с выполненными очередями нет.')
    if(confirm('Убрать из редактора очереди, совпадающие с историей?\n'+matches.map(q=>q.name).join('\n'))) {
      removeCompleted(completed)
      $('old-completed').hidden=true
    }
  } catch(error) { showError(error) }
}
function refreshValidation() {
  const defaults=queues.filter(q=>!q.profile).map(q=>q.name||'Без названия')
  const assigned=editingProfile?queues.filter(q=>q.profile===editingProfile).map(q=>q.name||'Без названия'):defaults
  $('settings-title').textContent=editingProfile?'Настройки: '+editingProfile:'Настройки по умолчанию'
  $('settings-scope').textContent='Используют эти настройки: '+(assigned.join(', ')||'нет очередей')
  $('profile-notice').textContent=editingProfile
    ?(profileDirty()?'Есть несохранённые изменения. Очереди используют сохранённую версию профиля.':'Показаны сохранённые настройки профиля.')
    :'Изменения настроек по умолчанию сохраняются автоматически.'
  const count = queues.filter(q=>q.selected).reduce((n,q)=>n+q.tasks.length,0)
  $('queue-count').textContent = 'Выбрано задач: ' + count
  const countPrompts=promptFields.filter(key=>$(key).value.trim()).length
  $('prompt-summary').textContent='Инструкции для модели'+(countPrompts?' · '+countPrompts+' из '+promptFields.length:'')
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
    const settings=settingsFor(q)
    card.querySelector('.queue-repo').textContent=settings?[settings.repo||'Репозиторий не выбран',settings.base,settings.model].filter(Boolean).join(' · '):'Репозиторий не выбран'
    if(!settings) issues.push('Назначенный профиль не найден.')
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
  $('empty-queues').hidden=queues.length>0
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
    const assignment=item(card,'div');assignment.className='queue-profile'
    const label=item(assignment,'label','Профиль очереди')
    const profile=item(label,'select')
    item(profile,'option','Настройки по умолчанию').value=''
    for(const p of profiles) item(profile,'option',p.name).value=p.name
    if(q.profile&&!profiles.some(p=>p.name===q.profile)) item(profile,'option',q.profile+' (не найден)').value=q.profile
    profile.value=q.profile??''
    profile.onchange=()=>{
      if(profiles.some(p=>p.name===profile.value)||!profile.value) {
        if(!selectProfile(profile.value)) {profile.value=q.profile??'';return}
      }
      q.profile=profile.value;changed()
    }
    button(assignment,'Настройки',()=>{if(selectProfile(q.profile??'')) switchView('settings')})
    item(assignment,'small').className='queue-repo'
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
function parsedSettings(data) {
  return {...data,setup:commands(data.setup),preflight:commands(data.preflight),format:commands(data.format),checks:commands(data.checks)}
}
function selected() {
  const data = config()
  return {chain:data.chain,reportDirectory:data.reportDirectory,queues:queues.filter(q=>q.selected).map(q=>{
    const settings=settingsFor(q)
    if(!settings) throw Error('Назначенный профиль не найден: '+q.profile)
    const {queues:ignored,chain,reportDirectory,...values}=parsedSettings({...defaultSettings,...settings})
    q.draftId??=crypto.randomUUID()
    return {draftId:q.draftId,name:q.name,profile:q.profile||null,settings:values,tasks:q.tasks.map(t=>({id:t.id.trim(),prompt:t.prompt,needs:dependencies(t)}))}
  })}
}
let historyRuns=[], selectedHistoryId=null, timerRenderers=[]
function switchView(view) {
  currentView=view
  if(view==='editor'||view==='settings') timerRenderers=[]
  document.querySelector('main').scrollTop=0
  const editing=view==='editor'
  $('editor').hidden=!editing
  $('settings').hidden=view!=='settings'
  $('settings-tab').setAttribute('aria-pressed',String(view==='settings'))
  $('run-bar').hidden=!editing
  $('monitor').hidden=editing||view==='settings'
  $('layout').classList.toggle('monitor-layout',!editing)
  $('editor-tab').setAttribute('aria-pressed',String(editing))
  $('live-tab').setAttribute('aria-pressed',String(view==='live'))
  $('history').setAttribute('aria-pressed',String(view==='history'))
}
const labels={running:'В работе',completed:'Готово',pending:'Ожидает',needs_attention:'Нужно исправить',deferred:'Отложено'}
const phases={prepare:'Подготовка',setup:'Установка зависимостей',format:'Форматирование',plan:'Планирование',build:'Разработка',fix:'Исправление',verify:'Проверка',requested:'Проверка по запросу',review:'Ревью'}
const tools={read:'Чтение файла',write:'Запись файла',edit:'Редактирование файла',grep:'Поиск текста',glob:'Поиск файлов',list:'Просмотр папки',skill:'Чтение инструкции',bash:'Команда терминала',unknown:'Неизвестный инструмент'}
const phaseLabel=name=>phases[name?.split(':')[0]]||name||'—'
const toolLabel=name=>tools[name?.replace(/^tool:/,'')]||name||'Неизвестный инструмент'
const number=n=>Number.isFinite(n)?n.toLocaleString('ru-RU'):'—'
const taskList=run=>run.queues.flatMap(q=>q.tasks)
const taskTitle=t=>t.prompt?.trim().split('\n').find(x=>x.trim())?.replace(/^#+\s*/,'').slice(0,150)||t.id
const project=run=>[...new Set(run.queues.map(q=>((q.settings??run).repo||'').split(/[\\/]/).filter(Boolean).at(-1)||'Проект'))].join(' · ')
const runTitle=run=>run.queues.map(q=>q.name).join(' · ')
const dateLabel=stamp=>Number.isFinite(stamp)?new Date(stamp).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'}):'Дата неизвестна'
function duration(ms) {
  if(!Number.isFinite(ms)) return '—'
  const sec=Math.max(0,Math.floor(ms/1000))
  return [Math.floor(sec/3600),Math.floor(sec/60)%60,sec%60].map(n=>String(n).padStart(2,'0')).join(':')
}
function taskTimes(t) {
  return [t.started,...(t.timeline??[]).map(p=>p.started),...(t.calls??[]).map(c=>c.started),...(t.results??[]).map(r=>r.started)].filter(Number.isFinite)
}
function runStart(run) {
  const starts=taskList(run).flatMap(taskTimes)
  return starts.length?Math.min(...starts):undefined
}
function callEnd(c) {return c.finished??(Number.isFinite(c.ms)&&Number.isFinite(c.started)?c.started+c.ms:Math.max(c.lastOutputAt??0,c.lastEvent?.at??0,c.started??0))}
function taskWorkTime(t,live,now=Date.now()) {
  const intervals=[]
  let legacy=0
  const add=(start,end)=>{if(Number.isFinite(start)&&Number.isFinite(end)&&end>=start) intervals.push([start,end])}
  const active=live&&t.state==='running'&&!t.finished
  for(const p of t.timeline??[]) {
    const last=Math.max(p.started,...(t.calls??[]).map(c=>callEnd(c)??0),...(t.results??[]).map(r=>r.finished??0))
    add(p.started,p.finished??(active?now:Math.min(t.finished??last,last)))
  }
  for(const c of t.calls??[]) add(c.started,active&&!c.finished&&c.ms===undefined&&c===t.calls.at(-1)?now:callEnd(c))
  for(const r of t.results??[]) {
    if(Number.isFinite(r.started)) add(r.started,r.finished??r.started+r.ms)
    else if(Number.isFinite(r.ms)) legacy+=r.ms
  }
  intervals.sort((a,b)=>a[0]-b[0])
  let start,end,total=legacy
  for(const [a,b] of intervals) {
    if(end===undefined||a>end) {if(end!==undefined) total+=end-start;start=a;end=b}
    else end=Math.max(end,b)
  }
  if(end!==undefined) total+=end-start
  return total
}
function runStatus(run,live) {
  const tasks=taskList(run)
  if(live) return ['Выполняется','running']
  if(tasks.some(t=>t.state==='needs_attention')||run.queues.some(q=>q.pushError)) return ['Требует внимания','needs_attention']
  if(tasks.length&&tasks.every(t=>t.state==='completed')) return ['Завершён','completed']
  if(tasks.some(t=>t.state==='running'||t.state==='deferred')) return ['Приостановлен','deferred']
  return ['Ожидает','pending']
}
function stateLabel(t,live) {return !live&&t.state==='running'?'Приостановлена':labels[t.state]??t.state}
function status(parent,label,state) {const n=item(parent,'span',label);n.className='status-pill '+state;return n}
function clock(parent,fn) {
  const n=item(parent,'span');n.className='clock'
  timerRenderers.push(()=>{n.textContent=fn()})
  return n
}
function updateTimers() {for(const render of timerRenderers) render()}
setInterval(updateTimers,1000)
function progress(parent,tasks,live) {
  const done=tasks.filter(t=>t.state==='completed').length
  const line=item(parent,'div');line.className='progress-caption'
  item(line,'strong',done+' / '+tasks.length+' задач выполнено · '+(tasks.length?Math.round(done/tasks.length*100):0)+'%')
  const counts=Object.entries(labels).filter(([s])=>s!=='completed').map(([s,l])=>[s,tasks.filter(t=>t.state===s).length,l])
  item(line,'small',counts.filter(([,n])=>n).map(([s,n,l])=>(s==='running'&&!live?'Приостановлено':l)+': '+n).join(' · '))
  const bar=item(parent,'div');bar.className='progress-track';bar.setAttribute('role','img');bar.setAttribute('aria-label',line.textContent)
  for(const [s,n] of [['completed',done],...counts]) if(n) {const seg=item(bar,'div');seg.className='progress-segment '+(s==='running'&&!live?'deferred':s);seg.style.flexGrow=n}
}
function stat(parent,label,value) {
  const box=item(parent,'div');box.className='metric';item(box,'small',label)
  return typeof value==='function'?clock(box,value):item(box,'strong',value)
}
function commandLabel(run,kind,result) {
  if(result?.command) return result.command
  const [type,index]=String(kind??'').split(':')
  if(kind==='format:eslint') return 'ESLint — автоисправление'
  const cmd=(type==='setup'?run.setup:type==='format'?run.format:run.checks)?.[index===undefined?-1:Number(index)]
  return cmd?.length?cmd.slice(0,3).join(' ').slice(0,120):phaseLabel(kind)+(index!==undefined?' №'+(Number(index)+1):'')
}
function stageList(parent,run,t,live) {
  const kind=t.phase?.split(':')[0]||'prepare'
  const stages=[['prepare','Подготовка'],...(run.plan||t.plan||t.calls?.some(c=>c.role==='plan')?[['plan','Планирование']]:[]),['build',kind==='fix'?'Исправление':'Разработка'],...(run.format?.length||run.eslintFix||t.results?.some(r=>r.kind?.startsWith('format:'))?[['format','Форматирование']]:[]),['verify','Проверки'],['review','Ревью'],['commit','Коммит']]
  const stage=kind==='setup'?'prepare':kind==='fix'||kind==='requested'?'build':kind
  const current=stages.findIndex(([s])=>s===stage)
  const list=item(parent,'ol');list.className='stage-list'
  for(const [i,[,label]] of stages.entries()) {
    const row=item(list,'li')
    const done=t.state==='completed'||i<current
    const here=t.state!=='completed'&&i===current
    row.className=done?'stage-done':here?'stage-current':'stage-pending'
    item(row,'span',done?'✓':here?'●':'○').className='stage-icon'
    item(row,'span',label)
    if(here) item(row,'small',live?'Сейчас':stateLabel(t,false))
  }
}
function lastFailure(run,t) {
  const result=t.results?.findLast(r=>r.code!==0)
  if(t.lastIssue&&(!t.error||['No progress or repeated changes','Fix budget exhausted','Ambiguous review verdict'].includes(t.error))) return {title:t.error?errorText(t.error):phaseLabel(t.lastIssue.phase),detail:t.lastIssue.message}
  if(t.error&&t.state==='needs_attention') return {title:errorText(t.error),command:result?commandLabel(run,result.kind,result)+' · код '+result.code:'',detail:result?.diagnostic??''}
  return result?{title:commandLabel(run,result.kind,result)+' · код '+result.code,detail:result.diagnostic??'Подробности не сохранены предыдущей версией.'}:null
}
function taskErrorText(t) {
  const failed=t.results?.findLast(r=>r.code!==0)
  const errors=(t.calls?.at(-1)?.journal??[]).filter(e=>e.kind==='error'||e.failed).map(e=>e.error).filter(Boolean)
  return [t.errorDetail??t.error,t.lastIssue?.message,failed?.command,failed?.detail??failed?.diagnostic,...errors].filter(Boolean).join('\n\n')
}
function failurePanel(parent,run,t) {
  const failure=lastFailure(run,t)
  if(!failure||t.state==='completed') return
  const box=item(parent,'div');box.className='failure-panel'
  item(box,'small','Последняя ошибка')
  const title=item(box,'div');title.className='error-heading'
  item(title,'strong',failure.title)
  copyError(title,taskErrorText(t)||[failure.title,failure.command,failure.detail].filter(Boolean).join('\n'))
  if(failure.command) item(box,'span',failure.command)
  if(failure.detail) {const d=item(box,'details');d.dataset.key=run.id+':'+t.id+':failure';item(d,'summary','Диагностика');item(d,'pre',failure.detail)}
}
function sessionSummary(t) {
  const known=new Map()
  for(const c of t.calls??[]) if(c.session) {if(!known.has(c.session)) known.set(c.session,undefined);if(Number.isInteger(c.compactions?.count)) known.set(c.session,c.compactions.count)}
  const counts=[...known.values()].filter(Number.isInteger)
  return {sessions:known.size,compactions:counts.length?counts.reduce((a,b)=>a+b,0):null,partial:counts.length<known.size||(t.calls??[]).some(c=>c.session&&!c.compactions&&c===(t.calls??[]).findLast(x=>x.session===c.session))}
}
function tokenGrid(parent,c,contextLimit) {
  const sample=c.samples?.at(-1)
  if(sample) {
    const metrics=item(parent,'div');metrics.className='metric-grid'
    stat(metrics,'Вход последнего шага',number(sample.input))
    stat(metrics,'Из кэша',number(sample.cacheRead))
    stat(metrics,'Сгенерировано за шаг',number(sample.output))
    if(Number.isFinite(contextLimit)&&contextLimit>0&&Number.isFinite(sample.total)&&sample.total>0&&sample.total<=contextLimit) {
      item(parent,'small','Оценка занятого контекста: '+(sample.total/contextLimit*100).toFixed(1)+'% · '+number(sample.total)+' из '+number(contextLimit)+' токенов')
    } else item(parent,'small','Заполненность контекста неизвестна')
    const samples=c.samples.slice(-24),max=Math.max(1,...samples.map(s=>s.output??0))
    item(parent,'small','Генерация за последние '+samples.length+' шагов')
    const chart=item(parent,'div');chart.className='token-chart';chart.setAttribute('role','img');chart.setAttribute('aria-label','Выходные токены по шагам: '+samples.map(s=>s.step+': '+number(s.output)).join(', '))
    for(const s of samples) {const col=item(chart,'div');col.className='chart-column';col.title='Шаг '+s.step+' · '+number(s.output)+' токенов'+(Number.isFinite(s.ms)?' · '+duration(s.ms):'');item(col,'div').style.height=(100*(s.output??0)/max)+'%'}
  }
  const metrics=item(parent,'div');metrics.className='metric-grid'
  stat(metrics,'Вход за вызов',number(c.tokens?.input))
  stat(metrics,'Сгенерировано за вызов',number(c.tokens?.output))
  stat(metrics,'Чтение из кэша',number(c.tokens?.cacheRead))
  stat(metrics,'Запись в кэш',number(c.tokens?.cacheWrite))
  if(c.tokens?.reasoning) stat(metrics,'Токены рассуждения',number(c.tokens.reasoning))
  item(parent,'small','Накопленные значения за вызов, не размер контекста.')
}
function callMetrics(parent,c,active,ordinal,contextLimit) {
  const box=item(parent,'div');box.className='call-card'
  const head=item(box,'div');head.className='call-heading'
  item(head,'strong',phaseLabel(c.role)+' №'+ordinal)
  if(c.skills?.length) item(box,'small','Навыки QAgent · '+c.skills.join(', '))
  if(c.incremental) item(box,'small','Повторное ревью изменений')
  if(c.forkedFrom) {
    item(box,'small',(c.session?'История планировщика (Fork)':'Запрошен Fork планировщика')+' · '+c.forkedFrom.slice(0,12)).title=c.forkedFrom
    const first=c.samples?.[0]
    if(first) {
      const total=first.input+first.cacheRead+(first.cacheWrite??0)
      const share=total>0?' ('+(100*first.cacheRead/total).toFixed(1)+'%)':''
      item(box,'small','Первый шаг · вход '+number(first.input)+' · из кэша '+number(first.cacheRead)+share)
    }
  }
  if(c.firstEditMs!=null) item(box,'small','До первой операции редактирования · '+duration(c.firstEditMs)+' · поисков и чтений · '+(c.lookupsBeforeEdit??0))
  else if(c.lookupsBeforeEdit) item(box,'small','Поисков и чтений без редактирования · '+c.lookupsBeforeEdit)
  if(c.lastEditMs!=null) {
    item(box,'small','Поисков и чтений после последней правки · '+c.lookupsAfterEdit)
    clock(box,()=>'После последней правки · '+duration((active?Date.now():callEnd(c))-c.started-c.lastEditMs))
  }
  if(c.repeats) item(box,'small','Повторные запросы чтения и поиска · '+c.repeats)
  if(c.serena!==undefined) item(box,'small',c.serena?'Serena обнаружена':'Поиск по файлам')
  clock(head,()=>duration((active?Date.now():callEnd(c))-(c.started??NaN)))
  item(head,'small','Шагов: '+number(c.steps))
  if(c.model) item(head,'small',c.model)
  if(c.session) item(head,'small','Сессия '+c.session.slice(0,12)).title=c.session
  if(c.sessionDecision) {
    const d=c.sessionDecision
    const reason={review_fix:'исправление замечаний ревью',threshold:'достигнут порог контекста',below_threshold:'ниже порога',unknown:'контекст неизвестен',disabled:'адаптация отключена',no_session:'нет предыдущей сессии',model_changed:'модель изменена',instructions_changed:'изменены инструкции'}[d.reason]
    item(box,'small',(d.fresh?'Новая сессия':'Продолжение сессии')+' · '+(reason??'')+(Number.isFinite(d.percent)?' · '+d.percent.toFixed(1)+'% из '+d.threshold+'%':''))
  }
  if(c.compactions) item(box,'small','Подтверждённых сжатий в сессии: '+c.compactions.count)
  tokenGrid(box,c,contextLimit)
  const actions=item(box,'div');actions.className='tool-counts'
  for(const [name,count] of Object.entries(c.tools??{})) item(actions,'span',toolLabel(name)+' · '+number(count))
}
function taskJournal(parent,t,key,run) {
  const logs=[]
  for(const c of t.calls??[]) for(const e of c.journal??[]) logs.push({...e,role:c.role})
  for(const r of t.results??[]) logs.push({at:r.finished,role:r.kind,kind:'check',name:commandLabel(run,r.kind,r),code:r.code,error:r.diagnostic,detail:r.detail,failed:r.code!==0})
  for(const failure of t.failures??[]) logs.push({at:failure.at,role:failure.phase,kind:'error',error:failure.error})
  if(t.error&&t.state!=='deferred') logs.push({at:t.finished,kind:'error',role:t.phase,error:t.errorDetail??t.error})
  if(!logs.length) return
  const sorted=logs.sort((a,b)=>(b.at??0)-(a.at??0)), shown=sorted.slice(0,200)
  const details=item(parent,'details');details.dataset.key=key;details.className='journal'
  const dropped=(t.calls??[]).reduce((n,c)=>n+(c.journalDropped??0),0)
  item(details,'summary','Журнал действий и ошибок · '+(sorted.length+dropped)+' событий')
  const body=item(details,'div');body.className='journal-body'
  const render=()=>{
    if(!details.open||body.childNodes.length) return
    if(dropped+sorted.length-shown.length>0) item(body,'small','Последние '+shown.length+' событий')
    for(const e of shown) {
      const row=item(body,'div');row.className='journal-row'+(e.failed||e.kind==='error'?' journal-error':'')
      item(row,'small',(Number.isFinite(e.at)?new Date(e.at).toLocaleTimeString('ru-RU')+' · ':'')+phaseLabel(e.role))
      item(row,'span',[['recovery','review_mode','fork'].includes(e.kind)?e.name:e.kind==='tool'?toolLabel(e.name):e.kind==='check'?e.name+' · '+(e.failed?'Ошибка, код '+e.code:'Успешно'):'Ошибка',e.skill,e.name==='skill'?(e.failed?'Ошибка загрузки':e.loaded?'Загружен':''):null,e.file,
        ({root:'Корень рабочей копии',external:'Вне рабочей копии',unspecified:'Путь не указан',hidden:'Путь скрыт'})[e.scope],
        e.offset!=null?'со строки '+e.offset:null,e.limit!=null?'до '+e.limit+' строк':null,
        e.outputBytes!=null?number(e.outputBytes)+' Б':null].filter(Boolean).join(' · '))
      if(e.error) {copyError(row,[e.name,e.code===undefined?'':'Exit '+e.code,e.detail??e.error].filter(Boolean).join('\n'));item(row,'pre',errorText(e.error))}
    }
  }
  details.addEventListener('toggle',render)
}
function taskDetails(parent,run,t,key,live) {
  if(t.reviews?.length) {
    const d=item(parent,'details');d.dataset.key=key+':review'
    const verdicts={APPROVE:'Одобрено',CHANGES_REQUIRED:'Требуются исправления',INVALID:'Неоднозначный ответ'}
    item(d,'summary','Ревью · '+(t.reviews.at(-1).parts?'По частям':verdicts[t.reviews.at(-1).verdict]))
    for(const review of t.reviews) {
      item(d,'strong',(review.previousTree?'Проверка исправлений · ':review.final?'Итоговое ревью · ':review.parts?'Часть '+review.part+' / '+review.parts+' · ':'')+verdicts[review.verdict])
      if(review.notes) item(d,'p',review.notes)
    }
  }
  taskJournal(parent,t,key+':journal',run)
  if(t.plan) {const d=item(parent,'details');d.dataset.key=key+':plan';item(d,'summary','План реализации · '+number(t.plan.length)+' символов');item(d,'div',t.plan).className='plan-text';if(t.plan.length===3000) item(d,'small','В старых версиях план мог обрезаться до 3000 символов. Новый запуск сохранит полный план.')}
  if(t.calls?.length||t.results?.length||t.work) {
    const d=item(parent,'details');d.dataset.key=key+':technical';item(d,'summary','Токены, сессии и проверки · '+(t.calls?.length??0)+' вызовов / '+(t.results?.length??0)+' команд')
    const counts=sessionSummary(t)
    const grid=item(d,'div');grid.className='metric-grid'
    stat(grid,'Уникальные сессии',counts.sessions||'—')
    stat(grid,'Подтверждённые сжатия',counts.compactions===null?'Нет данных':counts.compactions+(counts.partial?' (частично)':''))
    stat(grid,'Всего сгенерировано',number(t.calls?.some(c=>Number.isFinite(c.tokens?.output))?t.calls.reduce((n,c)=>n+(c.tokens?.output??0),0):undefined))
    const ordinals={}
    for(const c of t.calls??[]) {
      const ordinal=ordinals[c.role]=(ordinals[c.role]??0)+1
      callMetrics(d,c,live&&t.state==='running'&&!t.finished&&!c.finished&&c.ms===undefined&&c===t.calls.at(-1),ordinal,c.contextLimit??run.contextLimit)
    }
    for(const r of t.results??[]) item(d,'p',commandLabel(run,r.kind,r)+' · '+duration(r.ms)+' · '+(r.code===0?'Успешно':'Ошибка, код '+r.code))
    if(t.work) item(d,'small','Рабочая папка: '+t.work)
    if(t.conflict) item(d,'small','Конфликт: '+t.conflict)
  }
}
function activeCard(parent,run,q,t,live) {
  const box=item(parent,'section');box.className='active-task'
  const heading=item(box,'div');heading.className='active-heading'
  const identification=item(heading,'div');item(identification,'small',(live?'Текущая задача':'Незавершённая задача')+' · '+t.id)
  item(identification,'h2',taskTitle(t))
  status(heading,stateLabel(t,live),!live&&t.state==='running'?'deferred':t.state)
  const latest=t.calls?.at(-1),phase=t.timeline?.at(-1)
  const metrics=item(box,'div');metrics.className='metric-grid active-metrics'
  stat(metrics,'Этап',phaseLabel(t.phase))
  stat(metrics,'Время этапа',()=>phase?duration((phase.finished??(live&&!t.finished?Date.now():t.finished??Math.max(phase.started,...(t.calls??[]).map(callEnd))))-phase.started):'—')
  stat(metrics,'В работе всего',()=>duration(taskWorkTime(t,live)))
  const counts=sessionSummary(t)
  stat(metrics,'Известных сессий',counts.sessions||'—')
  stat(metrics,'Сжатий контекста',counts.compactions===null?'Нет данных':counts.compactions+(counts.partial?' (частично)':''))
  stat(metrics,'Сгенерировано токенов',number(t.calls?.some(c=>Number.isFinite(c.tokens?.output))?t.calls.reduce((n,c)=>n+(c.tokens?.output??0),0):undefined))
  if(latest&&!latest.finished&&latest.ms===undefined&&live&&t.phase===latest.role) {
    const op=item(box,'div');op.className='current-operation'
    const ord=t.calls.filter(c=>c.role===latest.role).length
    item(op,'strong',phaseLabel(latest.role)+' №'+ord)
    if(latest.lastTool) item(op,'span','Последнее действие: '+toolLabel(latest.lastTool.name))
    if(latest.lastOutputAt) {item(op,'small','Время без вывода:');clock(op,()=>duration(Date.now()-latest.lastOutputAt))}
    else item(op,'small','Ожидаем первого вывода модели')
  } else if(live) item(box,'p','Текущая операция: '+phaseLabel(t.phase))
  stageList(box,run,t,live)
  if(t.timeline?.length) {
    const timing=item(box,'details');timing.dataset.key=run.id+':'+q.branch+':'+t.id+':time'
    item(timing,'summary','Время по этапам (все попытки)')
    const chart=item(timing,'div');chart.className='timeline-track'
    const legend=item(timing,'div');legend.className='chart-legend'
    const groups=Map.groupBy(t.timeline,p=>p.name.split(':')[0])
    for(const [name,phases] of groups) {
      const ms=()=>phases.reduce((n,p)=>n+Math.max(0,(p.finished??(live&&!t.finished?Date.now():t.finished??Math.max(p.started,...(t.calls??[]).map(callEnd))))-p.started),0)
      const seg=item(chart,'div');seg.className='phase-segment phase-'+name
      timerRenderers.push(()=>{seg.style.flexGrow=ms();seg.title=phaseLabel(name)+' · '+duration(ms())})
      const entry=item(legend,'span');entry.className='legend-entry'
      item(entry,'i').className='phase-'+name;item(entry,'span',phaseLabel(name));clock(entry,()=>duration(ms()))
    }
  }
  failurePanel(box,run,t)
  taskDetails(box,run,t,run.id+':'+q.branch+':'+t.id,live)
}
function retryControls(parent,run,q,t,i,live) {
  if(live||busy||!['needs_attention','deferred'].includes(t.state)) return
  const actions=item(parent,'div');actions.className='run-actions'
  button(actions,'Повторить задачу',()=>launch('resume',{id:run.id,retry:{queue:i,id:t.id}}))

}
function report(run,live) {
  const box=item($('monitor'),'div');box.className='report-card'
  const top=item(box,'div');top.className='run-header'
  const title=item(top,'div');item(title,'h1',runTitle(run)||'Запуск')
  item(title,'small',project(run)+' · '+dateLabel(runStart(run))+' · '+run.id.slice(0,8))
  const [s,kind]=runStatus(run,live);status(top,s,kind)
  const actions=item(top,'div');actions.className='run-actions'
  if(live) {button(actions,'Пауза',()=>call('pause',{id:run.id})).className='primary';button(actions,'Отложить текущую',()=>call('skip',{id:run.id}))}
  const all=taskList(run)
  progress(box,all,live)
  const overview=item(box,'div');overview.className='run-meta'
  item(overview,'small','Модели: '+[...new Set(run.queues.map(q=>(q.settings??run).model))].join(' · '))
  item(overview,'small','Время работы: ')
  clock(overview,()=>duration(all.reduce((sum,t)=>sum+taskWorkTime(t,live),0)))
  const current=all.find(t=>t.state==='running')??all.find(t=>t.state==='needs_attention')
  if(current) {
    const q=run.queues.find(q=>q.tasks.includes(current))
    activeCard(box,{...run,...q.settings},q,current,live)
    retryControls(box,run,q,current,run.queues.indexOf(q),live)
  }
  const listing=item(box,'section');listing.className='task-list';item(listing,'h2','Задачи очереди')
  run.queues.forEach((q,i)=>{
    const group=item(listing,'details');group.className='run-queue';group.dataset.key=run.id+':queue:'+i;group.open=run.queues.length===1||q.tasks.includes(current)
    const sum=item(group,'summary',q.name+' · '+q.tasks.filter(t=>t.state==='completed').length+' / '+q.tasks.length)
    item(sum,'small',q.pushError?' · Отправка ожидает повтора':'')
    const settings={...run,...q.settings}
    const meta=item(group,'div');meta.className='queue-profile'
    item(meta,'small',(q.profile??'Настройки по умолчанию')+' · '+settings.repo+' · '+settings.model)
    if(!live&&q.tasks.every(t=>t.state==='completed')) button(meta,'Вернуть в очереди',()=>{
      queues.push(restoreQueue(q))
      draw()
      changed()
      switchView('editor')
      $('queues').lastElementChild.scrollIntoView()
    })
    button(meta,'Настройки запуска',()=>editRunSettings(run,i))
    if(q.tasks.some(t=>t.state==='completed')) button(meta,'Копировать описание PR',async()=>{
      await call('copy-pr-description',{id:run.id,queue:i});copyFeedback('Описание PR скопировано')
    })
    if(q.tip&&q.tip!==q.initial) {
      const pushed=q.pushed===q.tip
      const push=button(meta,pushed?'Отправлено':'Отправить ветку (push)',async()=>{
        if(busy||!confirm('Отправить проверенные коммиты в origin/'+q.branch+'?')) return
        push.disabled=true
        try {
          const updated=await call('push-queue',{id:run.id,queue:i})
          const index=historyRuns.findIndex(r=>r.id===run.id)
          if(index>=0) historyRuns[index]=updated
          if(latestRun?.id===run.id) latestRun=updated
          renderRuns()
          if(updated.queues[i].pushError) showError(updated.queues[i].pushError)
          else copyFeedback('Ветка отправлена')
        } finally {push.disabled=false}
      })
      push.disabled=busy||pushed
    }
    if(q.pushError) {item(meta,'small',q.pushError);copyError(meta,q.pushError)}
    if(q.preflightError) {item(meta,'small',q.preflightError.split('\n')[0]);copyError(meta,q.preflightError)}
    for(const t of q.tasks) {
      const row=item(group,'section');row.className='run-task'
      const head=item(row,'div');head.className='task-status'
      const ident=item(head,'div');item(ident,'strong',taskTitle(t));item(ident,'small',t.id)
      status(head,stateLabel(t,live),!live&&t.state==='running'?'deferred':t.state)
      if(t.state==='completed') clock(head,()=>duration(taskWorkTime(t,false)))
      const waiting=t.needs?.filter(id=>!q.tasks.some(x=>x.id===id&&x.state==='completed'))??[]
      if(waiting.length) item(row,'small','Ждёт: '+waiting.join(', '))
      if(t.error||t.commit) {const line=item(row,'div');item(line,'small',[t.error&&errorText(t.error),t.commit&&'Коммит '+t.commit.slice(0,8)].filter(Boolean).join(' · '));if(t.error)copyError(line,taskErrorText(t))}
      if(t!==current) {taskDetails(row,settings,t,run.id+':'+q.branch+':'+t.id,live);retryControls(row,run,q,t,i,live)}
    }
  })
  if(run.reportPath) item(box,'p','Итоговый отчёт: '+run.reportPath)
  const reportActions=item(box,'div');reportActions.className='run-actions'
  button(reportActions,'Копировать отчёт',async()=>{await call('copy-report',{id:run.id});copyFeedback('Отчёт скопирован')})
  button(reportActions,'Открыть папку отчётов',()=>call('open-reports',{id:run.id}))
  if(run.reportError) item(box,'p','Не удалось записать итоговый отчёт: '+run.reportError).className='error-text'
  const info=item(box,'details');info.dataset.key=run.id+':run-info';item(info,'summary','Информация о запуске');item(info,'p','ID: '+run.id+'\nВетки: '+run.queues.map(q=>(q.settings??run).repo+' → '+q.branch).join(', '))
  if(!live&&!busy&&run.queues.some(q=>q.tasks.some(t=>t.state==='running'||(t.state==='pending'&&(t.needs??[]).every(id=>q.tasks.some(x=>x.id===id&&x.state==='completed')))))) {
    const footer=item(box,'div');footer.className='run-actions'
    button(footer,'Продолжить запуск',()=>launch('resume',{id:run.id})).className=footer.children.length===1?'primary':''
  }
}
function renderHistory() {
  const parent=$('monitor')
  const selected=historyRuns.find(r=>r.id===selectedHistoryId)
  if(selected) {
    button(parent,'← К списку запусков',()=>{selectedHistoryId=null;renderRuns()})
    report(selected,busy&&latestRun?.id===selected.id)
    return
  }
  item(parent,'h1','История запусков')
  if(!historyRuns.length) {item(parent,'p','Запусков пока нет');return}
  const list=item(parent,'div');list.className='history-list'
  const table=item(list,'table'),head=item(table,'thead'),hr=item(head,'tr')
  for(const label of ['Очередь и проект','Дата запуска','Состояние','Прогресс','Время работы','Действия']) item(hr,'th',label)
  const tbody=item(table,'tbody')
  const sorted=[...historyRuns].sort((a,b)=>(runStart(b)??0)-(runStart(a)??0))
  for(const run of sorted) {
    const row=item(tbody,'tr');if(selectedHistoryId===run.id) row.className='selected-history'
    const name=item(row,'td');item(name,'strong',runTitle(run));item(name,'small',project(run)+' · '+run.id.slice(0,8))
    item(row,'td',dateLabel(runStart(run)))
    const live=busy&&latestRun?.id===run.id
    const [label,state]=runStatus(run,live);status(item(row,'td'),label,state)
    const tasks=taskList(run);item(row,'td',tasks.filter(t=>t.state==='completed').length+' / '+tasks.length)
    item(row,'td',duration(tasks.reduce((n,t)=>n+taskWorkTime(t,live),0)))
    const actions=item(row,'td');actions.className='history-actions'
    button(actions,'Открыть',()=>{selectedHistoryId=run.id;renderRuns();$('monitor').scrollIntoView({block:'start'})})
    const del=button(actions,'Удалить',async()=>{
      if(!confirm('Удалить запись о запуске «'+runTitle(run)+'» ('+run.id.slice(0,8)+')? Рабочие папки и ветки сохранятся, продолжить этот запуск будет нельзя.')) return
      await call('delete-history',run.id)
      if(selectedHistoryId===run.id) selectedHistoryId=null
      historyRuns=await call('history');renderRuns()
    })
    del.disabled=busy
  }
}
function renderRuns() {
  const open=new Map([...$('monitor').querySelectorAll('details')].map(x=>[x.dataset.key,x.open]))
  timerRenderers=[]
  $('monitor').replaceChildren()
  if(currentView==='history') renderHistory()
  else if(latestRun&&busy) report(latestRun,true)
  else {
    item($('monitor'),'h1','Текущий запуск')
    item($('monitor'),'p',busy?'Подготовка запуска…':'Нет активного запуска.')
    if(!busy) button($('monitor'),'Открыть историю',historyView)
  }
  for(const d of $('monitor').querySelectorAll('details')) if(open.has(d.dataset.key)) d.open=open.get(d.dataset.key)
  updateTimers()
}
const liveFields=['model','contextLimit','fixContextThreshold','maxFixAttempts','idleTimeout','commandTimeout','agentTimeout','polystrataPort','setup','preflight','format','checks','eslintFix','plan','push']
const commandFields=['setup','preflight','format','checks']
function editRunSettings(run,index) {
  const q=run.queues[index], settings=q.settings??run
  const dialog=$('run-settings-dialog'), body=$('run-settings-fields')
  $('run-settings-title').textContent='Настройки запуска: '+q.name
  $('run-settings-error').textContent=''
  body.replaceChildren()
  item(body,'p',settings.repo+' · '+settings.base)
  item(body,'p','Изменения применятся к следующим вызовам, проверкам и попыткам исправления. Уже выполняющиеся операции не прерываются. Подготовка — только для ещё не подготовленных рабочих копий; preflight — при следующем запуске очереди.').className='hint'
  const controls={}
  const prompts=item(body,'details')
  item(prompts,'summary','Инструкции для модели')
  item(prompts,'p','Только для этой очереди. Сохранённый план останется в силе.').className='hint'
  const profile=profiles.find(p=>p.name===q.profile)
  if(profile) button(prompts,'Загрузить инструкции из «'+profile.name+'»',()=>{
    if(promptFields.some(key=>controls[key].read()!==controls[key].initial)&&!confirm('Заменить текущие инструкции настройками профиля?')) return
    for(const key of promptFields) controls[key].input.value=profile.settings[key]??''
  })
  for(const key of [...promptFields,...liveFields]) {
    const source=$(key), label=item(promptFields.includes(key)?prompts:body,'label',[...source.closest('label').childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim())
    const input=source.cloneNode(false);input.removeAttribute('id');input.name=key;label.append(input)
    const value=key==='contextLimit'&&Object.hasOwn(settings,'explicitContext')?settings.explicitContext:settings[key]
    if(input.type==='checkbox')input.checked=!!value
    else input.value=commandFields.includes(key)?(value??[]).map(cmd=>JSON.stringify(cmd)).join('\n'):value??(key==='contextLimit'?'':defaultSettings[key]??'')
    const read=()=>input.type==='checkbox'?input.checked:input.value
    controls[key]={input,read,initial:read()}
  }
  $('run-settings-save').onclick=async()=>{
    const save=$('run-settings-save');save.disabled=true
    try {
      const patch={}
      for(const [key,{read,initial}] of Object.entries(controls)) {
        const value=read()
        if(value!==initial) patch[key]=commandFields.includes(key)?commands(value):value
      }
      const updated=await call('update-run-settings',{id:run.id,queue:index,settings:patch})
      if(latestRun?.id===run.id) latestRun=updated
      const i=historyRuns.findIndex(r=>r.id===run.id);if(i>=0) historyRuns[i]=updated
      dialog.close();renderRuns()
    } catch(error) {$('run-settings-error').textContent=errorText(error)}
    finally {save.disabled=false}
  }
  dialog.showModal()
}
$('run-settings-cancel').onclick=()=>$('run-settings-dialog').close()
async function historyView() {
  switchView('history')
  historyRuns=await call('history')
  if(busy&&latestRun){const i=historyRuns.findIndex(r=>r.id===latestRun.id);if(i>=0) historyRuns[i]=latestRun;else historyRuns.push(latestRun)}
  if(currentView==='history') renderRuns()
}
function liveView(){
  switchView('live')
  renderRuns()
}
window.queue.waiting(groups=>{
  const list=$('waiting')
  list.replaceChildren()
  list.hidden=!groups.length
  if(!groups.length) return
  item(list,'strong','Следующие запуски')
  groups.forEach(({id,names},index)=>{
    const row=item(list,'div')
    row.className='run-actions'
    item(row,'span',(index+1)+'. '+names.join(', '))
    button(row,'Убрать',()=>call('cancel-waiting',id))
  })
  item(list,'p','Пауза, ошибка запуска или незавершённые задачи отменят оставшиеся запуски.').className='hint'
})
async function launch(action,data) {
  if(busy) return
  clearError()
  busy=true
  $('start').disabled=true
  if(action==='start') {
    try {
      await call('validate',data)
      if(!await saveDraft()) throw Error('Не удалось сохранить черновик. Проверьте сообщение в настройках.')
    } catch(error) {
      showError(error);busy=false;$('start').disabled=false;return
    }
  }
  latestRun=null
  $('state').textContent='Выполняется'
  liveView()
  try {
    const cancelled=await call(action,data)
    $('state').textContent=cancelled?'Автозапуск отменён для групп: '+cancelled:'Запуск остановлен'
  } catch(error) {
    $('state').textContent='Ошибка запуска'
    showError(error)
  } finally {
    busy=false;$('start').disabled=false
    $('start').textContent='Запустить выбранные'
    if(currentView==='live'||currentView==='history'){
      selectedHistoryId=latestRun?.id??data.id??null
      await historyView()
    }
  }
}
listen(run=>{
  latestRun=run
  removeCompleted(run.queues.filter(q=>q.draftId&&q.tasks.every(t=>t.state==='completed')))
  if(busy) {
    $('start').textContent='Запустить следом'
    $('start').disabled=false
  }
  if(currentView==='live') renderRuns()
  else if(currentView==='history') {
    const i=historyRuns.findIndex(r=>r.id===run.id)
    if(i>=0) historyRuns[i]=run
    else historyRuns.push(run)
    renderRuns()
  }
})
window.onunhandledrejection = e => { showError(e.reason) }
$('collapse-all').onclick = () => {for(const q of queues) q.collapsed=true;draw();void saveDraft()}
$('expand-all').onclick = () => {for(const q of queues) q.collapsed=false;draw();void saveDraft()}
$('add').onclick = () => { queues.push({name:'',selected:true,tasks:[emptyTask()]});draw();changed() }
$('pick').onclick = async () => {
  const path = await call('pick')
  if (path) { $('repo').value = path; changed() }
}
$('pick-reports').onclick = async () => {
  const path=await call('pick')
  if(path) {$('reportDirectory').value=path;changed()}
}
$('reportDirectory').addEventListener('input',changed)
$('pick-work').onclick = async () => {
  const path = await call('pick')
  if (path) { $('workDirectory').value = path; changed() }
}
function drawProfiles() {
  const select=$('profile-select')
  select.replaceChildren()
  item(select,'option','Настройки по умолчанию').value=''
  for(const p of profiles) item(select,'option',p.name).value=p.name
  select.value=editingProfile
  $('profile-delete').disabled=!editingProfile
}
function selectProfile(name,{discard=false}={}) {
  const profile=profiles.find(p=>p.name===name)
  if((name&&!profile)||savingProfile) return false
  if(name===editingProfile&&!discard) return true
  if(!discard&&profileDirty()&&!confirm('Отменить несохранённые изменения профиля «'+editingProfile+'»?')) return false
  if(!editingProfile) draftDefaults=formSettings()
  editingProfile=name
  applySettings(profile?.settings??draftDefaults)
  $('profile-name').value=name
  drawProfiles()
  refreshValidation()
  return true
}
$('profile-select').onchange=()=>{
  if(!selectProfile($('profile-select').value)) $('profile-select').value=editingProfile
}
$('profile-save').onclick=async()=>{
  if(savingProfile) return
  const name=$('profile-name').value.trim()
  const exists=profiles.some(p=>p.name===name)
  if(exists&&name!==editingProfile&&!confirm('Обновить профиль «'+name+'»?')) return
  savingProfile=true
  $('profile-save').disabled=true
  try {
    profiles=await call('save-profile',{name,settings:formSettings(),replace:exists})
  } catch(error) {
    showError(error);return
  } finally {savingProfile=false;$('profile-save').disabled=false}
  selectProfile(name,{discard:true})
  draw();changed()
}
$('profile-delete').onclick=async()=>{
  if(savingProfile) return
  try {
    const name=editingProfile
    if(queues.some(q=>q.profile===name)) throw Error('Сначала снимите назначение профиля с очередей.')
    if(!name||!confirm('Удалить профиль «'+name+'»?')) return
    savingProfile=true
    try {profiles=await call('delete-profile',name)}
    finally {savingProfile=false}
    selectProfile('',{discard:true})
    draw();changed()
  } catch(error) {showError(error)}
}
$('import-config').onclick = async () => {
  try {
    const settings = await call('import-config')
    if (!settings) return
    for (const key of [...fields,'chain']) {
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
$('history').onclick = () => {selectedHistoryId=null;return historyView()}
$('live-tab').onclick = liveView
$('settings-tab').onclick = () => switchView('settings')
$('editor-tab').onclick = () => switchView('editor')
$('start').onclick = async () => {
  try {
    const config=selected()
    if(!busy) return await launch('start',config)
    clearError()
    const after=latestRun.id
    const names=config.queues.map(q=>q.name).join(', ')
    if(!names) throw Error('Выберите очереди')
    if(!confirm('Добавить в конец списка: '+names+'?\nГруппа начнёт работу после успешного завершения предыдущих групп, со своих исходных веток. Проверьте, что текущие очереди не отмечены повторно.')) return
    if(!await saveDraft()) throw Error('Не удалось сохранить черновик')
    await call('enqueue',{after,config})
    liveView()
  } catch(error) { showError(error) }
}
for (const key of [...fields,'chain']) $(key).addEventListener('input',changed)
Promise.all([call('load'),import('./draft-queues.js')]).then(async ([data,helpers])=>{
  ;({completedMatch, dependencies, restoreQueue}=helpers)
  if (data) {
    queues = Array.isArray(data.queues) ? data.queues : []
    $('old-completed').hidden=!queues.some(q=>!q.draftId&&q.name)
    for (const key of [...fields,'chain']) {
      if (data[key]!==undefined) $(key)[$(key).type==='checkbox'?'checked':'value'] = data[key]
    }
  } else queues = [{name:'',selected:true,tasks:[emptyTask()]}]
  $('reportDirectory').value=data?.reportDirectory??''
  $('reportDirectory').placeholder=await call('default-report-directory')
  if (!$('workDirectory').value.trim()) $('workDirectory').value = await call('default-work-directory')
  loaded = true
  $('start').disabled = false
  $('save-status').textContent = data ? 'Настройки восстановлены' : 'Автосохранение включено'
  draw()
  try { profiles=await call('profiles');drawProfiles();draw() } catch(error) {showError(error)}
}).catch(error=>{ $('save-status').textContent = 'Не удалось прочитать черновик'; showError(error) })
