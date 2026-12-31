import test from 'node:test'
import assert from 'node:assert/strict'
import { inlineConfig, roleConfig } from '../src/opencode-role.js'

const config=(role,version='2.6.6')=>roleConfig(process.cwd(),role,version.startsWith('2.'),version)

test('matching the developer tool schemas always requires a blanket planning edit denial',()=>{
  const plan=config('plan')
  const build=config('build')
  assert.equal(plan.agent,build.agent)
  assert.equal(plan.write,false)
  assert.equal(plan.permission.edit,'ask')
  assert.ok(plan.policies.some(p=>p.resource==='edit:**' && p.action==='tool.use' && p.effect==='deny'))
  assert.equal(plan.permission.bash,'deny')
  assert.equal(plan.permission.external_directory,'deny')
  assert.equal(build.permission.edit['*'],'allow')
  assert.equal(build.policies.some(p=>p.resource==='edit:**'),false)
  assert.deepEqual(config('fix'),build)
})

test('review and unverified CLI versions retain the read-only plan agent',()=>{
  for(const settings of [config('review'),config('plan','1.19.6'),config('plan','2.6.5'),
    config('plan','2.6.6-beta'),config('plan','2.7.0'),roleConfig(process.cwd(),'plan',false,'2.6.6')]){
    assert.equal(settings.agent,'plan')
    assert.equal(settings.permission.edit,'deny')
    assert.equal(settings.sharedPlan,false)
  }
})

test('native skills and scoped MCP access are independent of write privileges',()=>{
  for(const version of ['1.19.6','2.6.6']) {
    for(const role of ['build','fix','plan','review']) {
      const {permission,mcp}=config(role,version)
      assert.equal(permission.skill,'allow')
      assert.equal(permission['*'],'deny')
      for(const tool of ['context7_resolve-library-id','context7_query-docs','playwright_browser_navigate','playwright_browser_snapshot','serena_find_symbol'])
        assert.equal(permission[tool],'allow')
      for(const tool of ['playwright_browser_run_code_unsafe','playwright_browser_file_upload','serena_execute_shell_command','execute','task','bash'])
        assert.equal(permission[tool]??permission['*'],'deny')
      assert.equal(mcp.serena,undefined)
    }
  }
})

test('inline config retains provider, MCP, skill restrictions and policy without enabling shell',()=>{
  const base={provider:{lab:{name:'Lab'}},mcp:{serena:{enabled:false},playwright:{type:'local',command:['browser']}},
    permission:{bash:'allow',edit:'allow',skill:{internal:'deny'},playwright_browser_navigate:'deny'},
    policies:[{action:'tool.use',resource:'read:private',effect:'deny'}]}
  const role=config('review')
  const result=JSON.parse(inlineConfig(role,JSON.stringify(base)))
  assert.deepEqual(result.provider,base.provider)
  assert.deepEqual(result.mcp.playwright,base.mcp.playwright)
  assert.equal(result.mcp.serena.enabled,false)
  assert.equal(result.mcp.qserena,undefined)
  assert.equal(result.permission.skill.internal,'deny')
  assert.equal(result.permission.playwright_browser_navigate,'deny')
  assert.equal(result.permission.bash,'deny')
  assert.equal(result.permission.edit,'deny')
  assert.deepEqual(result.policies,[...base.policies,...role.policies])
  assert.throws(()=>inlineConfig(role,'{secret'),/^Error: Invalid JSON in OPENCODE_CONFIG_CONTENT$/)
})
