import { protectedPath, isTemplate, validateTemplate } from './sensitive.js'
import { commitSubject } from './git-names.js'
import { constants } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { diagnostic } from './journal.js'
import { environment, execute } from './process.js'

export function git(cwd, ...args) {
  const output=execFileSync('git', args, {
    cwd, env: {...environment(), GIT_TERMINAL_PROMPT:'0'}, encoding:'utf8',
    stdio:['ignore','pipe','pipe'], maxBuffer: constants.MAX_STRING_LENGTH,
  })
  return args[0]==='diff' ? output : output.trimEnd()
}

export function initialize(run, queue, base, save) {
  const {repo} = run
  const ref = 'refs/heads/' + queue.branch
  if (!queue.initial) {
    git(repo, 'check-ref-format', 'refs/heads/' + base)
    queue.initial = git(repo, 'rev-parse', '--verify', 'refs/heads/' + base + '^{commit}')
    save()
  }
  if (!queue.tip) {
    if (!git(repo, 'branch', '--list', queue.branch)) {
      git(repo, 'branch', queue.branch, queue.initial)
    }
    queue.tip = queue.initial
    save()
  }
  const actual = git(repo, 'rev-parse', ref)
  if (actual !== queue.tip && !queue.tasks.some(t => t.intent?.commit === actual)) {
    throw Error('Queue branch changed externally')
  }
  if (git(repo, 'worktree', 'list', '--porcelain').split('\n').includes('branch ' + ref)) {
    throw Error('Queue branch is checked out elsewhere')
  }
}

export function workspace(root, run, queue, task, save) {
  if (task.work && !existsSync(join(task.work, '.git'))) throw Error('Missing saved worktree')
  if (task.work && git(task.work, 'rev-parse', 'HEAD') !== task.base) throw Error('Unexpected worktree HEAD')
  if (task.work && task.base === queue.tip) return
  const directory = run.workDirectory || join(root,'work')
  mkdirSync(directory,{recursive:true})
  const work = join(directory,randomUUID())
  git(run.repo, 'worktree', 'add', '--detach', work, queue.tip)
  if (task.work) {
    const tree = snapshot(task.work, task.base,{checkWhitespace:false})
    const patch = execFileSync('git', ['diff','--no-ext-diff','--no-textconv','--binary', task.base, tree], {
      cwd:task.work, env:environment(), maxBuffer:constants.MAX_STRING_LENGTH,
    })
    if (patch.length) {
      try {
        execFileSync('git', ['apply','--index','--3way'], {cwd:work, input:patch, env:environment(), stdio:'pipe'})
      } catch {
        task.conflict = work
        save()
        throw Error('Conflicting changes. Original preserved at ' + task.work + '. Inspect ' + work)
      }
    }
    task.previous ??= []
    task.previous.push(task.work)
  }
  Object.assign(task, {work, base:queue.tip, session:null, setup:false, setupCommands:[], plan:task.plan??null})
  save()
}

export function snapshot(work, base, {checkWhitespace=true} = {}) {
  if (git(work, 'rev-parse', 'HEAD') !== base) throw Error('Unexpected HEAD')
  // Keep the language server's local project cache out of task commits.
  if (existsSync(join(work,'.serena'))) {
    git(work,'add','-u')
    git(work,'add','-A','--','.',':(exclude).serena')
  } else git(work, 'add', '-A')
  const changes=git(work,'diff','--cached','--raw','--no-abbrev','--no-renames','-z',base).split('\0')
  for(let i=0;i<changes.length-1;i+=2) {
    const file=changes[i+1]
    if(protectedPath(file)) throw Error('Sensitive filename in changes: '+file)
    if(!isTemplate(file)) continue
    // Both sides can reach review and correction prompts, including deleted lines.
    const [oldMode,newMode,oldId,newId]=changes[i].slice(1).split(' ')
    for(const [mode,id,source] of [[oldMode,oldId,'base'],[newMode,newId,'index']]) {
      if(mode==='000000') continue
      if(!/^100(644|755)$/.test(mode)) throw Error('Blocked non-regular template: '+file)
      validateTemplate(file,git(work,'cat-file','blob',id),source)
    }
  }
  if(checkWhitespace) git(work, 'diff', '--cached', '--check', base)
  return git(work, 'write-tree')
}

export function publish(run, queue, task, tree, save) {
  if (!task.intent) {
    if (queue.tip !== task.base || snapshot(task.work, task.base) !== tree) throw Error('Files changed after review')
    const commit = git(task.work, 'commit-tree', tree, '-p', task.base, '-m', commitSubject(task))
    task.intent = {commit, tree}
    save()
  }
  const {commit} = task.intent
  const ref = 'refs/heads/' + queue.branch
  if (git(run.repo, 'rev-parse', ref) !== commit) {
    git(run.repo, 'update-ref', ref, commit, task.base)
  }
  queue.tip = task.commit = commit
  delete task.intent
  task.state = 'completed'
  save()
}

export async function sync(run, queue, save, {manual=false}={}) {
  if ((!manual&&!run.push) || queue.tip === queue.initial || queue.pushed === queue.tip) return
  const target = 'refs/heads/' + queue.branch
  try {
    const result = await execute(run.repo, ['git','push','origin',queue.tip + ':' + target], {
      env:{GIT_TERMINAL_PROMPT:'0'}, idle:run.idleTimeout, timeout:run.commandTimeout,
    })
    if (result.code !== 0) throw Error(result.output||'Git push failed')
    queue.pushed = queue.tip
    delete queue.pushError
  } catch(error) {
    queue.pushError = diagnostic('Push failed: '+error.message,Infinity)
  }
  save()
}
