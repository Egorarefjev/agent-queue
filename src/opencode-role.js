import { research } from './research.js'

// OpenCode 2.6.6 removes denied tools and rewrites the system prompt. Keep
// their schemas visible with ask, but deny execution by policy for every path.
export function roleConfig(work, role, v2, version) {
  const sharedPlan = role==='plan' && v2 && version==='2.6.6'
  const write = role==='build' || role==='fix'
  const permission = {
    '*':'deny', read:{'*':'allow','*.env':'deny','*.env.*':'deny','*.key':'deny','*.pem':'deny'},
    glob:'allow', grep:'allow', list:'allow', skill:role==='review' ? 'allow' : {'*':'allow','code-review-and-quality':'deny'},
    edit:write ? {'*':'allow','*.env':'deny','*.env.*':'deny','.git':'deny','.git/**':'deny'} : sharedPlan ? 'ask' : 'deny',
    external_directory:'deny', bash:'deny',
  }
  const mcp=research(work,permission)
  // V2 worktree removal shares the edit permission, but checks an absolute
  // directory instead of the project-relative resource used by file edits.
  const blocked = ['edit:/*','edit:?:*','edit:\\*','edit:.']
  if(sharedPlan) blocked.push('edit:**')
  const policies = v2 ? blocked.map(resource=>({action:'tool.use',resource,effect:'deny'}))
    : undefined
  return {agent:write || sharedPlan ? 'build' : 'plan',permission,mcp,policies,sharedPlan,write}
}
