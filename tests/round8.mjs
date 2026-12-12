import assert from 'node:assert/strict'
import { all, get, handleFrame, wait } from './preview.mjs'
import { measure, offline, outcome, providerError, sessionDelta, status, toolCall } from '../src/health.ts'

const now = new Date(2026,11,12,8,46).getTime()
const minute = 60000
const fresh = {start:now,last:now}
const health = {meter:{},alarms:[]}
const stale = {...fresh,last:now-10*minute}
assert.equal(status(health,[],false,now).label,'')
assert.equal(status(health,[stale],false,now-1).tone,'working')
assert.equal(status(health,[stale],false,now).label,'Stuck 10m')
assert.equal(status(health,[stale],true,now).tone,'blue')
assert.equal(status({...health,alarms:[{label:'Broken'}]},[stale],true,now).tone,'red')

let turn = fresh
for (let i=1;i<=6;i++) {
  const call = toolCall(turn,'browser',i%2 ? {a:1,b:2} : '{"b":2,"a":1}')
  assert.equal(call.alarm?.label,i===5 ? 'Looping on browser' : undefined)
  turn = {...fresh,calls:call.calls}
  assert.equal(toolCall(turn,'browser',{a:i}).alarm,undefined)
}
assert.equal(toolCall(fresh,'browser',{a:1,b:2}).alarm,undefined)
const meter = {recent:[9999,...Array(10).fill(10),...Array(10).fill(20)]}
assert.equal(measure(meter,fresh,{total_tokens:75},undefined,now).alarm,undefined)
const spike = measure(meter,fresh,{input_tokens:70,output_tokens:6},undefined,now)
assert.equal(spike.alarm.label,'Cost spike')
assert.equal(spike.interrupt,false)
assert.equal(outcome(meter,spike,'done').meter.recent.length,20)
const session = sessionDelta({input_tokens:800,output_tokens:120,cost_usd:7},{tokens:900,cost:6})
assert.equal(session.delta.total_tokens,20)
assert.equal(session.delta.cost_usd,1)
const exact = measure({},fresh,{cost_usd:1},1,now)
assert.equal(exact.interrupt,false)
const cap = measure(exact.meter,exact,{cost_usd:1.1},1,now)
assert.ok(cap.interrupt)
assert.equal(cap.alarm.label,'Cost spike')
const repeat = measure(cap.meter,cap,{cost_usd:1.1},1,now)
assert.equal(repeat.interrupt,false)
assert.equal(repeat.meter.spend,1.1)
assert.equal(measure(cap.meter,fresh,{cost_usd:0.1},1,now+86400000).alarm,undefined)

assert.equal(providerError('OpenRouter rejected your API key'),'OpenRouter key failing')
for (const text of ['INVALID API KEY','Rate limit','insufficient credits','insufficient quota','401','403','429','provider error','model not found'])
  assert.equal(providerError(text),'Provider error')
assert.equal(providerError('Order 42910'),undefined)
const job = {next_run_at:new Date(now-16*minute).toISOString()}
const missed = (extra,time=now)=>status({...health,jobs:[{...job,...extra}]},[],false,time).label
assert.equal(missed({}),'Missed 08:30 run')
assert.equal(missed({},now-minute),'')
assert.equal(missed({enabled:false}),'')
assert.equal(missed({last_run_at:now}),'')
let failures = {}
for (let i=1;i<=3;i++) {
  const result = outcome(failures,fresh,'','one two three four five six seven')
  assert.equal(result.alarm?.label,i===3?'Failing: one two three four five six':undefined)
  failures = result.meter
}
assert.equal(outcome(failures,fresh,'ok').meter.failures,0)
assert.equal(offline(0,30000),false)
assert.equal(offline(0,30001),true)
assert.equal(offline(undefined,31000),false)

const rows = all('contact')
assert.deepEqual(rows.slice(1).map(row=>row.children[5].textContent),
  ['Looping on browser','Working · 2m','Stuck 12m','OpenRouter key failing','Missed 08:30 run',''])
const send = (type,payload={})=>handleFrame('local',{params:{type,session_id:'piper',payload}})
const label = ()=>rows[1].children[5].textContent
get('Dismiss').click()
assert.equal(label(),'')
send('message.start')
send('message.complete',{text:'OK'})
for(let i=0;i<8;i++) send('tool.start',{name:'read',arguments:{a:1}})
assert.equal(label(),'Looping on read')
assert.equal(all('Dismiss').length,1)
send('message.complete',{text:'Done'})
assert.equal(label(),'Looping on read')
send('message.start')
send('message.complete',{text:'Done'})
assert.equal(label(),'')
assert.equal(all('Dismiss').length,0)
await get('Settings').click()
get('Agents').click()
const row = all('agent-row')[1]
row.children[2].lastChild.value='1'
await row.children[4].click()
get('Close').click()
send('message.start')
send('usage',{cost_usd:1.01})
await wait(10)
assert.equal(label(),'Cost spike')
assert.ok(get('Send'))
assert.match(get('notices').firstChild.firstChild.textContent,/Daily cap crossed. Stop sent/)
console.log('Round 8 offline checks passed')
