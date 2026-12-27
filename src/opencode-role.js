import { fileURLToPath } from 'node:url'
import { fileRules } from './sensitive.js'
import { research } from './research.js'

// OpenCode 2.6.6 removes denied tools and rewrites the system prompt. Keep
// their schemas visible with ask, but deny execution by policy for every path.
export function roleConfig(work, role, v2, version) {
  const sharedPlan = role==='plan' && v2 && version==='2.6.6'
  const write = role==='build' || role==='fix'
  const files={...fileRules(),'.git':'deny','.git/**':'deny','*/.git':'deny','*/.git/**':'deny'}
  const permission = {
    '*':'deny', read:files,
    glob:'allow', grep:'allow', list:'allow', skill:write ? {'*':'allow','code-review-and-quality':'deny'} : 'allow',
    edit:write ? files : sharedPlan ? 'ask' : 'deny',
    external_directory:'deny', bash:'deny',
  }
  const mcp=research(work,permission)
  if(write) {
    mcp.qfiles={type:'local',command:['node',fileURLToPath(new URL('./files-server.js',import.meta.url)),work]}
    permission.qfiles_delete=permission.qfiles_move='allow'
  }
  // V2 worktree removal shares the edit permission, but checks an absolute
  // directory instead of the project-relative resource used by file edits.
  const blocked = ['edit:/*','edit:?:*','edit:\\*','edit:.']
  if(sharedPlan) blocked.push('edit:**')
  const policies = v2 ? blocked.map(resource=>({action:'tool.use',resource,effect:'deny'}))
    : undefined
  return {agent:write || sharedPlan ? 'build' : 'plan',permission,mcp,policies,sharedPlan,write}
}
