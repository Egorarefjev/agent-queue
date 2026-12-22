import test from 'node:test'
import assert from 'node:assert/strict'
import { roleConfig } from '../src/opencode-role.js'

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

test('only implementation and fix sessions restrict the project review skill',()=>{
  for(const version of ['1.19.6','2.6.6']) {
    for(const role of ['build','fix']) {
      const {permission}=config(role,version)
      assert.equal(permission.skill['code-review-and-quality'],'deny')
      assert.equal(permission.skill['*'],'allow')
    }
    assert.equal(config('plan',version).permission.skill,'allow')
    assert.equal(config('review',version).permission.skill,'allow')
  }
})
