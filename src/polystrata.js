// Opt in per queue. Never run shell commands or kill processes on provider errors.
export function localPort(value) {
  if(value==null||value==='') return undefined
  if(!/^\d{1,5}$/.test(String(value))||Number(value)<1||Number(value)>65535) throw Error('Некорректный порт PolyStrata')
  return Number(value)
}

export async function reloadModel(run,signal,notify,request=fetch) {
  const port=localPort(run.polystrataPort)
  if(!port) throw Error('CUDA: недостаточно видеопамяти. Укажите порт локального сервера PolyStrata в настройках запуска для автоматического восстановления.')
  const base='http://127.0.0.1:'+port
  const headers={'Content-Type':'application/json'}
  const deadline=AbortSignal.any([signal,AbortSignal.timeout(run.idleTimeout??900000)])
  async function send(path,model) {
    deadline.throwIfAborted()
    let response
    try {
      response=await request(base+path,{signal:deadline,redirect:'error',headers,
        ...(model?{method:'POST',body:JSON.stringify({model})}:{})})
    } catch {
      signal.throwIfAborted()
      throw Error('CUDA OOM: сервер PolyStrata не ответил. Проверьте порт и запустите сервер перед повтором.')
    }
    if(!response.ok) throw Error('CUDA OOM: PolyStrata '+path+' HTTP '+response.status+'. Проверьте доступ и занятость сервера.')
    return response.json()
  }
  notify('CUDA OOM · Проверка локального сервера PolyStrata')
  const health=await send('/health')
  if(health.service!=='strata'||typeof health.model!=='string'||!health.model||typeof health.loaded!=='boolean') throw Error('CUDA OOM: не удалось подтвердить сервер PolyStrata')
  if(health.api_key) {
    if(!process.env.POLYSTRATA_API_KEY) throw Error('CUDA OOM: для PolyStrata требуется POLYSTRATA_API_KEY')
    headers.Authorization='Bearer '+process.env.POLYSTRATA_API_KEY
  }
  if(health.loaded) {
    notify('PolyStrata · Выгрузка модели')
    const result=await send('/v1/unload',health.model)
    if(!['unloaded','not loaded'].includes(result.status)) throw Error('CUDA OOM: PolyStrata не подтвердила выгрузку модели')
  }
  notify('PolyStrata · Загрузка модели')
  const result=await send('/v1/load',health.model)
  const ready=await send('/health')
  if(result.status!=='loaded'||ready.service!=='strata'||!ready.loaded||ready.model!==health.model) throw Error('CUDA OOM: модель PolyStrata не готова')
  notify('PolyStrata · Модель готова, повтор этапа')
}
