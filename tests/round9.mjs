import assert from 'node:assert/strict'
import { get, all, wait } from './preview.mjs'
const {rpc} = await import('../src/engine.ts')
get('New').click()
await get('New agent').click()
const [machine,company,name,title,model,job] = all('field').map(f=>f.lastChild)
assert.equal(machine.options[2].disabled,true)
machine.value = 'Hetzner Box'
machine.onchange()
await wait(5)
company.value = 'ecovalley'
name.value = ' pIPer '
title.value = 'Orders'
job.value = 'Check new orders.'
await get('Create').click()
assert.ok(get('Name already used by Piper on Lappy'))
name.value = 'Ari'
model.click()
get('Sonnet').click()
await get('Create').click()
await wait(10)
const profile = await rpc({ssh:'demo@preview'},'profiles.describe',{name:'ari'})
assert.equal(profile.soul,'## Ari\n\nCheck new orders.\n')
assert.equal(profile.description,'Orders')
assert.equal(get('h1').textContent,'Ari')
assert.equal(get('header').firstChild.src,'/orbs/orb-ecovalley.webp')
assert.equal(get('model').textContent,'Sonnet')
console.log('Round 9 offline checks passed')
