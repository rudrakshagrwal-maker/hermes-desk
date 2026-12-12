import type { Data } from './engine'

const minute = 60_000
export const offline = (since:number|undefined, now:number) => since != null && now-since > 30_000

export type Alarm = { kind:string; label:string; detail?:string; dismissed?:boolean }
export type Turn = {
  start:number; last:number; calls?:Map<string,number>; tokens?:number; cost?:number
  flagged?:boolean; ignored?:boolean; looped?:boolean
}
export type Meter = { day?:string; spend?:number; recent?:number[]; failures?:number }
export type Health = {
  meter:Meter; alarms:Alarm[]; jobs?:Data[]; cleared?:number
}

export function providerError(text:string, provider='') {
  const match = text.match(/rejected your api key|invalid api key|rate limit|insufficient (?:credits?|quota)|\b(?:401|403|429)\b|provider error|model not found/i)
  if (!match) return
  const name = text.match(/([\w.-]+) rejected your api key/i)?.[1] || provider
  return name && /key|401|403/i.test(match[0]) ? name+' key failing' : 'Provider error'
}

function signature(name:string, args:unknown) {
  if (typeof args === 'string') {
    try { args = JSON.parse(args) } catch { /* Plain text argument. */ }
  }
  return JSON.stringify([name,args],(_,v)=>v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v)
}

export function toolCall(turn:Turn,name:string,args:unknown) {
  if (turn.looped) return {calls:turn.calls}
  const key = signature(name,args)
  const calls = new Map(turn.calls)
  const count = (calls.get(key) || 0)+1
  calls.set(key,count)
  return {calls, alarm:count === 5 ? {kind:'loop',label:'Looping on '+name,
    detail:'5 identical calls. Stopped watching after 5.'} : undefined}
}

const amount = (v:unknown) => typeof v === 'number' && Number.isFinite(v) ? Math.max(0,v) : 0
export function usage(data:Data) {
  return {
    tokens:amount(data.total_tokens ?? data.tokens) ||
      amount(data.input_tokens ?? data.prompt_tokens)+amount(data.output_tokens ?? data.completion_tokens),
    cost:amount(data.cost_usd ?? data.total_cost_usd ?? data.estimated_cost_usd ?? data.total_cost ?? data.cost)
  }
}

// Usage updates are snapshots. Charge only the increase since the previous update.
export function measure(meter:Meter,turn:Turn,data:Data,cap:number|undefined,now:number) {
  const day = new Date(now).toDateString()
  const before = meter.day === day ? meter.spend || 0 : 0
  const current = usage(data)
  const cost = Math.max(current.cost,turn.cost || 0)
  const tokens = Math.max(current.tokens,turn.tokens || 0)
  const spend = amount(data.today_cost_usd ?? data.daily_cost_usd) || before+(cost-(turn.cost || 0))
  const sorted = (meter.recent || []).slice(-20).sort((a,b)=>a-b)
  const mid = sorted.length/2
  const median = !sorted.length ? Infinity : (sorted[Math.floor(mid)]+sorted[Math.ceil(mid)-1])/2
  const over = cap != null && spend > cap
  return {meter:{...meter,day,spend}, cost,tokens, interrupt:cap != null && before <= cap && over,
    alarm:over || tokens > 5*median ? {kind:'cost',label:'Cost spike'} : undefined}
}

export function sessionDelta(data:Data,baseline?:ReturnType<typeof usage>) {
  const totals = usage(data)
  return {totals,delta:{today_cost_usd:data.today_cost_usd ?? data.daily_cost_usd,
    total_tokens:totals.tokens-(baseline?.tokens || 0),cost_usd:totals.cost-(baseline?.cost || 0)}}
}

export function outcome(meter:Meter,turn:Turn,text:string,error?:string,provider?:string,stopped=false) {
  const fake = !stopped && !error && providerError(text,provider)
  const failures = error || fake ? (meter.failures || 0)+1 : 0
  const recent = turn.tokens ? [...(meter.recent || []),turn.tokens].slice(-20) : meter.recent
  const alarm = fake ? {kind:'provider',label:fake}
    : failures >= 3 && error ? {kind:'failure',label:'Failing: '+error.trim().split(/\s+/).slice(0,6).join(' ')} : undefined
  return {meter:{...meter,failures,recent},alarm,clear:!failures && !stopped && !turn.flagged}
}

function timestamp(value:unknown) {
  return typeof value === 'number' ? value*(value<1e12 ? 1000 : 1) : Date.parse(String(value))
}
export const stuck = (turn:Turn,now:number) => !turn.ignored && now-turn.last >= 10*minute
export function status(health:Health,running:Turn[],waiting:boolean,now:number) {
  const alarm = health.alarms.find(a=>!a.dismissed)
  if (alarm) return {tone:'red',label:alarm.label}
  if (!waiting) for (const turn of running) {
    const quiet = Math.floor((now-turn.last)/minute)
    if (stuck(turn,now)) return {tone:'amber',label:'Stuck '+quiet+'m'}
  }
  for (const job of health.jobs || []) {
    const due = timestamp(job.next_run_at)
    if (job.enabled === false || job.paused || !(now-due > 15*minute) ||
        timestamp(job.last_run_at) >= due || due <= (health.cleared || 0)) continue
    return {tone:'amber',label:'Missed '+new Date(due).toTimeString().slice(0,5)+' run'}
  }
  if (waiting) return {tone:'blue',label:'Needs approval'}
  if (running.length) return {tone:'working',label:'Working · '+Math.floor((now-Math.min(...running.map(t=>t.start)))/minute)+'m'}
  return {tone:'',label:''}
}
