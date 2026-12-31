import { fileURLToPath } from 'node:url'
import { fileRules } from './sensitive.js'
import { research } from './research.js'

// OpenCode still loads the profile and project files itself. Only compose
// the inline source that would otherwise be replaced by the runner.
export function inlineConfig({permission,mcp,policies}, content) {
  let base={}
  if(content) {
    try { base=JSON.parse(content) }
    catch { throw Error('Invalid JSON in OPENCODE_CONFIG_CONTENT') }
    if(!base || typeof base!=='object' || Array.isArray(base)) throw Error('Expected an OpenCode config object')
  }
  const rules={...permission}
  for(const [name,rule] of Object.entries(base.permission??{})) {
    if(rule==='deny' || (rule==='ask' && rules[name]==='allow')) rules[name]=rule
    else if(rule && typeof rule==='object' && ['skill','read','edit'].includes(name) && !['deny','ask'].includes(rules[name])) {
      const paths=rules[name]==='allow'?{'*':'allow'}:{...rules[name]}
      for(const [pattern,value] of Object.entries(rule)) {
        if(value==='deny' || (value==='ask' && paths[pattern]!=='deny')) paths[pattern]=value
      }
      rules[name]=paths
    }
  }
  const overlay={...base,permission:rules,mcp:{...base.mcp,...mcp}}
  if(base.mcp?.serena!==undefined && mcp.qserena) delete overlay.mcp.qserena
  if(policies) overlay.policies=[...(base.policies??[]),...policies]
  return JSON.stringify(overlay)
}

// OpenCode 2.6.6 removes denied tools and rewrites the system prompt. Keep
// their schemas visible with ask, but deny execution by policy for every path.
export function roleConfig(work, role, v2, version) {
  const sharedPlan = role==='plan' && v2 && version==='2.6.6'
  const write = role==='build' || role==='fix'
  const files={...fileRules(),'.git':'deny','.git/**':'deny','*/.git':'deny','*/.git/**':'deny'}
  const permission = {
    '*':'deny', read:files,
    glob:'allow', grep:'allow', list:'allow', skill:'allow', todowrite:'allow', websearch:'allow',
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
