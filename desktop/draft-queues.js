export function dependencies(task) {
  return task.after.split(',').map(x=>x.trim()).filter(Boolean)
}

export function completedMatch(draft, queue, settings) {
  if (draft.draftId !== queue.draftId || draft.name !== queue.name ||
      (draft.profile || '') !== (queue.profile || '') || !settings) return false
  if (queue.settings && (settings.repo !== queue.settings.repo || settings.base !== queue.settings.base)) return false
  return queue.tasks.length > 0 && draft.tasks.length === queue.tasks.length &&
    queue.tasks.every((task, i) => {
      const original = draft.tasks[i]
      return task.state === 'completed' && original.id.trim() === task.id &&
        original.prompt === task.prompt &&
        JSON.stringify([...new Set(dependencies(original))]) === JSON.stringify(task.needs ?? [])
    })
}

export function restoreQueue(queue) {
  return {
    draftId:crypto.randomUUID(), name:queue.name, profile:queue.profile || '',
    selected:false, tasks:queue.tasks.map(({id,prompt,needs})=>({id,prompt,after:(needs ?? []).join(', ')})),
  }
}
