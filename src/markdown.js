import { basename, extname } from 'node:path'
import { readFile } from 'node:fs/promises'

// The previous queue used one task per Markdown file with an optional depends: line.
export function parseMarkdownTask(filename, raw) {
  const name = basename(filename)
  if (extname(name).toLowerCase() !== '.md') throw Error('Expected a Markdown file: ' + name)
  const id = name.slice(0,-3)
  const text = raw.replace(/^\uFEFF/, '')
  const [first, ...rest] = text.split(/\r?\n/)
  const header = /^depends:/i.test(first)
  const prompt = (header ? rest.join('\n') : text).trim()
  if (!id.trim() || id.includes(',') || !prompt) throw Error('Invalid or empty task: ' + name)
  return {id, prompt, after:header ? first.slice(8).split(',').map(x=>x.trim()).filter(Boolean).join(', ') : ''}
}

export async function readMarkdownTasks(paths) {
  const tasks = await Promise.all([...paths].sort((a,b)=>basename(a).localeCompare(basename(b),'en',{numeric:true}))
    .map(async path=>parseMarkdownTask(path,await readFile(path,'utf8'))))
  if (new Set(tasks.map(t=>t.id)).size !== tasks.length) throw Error('Duplicate Markdown task names')
  return tasks
}
