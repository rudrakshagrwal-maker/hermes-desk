// node tests/round7.mjs
import assert from 'node:assert/strict'
import { all, get, wait } from './preview.mjs'
const { discuss } = await import('../src/groups.ts')
const { filterModels } = await import('../src/models.ts')

const models = Array.from({length:500},(_,i)=>({provider:i%2?'Cloud':'Local',label:'Fast '+i,model:'id-'+i}))
assert.deepEqual(filterModels(models,' ID-499  cloud '),[models[499]])
assert.equal(filterModels(models,'fast').length,500)
assert.equal(filterModels(models,'unknown').length,0)
get('model').click()
assert.ok(get('catalog').firstChild.children.length < 15)
const search = get('model-search')
search.value = 'Claude subscription'
search.oninput()
for (const key of ['ArrowDown','ArrowUp','Enter']) search.onkeydown({key,preventDefault(){}})
assert.equal(get('model').textContent,'Claude Sonnet')

const members = ['Piper','Tess','Mac Bot'].map((title,i)=>({key:['local','box','mini'][i]+':default',title,company:'ea'}))
const room = {id:'test',name:'Test',members,messages:[]}
const calls = []
const send = (text,reply=bot=>bot.title+' here')=>discuss(room,text,async (_,bot,prompt)=>{
  calls.push([bot.title,prompt])
  return reply(bot)
},()=>{},new AbortController().signal)
await send('Hello')
assert.deepEqual(calls.map(([name])=>name),members.map(m=>m.title))
calls.length = 0
await send('@mac bot, check')
assert.deepEqual(calls,[['Mac Bot','[Piper]: Piper here\n[Tess]: Tess here\n[Rudraksh]: @mac bot, check']])
calls.length = 0
await send('@Missing check')
assert.equal(calls.length,0)
await send('@Piper',bot=>bot.title === 'Piper'?'@Tess check':'@Piper reply')
assert.deepEqual(calls.map(([name])=>name),['Piper','Tess','Piper','Tess','Piper','Tess'])
assert.match(room.messages.at(-1).content,/Six bot turns/)

assert.equal(get('group-row').children[1].textContent,'Ops')
all('contact')[3].click()
await wait(10)
assert.ok(get('Stuck 12m'))
await get('Stop').click()
assert.ok(get('Send'))
get('group-row').click()
assert.equal(all('author').length,2)
get('New').click()
get('New group').click()
const boxes = all('input').filter(n=>n.type==='checkbox')
assert.equal(boxes.length,7)
assert.equal(boxes[6].disabled,true)
assert.deepEqual(boxes.map(box=>box.parent.children[1].src),all('contact').map(row=>row.firstChild.src))
for (const i of [1,3]) {
  boxes[i].checked = true
  boxes[i].onchange()
  assert.equal(get('Start').disabled,i===1)
}
get('Start').click()
assert.equal(get('h1').textContent,'Piper, Tess')
get('textarea').value = 'Hello team'
await get('Send').click()
assert.deepEqual(all('author').map(n=>n.lastChild.textContent),['Piper','Tess'])
get('textarea').value = '@Tess check'
get('Send').click()
await wait(30)
assert.equal(all('contact').filter(row=>row['data-working']).length,2)
get('Stop').click()
await wait(20)
assert.ok(get('Send'))
assert.equal(all('contact').filter(row=>row['data-working']).length,1)
await get('Settings').click()
get('Agents').click()
const row = get('agent-row')
const [name,title] = row.children.map(n=>n.lastChild)
name.value = 'tEss'
await get('Save').click()
assert.ok(get('Name already used by Tess on Hetzner Box'))
name.value = 'Remy'
title.value = 'Assistant'
await get('Save').click()
assert.equal(get('contact').children[1].textContent,'Remy')
assert.equal(get('contact').children[3].textContent,'Assistant')
console.log('Round 7 offline checks passed')
