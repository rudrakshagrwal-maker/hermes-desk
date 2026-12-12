import { answerClarification, list, machineId, machineLabel, number, onGateway, startPaintings, preview, record, rest, rpc, str, type Data, type Machine } from './engine'
import { groupChats } from './groups'
import { modelPicker } from './models'
import { button, dot, el, errorText, field, input, orb, picker, popup } from './ui'
import { recordVoice } from './voice'
import './style.css'
import { measure, offline, outcome, providerError, sessionDelta, status, stuck, toolCall, usage, type Alarm, type Health, type Turn } from './health'
import { animate } from './wave'

import { time, content, timeline, markdown } from './messages'
export interface Agent {
  cap?:number; health:Health; key: string; machine: Machine; profile: string; title: string; company: string
  hasDescription?: boolean; description: string; stored: string; last: string; time: number; unread: boolean; working: boolean
}
interface Thread {
  turn?:Turn; baseline?:ReturnType<typeof usage>; totals?:ReturnType<typeof usage>
  effort?: string; model?: string; generation?: number; runtime?: string
  history?: Data[]; prompts?: Data[]; inflight?: Promise<void>; submitting?: boolean
  complete?: (text:string, error?:boolean)=>void
  started?: number; partial?: string; steps?: Data[]
}
const app = document.querySelector<HTMLElement>('#app')!
const sidebar = el('aside', 'sidebar')
const machines: Machine[] = [{}]
if (preview) machines.push({ ssh: 'demo@preview' },{ ssh:'demo@mac-mini' })
else for (const key of ['desk.ssh','desk.mac']) {
  const ssh = localStorage.getItem(key)
  if (ssh) machines.push({ ssh, identity: localStorage.getItem(key+'Identity') || undefined })
}
const agents: Agent[] = []
const threads = new Map<string, Thread>()
const drafts = new Map<string, string>()
let activeAgent = ''
let leaveChat: (() => void) | undefined
let threadRefresh: (() => void) | undefined
function thread(agent: Agent) {
  let value = threads.get(agent.key)
  if (!value) { value = {}; threads.set(agent.key, value) }
  return value
}
function findAgent(key: string) { return agents.find(agent => agent.key === key) }
async function hydrate(machine: Machine, row: Data): Promise<Agent> {
  const profile = str(row.name)
  const company = record(record(row.ui_meta)['hermes-desk'])
  const canonical = record(row.canonical_session)
  const latest = record(row.last_session)
  const key = machineId(machine) + ':' + profile
  const prior = findAgent(key)
  const saved = record(JSON.parse(localStorage.getItem(identityKey(key)) || '{}'))
  const explicit = str(saved.name) || str(company.display_name) || str(row.display_name)
  const data: Data = explicit && row.description ? {} :
    await rpc(machine,'profiles.describe',{name:profile}).catch(()=>({}))
  const info = {...data,...record(data.profile)}
  const soul = str(info.soul || info.soul_md || record(info.files)['SOUL.md'])
  const title = (explicit || str(info.display_name) || soul.match(/^##[ \t]+(.+)$/m)?.[1] || profile).trim()
  return {
    key, machine, profile, title, cap:typeof saved.cap === 'number' ? saved.cap : undefined,
    health:prior?.health || {alarms:[],meter:preview ? {} : JSON.parse(localStorage.getItem('desk.meter.'+key) || '{}')},
    company: str(company.company, title.toLowerCase() === 'piper' ? 'safure' : 'none'),
    hasDescription: typeof (info.description ?? row.description) === 'string',
    description: str(saved.title) || str(info.description) || str(row.description) || str(row.title) || machineLabel(machine),
    stored: str(canonical.resolved_id) || str(canonical.id) || prior?.stored || '',
    last: str(canonical.preview) || str(latest.preview) || prior?.last || '',
    time: number(canonical.last_active) || number(latest.last_active) || prior?.time || 0,
    unread: prior?.unread ?? canonical.unread === true, working: prior?.working || canonical.running === true
  }
}


export const identityKey = (key: string) => (preview ? 'preview.' : '')+'desk.identity.'+key
export function conflict(name: string, except?: Agent) {
  const other = agents.find(a=>a !== except && a.title.toLowerCase() === name.trim().toLowerCase())
  return other ? 'Name already used by '+other.title+' on '+machineLabel(other.machine) : ''
}
const roster = el('nav')
const groups = new Map<string, { group: HTMLElement; offline: HTMLElement }>()
export const machineNames = ['Lappy','Hetzner Box','Mac mini']
for (const name of machineNames) {
  const group = el('section','machine')
  const offline = el('p','muted','Not connected')
  offline.hidden = machines.some(m => machineLabel(m) === name)
  group.append(el('h3','muted',name),offline)
  groups.set(name,{group,offline})
  roster.append(group)
}
const down = new Map<string,number>()
function connection(id:string,connected:boolean,since=Date.now()) {
  const machine = machines.find(m=>machineId(m) === id)
  if (!machine) return
  if (connected) down.delete(id)
  else if (!down.has(id)) down.set(id,since)
  const label = machineLabel(machine)
  const section = groups.get(label)!
  const dim = offline(down.get(id),Date.now())
  section.group.classList.toggle('offline',dim)
  const title = label+(dim ? ' offline' : '')
  if (section.group.children[0].textContent !== title) section.group.children[0].textContent = title
  section.offline.hidden = connected || dim || agents.some(a=>a.machine === machine)
}
const searchRow = el('div','row search')
const search = input('Search bots and chats')
search.setAttribute('aria-label','Search bots and chats')
search.type = 'search'
searchRow.dataset.tauriDragRegion = ''
const available = (machine:Machine) => !down.has(machineId(machine))
const plus = control('New',()=>{
  const panel = popup(plus)
  panel.classList.add('new-menu')
  const agent = button('New agent',async ()=>{
    const { newAgent } = await import('./forms')
    if (!panel.isConnected) return
    newAgent(panel,machines,available,async (machine,profile)=>{
      await loadMachine(machine)
      const bot = findAgent(machineId(machine)+':'+profile)
      if (!bot) throw Error('Agent created. Could not load the chat.')
      search.value = ''
      search.dispatchEvent(new Event('input'))
      openChat(bot)
      rows.get(bot.key)?.scrollIntoView?.({block:'nearest'})
    })
  })
  panel.append(agent,button('New group',()=>{
    panel.hidePopover()
    chats.start(plus,available)
  }))
  agent.focus()
})
searchRow.append(icon('Search'), search, plus)
const footer = el('footer','row')
footer.append(el('span','','Rudraksh'), control('Settings', async () => {
  const { settings } = await import('./settings')
  settings(machines, agents, loadMachine, agent=>{ updateRow(agent); chats.sync() })
}))
sidebar.append(searchRow,roster,footer)
const stage = el('main')
const titlebar = el('header','row titlebar')
titlebar.dataset.tauriDragRegion = ''
const heading = el('h1')
const subtitle = el('small')

const body = el('section','chat-body')
stage.append(titlebar,body)
app.append(sidebar,stage)

function icon(name: string) {
  const paths: Record<string,string> = {
    New:'M12 4v16M4 12h16',
    Search:'M17 17l5 5 M19 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
    Settings:'M10 2h4l.6 2.5 2 .95 2.4-.8 2 3.5-1.8 2v3.7l1.8 2-2 3.5-2.4-.8-2 .95L14 22h-4l-.6-2.5-2-.95-2.4.8-2-3.5 1.8-2v-3.7L3 8.15l2-3.5 2.4.8 2-.95z M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
    'Attach image':'M20 11 11 20a6 6 0 0 1-8-8L13 2a4 4 0 0 1 6 6L9 18a2 2 0 0 1-3-3l9-9',
    'Hold to talk':'M9 5a3 3 0 1 1 6 0v7a3 3 0 1 1-6 0z M5 11a7 7 0 0 0 14 0 M12 18v4',
    Send:'M12 20V4m-7 7 7-7 7 7', Stop:'M6 6h12v12H6z'
  }
  const node = el('span','icon')
  node.innerHTML = '<svg viewBox="0 0 24 24"><path d="'+paths[name]+'"/></svg>'
  return node
}
function control(name: string, action: () => void) {
  const item = button('',action)
  item.setAttribute('aria-label',name)
  item.title = name
  item.append(icon(name))
  return item
}

const rows = new Map<string,HTMLButtonElement>()
// Group turns have their own Hermes sessions. Keep direct chats and approvals separate.
const participants = new Map<string,Agent>()
const cardsByPrompt = new WeakMap<Data,HTMLElement>()
const chats = groupChats(agents,roster,titlebar,body,selectChat,async (room,member,text)=>{
  const source = findAgent(member.key)
  if (!source) throw Error('Not connected.')
  const key = room.id+':'+member.key
  const agent = participants.get(key) || {...source,key,stored:member.session || '',working:false}
  participants.set(key,agent)
  const state = thread(agent)
  try {
    return await new Promise<string>((resolve,reject)=>{
      const complete: Thread['complete'] = (answer,failed)=> failed || !answer ? reject(Error(answer || 'No reply.')) : resolve(answer)
      state.complete = complete
      void ensureThread(agent,true).then(async ()=>{
        if (state.complete !== complete) return
        member.session = agent.stored
        begin(agent)
        updateRow(source)
        const receipt = await rpc(agent.machine,'prompt.submit',{profile:agent.profile,session_id:state.runtime,
          text,submission_id:crypto.randomUUID(),queued:true,surface:'desktop',attachments:[]})
        if (receipt.ok === false || ['unknown','terminal'].includes(str(receipt.status))) reject(Error('Check delivery.'))
      }).catch(reject)
    })
  } finally {
    state.turn = undefined
    state.complete = undefined
    state.partial = state.started = state.steps = undefined
    state.prompts = []
    agent.working = false
    chats.cards(key,[])
    updateRow(source)
  }
},id=>{
  for (const agent of participants.values()) if (agent.key.startsWith(id+':') && thread(agent).complete) {
    const state = thread(agent)
    if (state.runtime) void rpc(agent.machine,'session.interrupt',{profile:agent.profile,session_id:state.runtime,
      execution_generation:state.generation}).catch(()=>{})
    state.complete?.('',true)
  }
})
function begin(agent:Agent, start=Date.now()) {
  const state = thread(agent)
  agent.working = true
  state.started ??= performance.now()-(Date.now()-start)
  state.turn ??= {start,last:start}
  return state.turn
}
function sourceOf(agent:Agent) {
  return participants.has(agent.key) ? findAgent(machineId(agent.machine)+':'+agent.profile)! : agent
}
function raise(agent:Agent,alarm?:Alarm) {
  if (!alarm) return
  const source = sourceOf(agent)
  const turn = thread(agent).turn
  if (turn) turn.flagged = true
  const alarms = source.health.alarms
  const old = alarms.find(a=>a.kind === alarm.kind)
  if (old) old.label = alarm.label
  else {
    alarms.unshift(alarm)
    source.unread = activeAgent !== source.key
  }
  refresh(source)
  return old || alarm
}
function saveMeter(agent:Agent) {
  if (preview) return
  try { localStorage.setItem('desk.meter.'+agent.key,JSON.stringify(agent.health.meter)) }
  catch { /* Continue monitoring in memory when storage is full. */ }
}
function account(agent:Agent,data:Data,cumulative=false) {
  const source = sourceOf(agent)
  const state = thread(agent)
  const turn = state.turn
  if (cumulative) {
    const {totals,delta} = sessionDelta(data,state.baseline)
    state.totals = totals
    data = delta
  }
  if (!turn) { state.baseline = state.totals; return }
  const result = measure(source.health.meter,turn,data,source.cap,Date.now())
  source.health.meter = result.meter
  turn.cost = result.cost
  turn.tokens = result.tokens
  saveMeter(source)
  const line = raise(agent,result.alarm)
  if (!result.interrupt || !line) return
  line.detail = 'Daily cap crossed.'
  const session = state.runtime || agent.stored
  if (!agent.working || !session) { refresh(source); return }
  line.dismissed = false
  line.detail += ' Stop requested.'
  refresh(source)
  void rpc(agent.machine,'session.interrupt',{profile:agent.profile,session_id:session,
    execution_generation:state.generation}).then(result=>{
    if (result.ok === false) throw Error()
    line.detail = 'Daily cap crossed. Stop sent.'
    if (state.turn === turn && agent.working) {
      ended(agent,'',undefined,undefined,true)
      if (state.complete) state.complete('Daily cap crossed.',true)
      else finish(agent,state.partial || 'Stopped.')
    }
  }).catch(()=>{ line.detail = 'Daily cap crossed. Stop failed.' }).finally(()=>refresh(source))
}
function ended(agent:Agent,text:string,error?:string,provider?:string,stopped=false) {
  const source = sourceOf(agent)
  const health = source.health
  const state = thread(agent)
  const result = outcome(health.meter,state.turn || {start:0,last:0},text,error,provider,stopped)
  health.meter = result.meter
  saveMeter(source)
  if (result.clear) {
    health.alarms = []
    health.cleared = Date.now()
  }
  raise(agent,result.alarm)
  state.baseline = state.totals
  state.turn = undefined
  if (source !== agent) refresh(source)
}
export function routines(agent:Agent,jobs:Data[]) {
  agent.health.jobs = jobs
  refresh(agent)
  return jobs
}
function updateRow(agent: Agent, clock=false) {
  if (!machines.includes(agent.machine)) return
  if (participants.has(agent.key)) {
    const source = findAgent(machineId(agent.machine)+':'+agent.profile)
    if (source) updateRow(source)
    return
  }
  let row = rows.get(agent.key)
  if (!row) {
    row = button('', () => openChat(agent),'contact')
    row.title = machineLabel(agent.machine)
    row.append(orb(agent.company),el('span'),el('time'),el('small'),dot('unread'),el('small','health'))
    rows.set(agent.key,row)
    groups.get(row.title)!.group.append(row)
  }
  const turns = [...participants.values()].filter(a=>a.machine === agent.machine && a.profile === agent.profile && thread(a).complete)
  const running = [agent,...turns].filter(a=>a.working).map(a=>begin(a))
  const waiting = thread(agent).prompts?.length || turns.some(a=>thread(a).prompts?.length)
  const {tone,label} = status(agent.health,running,!!waiting,Date.now())
  if (clock && row.dataset.tone === tone && row.children[5].textContent === label) return
  const working = tone === 'working'
  row.dataset.tone = tone
  row.children[5].textContent = label
  row.children[5].toggleAttribute('hidden',!label)
  row.children[5].setAttribute('title',label)
  row.toggleAttribute('data-working',working)
  if (activeAgent === agent.key) stage.toggleAttribute('data-working',agent.working)
  animate(row.children[0],tone === 'blue' ? 'waiting' : working ? 'working' : undefined)
  row.dataset.selected = String(activeAgent === agent.key)
  row.children[1].textContent = agent.title
  row.children[2].textContent = agent.time ? time(agent.time) : ''
  row.children[3].textContent = agent.description
  if (activeAgent === agent.key) {
    heading.textContent = agent.title
    subtitle.textContent = agent.description
  }
  const unread = activeAgent !== agent.key && agent.unread
  row.children[4].toggleAttribute('hidden',!unread)
  row.classList.toggle('unread',unread)
  filter(agent)
  if (clock && activeAgent === agent.key) threadRefresh?.()
}
function filter(agent: Agent) {
  const q = search.value.trim().toLowerCase()
  rows.get(agent.key)!.hidden = !!q && !matches.has(agent.key) && ![agent.title,agent.description,agent.last,agent.profile].some(v => v.toLowerCase().includes(q))
    && !thread(agent).history?.some(v => content(v).toLowerCase().includes(q))
}
const matches = new Set<string>()
let searchTimer = 0
search.oninput = () => {
  matches.clear()
  agents.forEach(filter)
  chats.filter(search.value.trim().toLowerCase())
  clearTimeout(searchTimer)
  const q = search.value.trim()
  if (q.length < 2) return
  searchTimer = window.setTimeout(() => {
    for (const agent of agents) if (rows.get(agent.key)?.hidden && !thread(agent).history) {
      void rest(agent.machine,'/api/sessions/search',agent.profile,'GET',undefined,{ q }).then(result => {
        if (search.value.trim() !== q || !agents.includes(agent)) return
        if (list(result.results ?? result.matches ?? result.sessions).some(hit =>
          !hit.session_id || hit.session_id === agent.stored)) {
          matches.add(agent.key)
          filter(agent)
        }
      }).catch(() => {})
    }
  },300)
}

app.onkeydown = event => {
  if (event.key !== 'Escape' || event.defaultPrevented) return
  const open = app.querySelectorAll('details[open]')
  if (open.length) {
    for (const fold of open) fold.removeAttribute('open')
  } else if (search.value) {
    search.value = ''
    search.dispatchEvent(new Event('input'))
  }
}

async function loadMachine(machine: Machine) {
  for (const agent of agents.slice()) {
    if (machines.includes(agent.machine)) continue
    for (const [key,bot] of participants) if (bot.machine === agent.machine) {
      thread(bot).complete?.('Disconnected.',true)
      participants.delete(key)
      threads.delete(key)
    }
    rows.get(agent.key)?.remove()
    rows.delete(agent.key)
    threads.delete(agent.key)
    drafts.delete(agent.key)
    agents.splice(agents.indexOf(agent),1)
    if (activeAgent === agent.key) {
      leaveChat?.()
      threadRefresh = leaveChat = undefined
      activeAgent = ''
      titlebar.replaceChildren()
      body.replaceChildren()
    }
  }
  try {
    const result = await rpc(machine,'profiles.list',{include_sessions:true})
    if (!machines.includes(machine)) return
    connection(machineId(machine),true)
    const profiles = list(result.profiles).filter(row=>str(row.name))
    const loaded = await Promise.all(profiles.map(row=>hydrate(machine,row)))
    if (!machines.includes(machine)) return
    for (const next of loaded) {
      const old = findAgent(next.key)
      const base = next.title
      if (conflict(base,old)) {
        const label = base+' ('+machineLabel(machine)+')'
        next.title = label
        for (let n=2;conflict(next.title,old);n++) next.title = label+' '+n
      }
      const agent = old ? Object.assign(old,next) : next
      if (!old) {
        agents.push(agent)
        if (agent.working && agent.time) begin(agent,Math.min(Date.now(),agent.time*1000))
      }
      updateRow(agent)
      if (!activeAgent) openChat(agent)
      if (agent.stored) void loadApprovals(agent)
    }
    chats.sync()
  } catch (error) {
    if (!machines.includes(machine)) return
    connection(machineId(machine),false)
    if (!activeAgent) body.replaceChildren(el('p','muted',errorText(error)))
  }
}
function refresh(agent: Agent) {
  updateRow(agent)
  if (participants.has(agent.key)) {
    const prompts = thread(agent).prompts || []
    if (prompts.length) chats.cards(agent.key,prompts.map(item=>{
      if (!cardsByPrompt.has(item)) cardsByPrompt.set(item,approvalCard(agent,item))
      return cardsByPrompt.get(item)!
    }))
    else chats.cards(agent.key,[])
  } else if (activeAgent === agent.key) threadRefresh?.()
}
const promptId = (item: Data) => str(item.prompt_id ?? item.request_id ?? item.id)
function addPrompt(state: Thread, item: Data) {
  const prompts = state.prompts ??= []
  const id = promptId(item)
  if (!id) return
  const existing = prompts.find(value => promptId(value) === id)
  if (!existing) prompts.push(item)
  else Object.assign(existing,item)
}
function dismiss(agent: Agent, id: string) {
  const state = thread(agent)
  state.prompts = (state.prompts || []).filter(item => promptId(item) !== id)
  refresh(agent)
}

async function loadApprovals(agent: Agent) {
  const state = thread(agent)
  const before = state.prompts ??= []
  try {
    const result = await rpc(agent.machine, 'approval.pending', { profile: agent.profile, session_id: agent.stored })
    if (before !== state.prompts) return
    for (const item of list(result.approvals ?? result.pending)) addPrompt(state,item)
    if (before.length && activeAgent !== agent.key) agent.unread = true
    refresh(agent)
  } catch { /* The snapshot will restore prompts when this thread opens. */ }
}

async function ensureThread(agent: Agent, create = false, refresh = false) {
  const state = thread(agent)
  if (state.inflight) return state.inflight
  if (!refresh && state.runtime) return
  if (!agent.stored && !create) { state.history ??= []; return }
  state.inflight = (async () => {
    const before = state.prompts ??= []
    const args = { profile: agent.profile }
    const snapshot = agent.stored
      ? await rpc(agent.machine, 'session.resume', { ...args, session_id: agent.stored })
      : await rpc(agent.machine, 'session.create', { ...args, source: 'gui', title: participants.has(agent.key) ? 'Group Chat' : 'Bot Chat',
          hidden: true, follow_profile_config: true, request_id: crypto.randomUUID() })
    if (!preview && down.has(machineId(agent.machine))) connection(machineId(agent.machine),true)
    if (typeof snapshot.execution_generation === 'number') {
      if (snapshot.execution_generation < (state.generation ?? 0) && state.runtime) return
      state.generation = snapshot.execution_generation
    }
    state.runtime = str(snapshot.session_id, state.runtime)
    agent.stored = str(snapshot.stored_session_id, agent.stored)
    if (Array.isArray(snapshot.messages)) state.history = list(snapshot.messages)
    if (before === state.prompts) {
      for (const prompt of list(snapshot.prompts)) addPrompt(state,prompt)
      for (const request of list(snapshot.open_requests)) if (request.method === 'clarify')
        addPrompt(state,{...record(request.params),kind:'clarify',request_id:request.id})
    }
    if (snapshot.usage && !state.baseline) state.baseline = state.totals = usage(record(snapshot.usage))
    const last = state.history?.at(-1)
    if (!snapshot.running && last?.role === 'assistant') {
      const label = providerError(content(last),str(last.provider || snapshot.provider))
      if (label) raise(agent,{kind:'provider',label})
    }
    agent.working = snapshot.running === true || (preview && agent.working)
    if (!agent.working) state.started = state.turn = undefined
    updateRow(agent)
    if (!state.runtime && !preview) throw new Error('Hermes did not return a thread.')
  })()
  try { await state.inflight } finally { state.inflight = undefined }
}
function approvalCard(agent: Agent, data: Data) {
  const card = el('div', 'card approval')
  const request = el('div','row')
  request.append(orb(agent.company),el('p','',str(data.question || data.description || data.command,'Allow this action?')))
  card.append(request)
  if (data.command && (data.description || data.question)) card.append(el('pre','',str(data.command)))
  const actions = el('div', 'row actions')
  const error = el('small', 'muted')
  if (data.kind !== 'clarify' && promptId(data)) {
    void rpc(agent.machine,'approval.received',{profile:agent.profile,session_id:thread(agent).runtime || agent.stored,
      request_id:promptId(data)}).catch(() => { error.textContent = 'Could not confirm receipt. Check the connection.' })
  }
  async function answer(choice: string) {
    const id = promptId(data)
    if (!id) { error.textContent = 'Hermes did not include a request ID.'; return }
    actions.inert = true
    try {
      await ensureThread(agent)
      const session = thread(agent).runtime || str(data.session_id) || agent.stored
      const generation = data.execution_generation ?? thread(agent).generation
      const scope = { profile:agent.profile, session_id:session }
      const result = data.kind === 'clarify'
        ? await rpc(agent.machine,'clarify.respond',{...scope,execution_generation:generation,prompt_id:id,answer:choice})
        : await rpc(agent.machine,'approval.respond',generation == null ? {...scope,request_id:id,choice}
          : {...scope,execution_generation:generation,prompt_id:id,choice})
      if (result.ok === false || result.resolved === 0) throw new Error(str(result.error,'Hermes could not record this choice.'))
      dismiss(agent,id)
    } catch (failure) { error.textContent = errorText(failure) }
    finally { actions.inert = false }
  }
  if (data.kind === 'clarify' && data.prompt_id) {
    const response = input('Your answer')
    const choices = Array.isArray(data.choices) ? data.choices.map(v => str(v)).filter(Boolean) : []
    if (choices.length) card.append(el('p','muted',choices.join(', ')))
    card.append(response)
    actions.append(button('Answer', () => void answer(response.value.trim()),'primary'))
  } else if (data.kind === 'clarify') {
    const controls = list(data.questions).map(question => {
      const control = input('Your answer')
      card.append(field(str(question.question, 'Question'), control))
      return [str(question.qid), control] as const
    })
    if (controls.length) actions.append(button('Answer', async () => {
      actions.inert = true
      try {
        await answerClarification(agent.machine, str(data.request_id), Object.fromEntries(
          controls.map(([id, control]) => [id, control.value.trim() || null])))
        dismiss(agent,promptId(data))
      } catch (failure) { error.textContent = errorText(failure) }
      finally { actions.inert = false }
    }, 'primary'))
    else error.textContent = 'Hermes sent no questions.'
  } else actions.append(button('Allow', () => void answer('once'), 'primary'), button('Deny', () => void answer('deny')))
  card.append(actions, error)
  return card
}


function selectChat(key:string) {
  leaveChat?.()
  chats.close()
  leaveChat = threadRefresh = undefined
  const previous = rows.get(activeAgent)
  if (previous) previous.dataset.selected = 'false'
  activeAgent = key
}
function openChat(agent: Agent) {
  if (activeAgent === agent.key) return
  selectChat(agent.key)
  agent.unread = false
  updateRow(agent)
  heading.textContent = agent.title
  titlebar.replaceChildren(orb(agent.company),heading,subtitle)
  animate(titlebar.children[0],'idle')
  const messages = el('div', 'messages')
  const conversation = el('div', 'conversation')
  conversation.append(messages)
  const controls = el('div', 'composer')
  const text = el('textarea')
  text.setAttribute('aria-label', 'Message ' + agent.title)
  text.placeholder = "What's next?"
  text.value = drafts.get(agent.key) || ''
  text.addEventListener('input', () => drafts.set(agent.key, text.value))
  const status = el('p', 'composer-status muted')
  const state = thread(agent)
  const model = modelPicker(agent.profile,state.model)
  const ready = model.load(agent.machine)
  model.menu.onchange = () => { state.model = model.menu.value }
  let attachment: File | undefined
  const filePicker = el('input')
  filePicker.type = 'file'
  filePicker.accept = 'image/png,image/jpeg,image/webp'
  filePicker.hidden = true
  const attach = control('Attach image', () => filePicker.click())
  filePicker.addEventListener('change', () => {
    const file = filePicker.files?.[0]
    if (file && file.size <= 5 * 1024 * 1024) {
      attachment = file
      status.textContent = 'Attached ' + file.name
      text.focus()
    } else if (file) {
      attachment = undefined
      status.textContent = 'Choose an image under 5 MB.'
    }
    filePicker.value = ''
  })
  const composeRow = el('div', 'row composer-actions')
  const draw = timeline(conversation,messages)
  const prompts = el('div','prompts')
  const live = el('article','live')
  const work = el('details','worked')
  const summary = el('summary')
  work.append(summary)
  const reply = el('div')
  live.append(work,reply)
  let painted = ''
  let drawn: Data[] | undefined
  let timer = 0
  function tick() {
    if (!live.isConnected || !agent.working) return
    summary.textContent = 'Working for '+Math.floor((performance.now()-state.started!)/1000)+'s'
    timer = window.setTimeout(tick,1000)
  }
  const notices = el('div','notices')
  conversation.append(live,notices,prompts)
  let lastNotice = ''
  const cards = new Map<Data,HTMLElement>()
  const updateMessages = () => {
    if (!messages.isConnected) return
    const pinned = conversation.scrollHeight-conversation.clientHeight-conversation.scrollTop < 90
    const alarms = agent.health.alarms.filter(a=>!a.dismissed)
    const row = rows.get(agent.key)!
    const watch = row.dataset.tone === 'amber' ? row.children[5].textContent : ''
    const notice = JSON.stringify([alarms,watch])
    if (notice !== lastNotice) {
      lastNotice = notice
      notices.replaceChildren()
      function line(text:string,alarm?:Alarm) {
        const item = el('div','row muted')
        item.append(el('p','','Hermes Desk: '+text),button('Dismiss',()=>{
          if (alarm) alarm.dismissed = true
          else if (watch?.startsWith('Missed')) agent.health.cleared = Date.now()
          else for (const bot of [agent,...participants.values()]) {
            const turn = thread(bot).turn
            if (turn && sourceOf(bot) === agent && stuck(turn,Date.now())) turn.ignored = true
          }
          refresh(agent)
        }))
        notices.append(item)
      }
      for (const alarm of alarms) line(alarm.label+'. '+(alarm.detail || ''),alarm)
      if (watch) line(watch)
    }
    const pending = state.prompts || []
    for (const [item,card] of cards) if (!pending.includes(item)) { cards.delete(item); card.remove() }
    for (const item of pending) if (!cards.has(item)) {
      const card = approvalCard(agent,item)
      cards.set(item,card)
      prompts.append(card)
    }
    if (drawn !== state.history) {
      drawn = state.history
      draw(drawn || [],drawn?.at(-1)?.role === 'user' && agent.working)
    }
    if (live.hidden === agent.working || !send.dataset.mode) {
      live.hidden = !agent.working
      const mode = agent.working ? 'Stop' : 'Send'
      send.dataset.mode = send.title = mode
      send.setAttribute('aria-label',mode)
      send.replaceChildren(icon(mode))
      clearTimeout(timer)
      if (agent.working) tick()
      else {
        work.replaceChildren(summary)
        work.open = false
      }
    }
    for (const step of (state.steps || []).slice(work.childElementCount-1))
      work.append(el('div','',str(step.name)))
    if (painted !== (state.partial || '')) {
      painted = state.partial || ''
      reply.replaceChildren(markdown(painted))
    }
    if (pinned) conversation.scrollTop = conversation.scrollHeight
  }
  const send = control('Send', async () => {
    if (agent.working) {
      send.disabled = true
      try {
        await ensureThread(agent)
        const stopped = await rpc(agent.machine,'session.interrupt',{profile:agent.profile,session_id:state.runtime,
          execution_generation:state.generation})
        if (stopped.ok === false) throw new Error('Hermes could not stop the turn.')
        if (agent.working) { ended(agent,'',undefined,undefined,true); finish(agent,state.partial || 'Stopped.') }
      } catch (error) { status.textContent = errorText(error) }
      finally { send.disabled = false }
      return
    }
    const prompt = text.value.trim()
    if (!prompt || send.disabled || state.submitting) return
    state.submitting = send.disabled = true
    status.textContent = ''
    try {
      await ensureThread(agent, true)
      await ready
      const choice = model.selected() || model.current()
      const modelOverride = choice ? {model_override:{...choice,reasoning:state.effort || 'medium'}} : {}
      let attachments: Data[] | undefined = state.generation == null ? undefined : []
      if (attachment) {
        const file = attachment
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result).split(',')[1])
          reader.onerror = reject
          reader.readAsDataURL(file)
        })
        const attached = await rpc(agent.machine, 'image.attach_bytes', {
          profile: agent.profile, session_id: state.runtime, filename: file.name, content_base64: base64
        })
        if (attached.attached !== true && !preview) throw new Error('Hermes could not attach the image.')
        if (attached.path && attached.mime) attachments = [{path:attached.path,mime:attached.mime}]
      }
      const history = state.history || []
      state.history = [...history, { role:'user', content:prompt }]
      begin(agent)
      refresh(agent)
      try {
        const receipt = await rpc(agent.machine, 'prompt.submit', {
          profile: agent.profile, session_id: state.runtime, text: prompt,
          submission_id: crypto.randomUUID(), queued: true, surface: 'desktop', attachments, ...modelOverride
        })
        if (receipt.ok === false) throw Error(str(receipt.error,'Hermes could not start the turn.'))
        if (typeof receipt.execution_generation === 'number') state.generation = Math.max(state.generation ?? 0,receipt.execution_generation)
        attachment = undefined
        if (agent.working && (receipt.voice_stopped || receipt.status === 'terminal' || receipt.status === 'unknown')) {
          if (receipt.status === 'unknown') status.textContent = 'Delivery uncertain. Check the chat before resending.'
          finish(agent,'')
        }
      } catch (error) {
        ended(agent,'',errorText(error))
        state.history = history
        agent.working = false
        state.started = undefined
        refresh(agent)
        throw error
      }
      if (text.value.trim() === prompt && (!drafts.has(agent.key) || drafts.get(agent.key)?.trim() === prompt)) {
        text.value = ''
        drafts.delete(agent.key)
      }
      if (agent.working && !state.partial) {
        agent.last = prompt
        agent.time = Date.now()/1000
        updateRow(agent)
      }
    } catch (error) { status.textContent = errorText(error) }
    finally { state.submitting = send.disabled = false }
  })
  const voice = control('Hold to talk', () => {})
  let stopVoice: ReturnType<typeof recordVoice> | undefined
  const startVoice = () => {
    if (stopVoice) return
    voice.dataset.recording = 'true'
    stopVoice = recordVoice(agent.machine, agent.profile)
    const pending = stopVoice
    void pending.catch(error => {
      if (stopVoice === pending) { stopVoice = undefined; delete voice.dataset.recording }
      status.textContent = errorText(error)
    })
  }
  const finishVoice = async (cancel = false) => {
    const stopping = stopVoice
    if (!stopping) return
    stopVoice = undefined
    delete voice.dataset.recording
    try {
      const transcript = await (await stopping)(cancel)
      if (cancel || !text.isConnected) return
      text.value = [text.value.trim(), transcript].filter(Boolean).join(' ')
      if (text.value) drafts.set(agent.key, text.value)
      text.focus()
    } catch (error) { status.textContent = errorText(error) }
  }
  leaveChat = () => {
    animate(titlebar.children[0])
    clearTimeout(timer)
    void finishVoice(true)
  }
  voice.addEventListener('blur', () => void finishVoice())
  voice.addEventListener('pointerdown', event => { voice.setPointerCapture(event.pointerId); startVoice() })
  voice.addEventListener('pointerup', () => void finishVoice())
  voice.addEventListener('pointercancel', () => void finishVoice(true))
  voice.addEventListener('keydown', event => {
    if (event.code === 'Escape') void finishVoice(true)
    if (event.code === 'Space' || event.code === 'Enter') { event.preventDefault(); startVoice() }
  })
  voice.addEventListener('keyup', event => { if (event.code === 'Space' || event.code === 'Enter') void finishVoice() })
  text.addEventListener('keydown', event => {
    if (event.key === 'Escape' && attachment) {
      attachment = undefined
      status.textContent = ''
      event.preventDefault()
    }
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
    event.preventDefault()
    if (!agent.working) send.click()
  })
  composeRow.append(attach,filePicker,model.menu,
    picker('Effort', [['low','Low'],['medium','Med'],['high','High']], state.effort || 'medium', next => { state.effort = next }),
    voice,send)
  controls.append(text, composeRow, status)
  body.replaceChildren(conversation,controls)
  threadRefresh = updateMessages
  updateMessages()
  void ensureThread(agent).then(updateMessages).catch(error => { status.textContent = errorText(error) })
}

export function handleFrame(machine: string, frame: Data) {
  if (frame.method === 'disconnect') {
    connection(machine,false)
    for (const agent of [...agents,...participants.values()].filter(a => machineId(a.machine) === machine)) {
      const state = thread(agent)
      state.complete?.('Disconnected.',true)
      state.runtime = state.generation = state.partial = state.steps = state.started = undefined
      state.prompts = []
      state.turn = undefined
      agent.working = false
      refresh(agent)
      if (agent.key === activeAgent) {
        const status = body.querySelector('.composer-status')
        if (status) status.textContent = 'Disconnected. Send a message to reconnect.'
      }
    }
    return
  }
  if (!preview && down.has(machine)) connection(machine,true)
  const event = record(frame.params)
  const kind = str(event.type) || str(frame.method)
  const payload = record(event.payload ?? event.data ?? frame.params)
  if (/^(groups?|room)\./.test(kind)) return
  const sessionId = str(event.session_id || payload.session_id || payload.stored_session_id)
  const profile = str(event.profile || payload.profile)
  const participant = sessionId && [...participants.values()].find(a=>machineId(a.machine) === machine &&
    (a.stored === sessionId || thread(a).runtime === sessionId))
  if (participant && !thread(participant).complete) return
  const agent = participant || agents.find(item => machineId(item.machine) === machine && (!profile || profile === item.profile) &&
    (sessionId ? item.stored === sessionId || thread(item).runtime === sessionId : profile === item.profile))
  if (!agent) return
  const state = thread(agent)
  const generation = event.execution_generation ?? payload.execution_generation
  if (typeof generation === 'number') {
    if (generation < (state.generation ?? 0)) return
    state.generation = generation
  }
  if (state.turn) state.turn.last = Date.now()
  if (kind === 'usage' || kind === 'session.usage' || kind === 'message.usage' || kind === 'usage.update') {
    account(agent,record(payload.usage ?? payload),kind === 'session.usage')
    return
  }
  if (kind === 'clarify' && str(frame.id)) {
    agent.unread = activeAgent !== agent.key
    addPrompt(state,{...payload,kind:'clarify',request_id:frame.id})
    refresh(agent)
    return
  }
  if (kind === 'approval.request' || kind === 'clarify.request' || kind === 'approval') {
    agent.unread = activeAgent !== agent.key
    addPrompt(state,{...payload,kind:kind === 'clarify.request' ? 'clarify' : 'approval',
      execution_generation:generation,prompt_id:promptId(payload) || promptId(event) || frame.id})
    refresh(agent)
    return
  }
  if (kind === 'message.start' || kind === 'message.delta' || /^tool(?:_call)?[.](start|started|complete|completed|end)$/.test(kind)) {
    const turn = begin(agent)
    if (kind === 'message.delta') {
      state.partial = (state.partial || '') + str(payload.text || payload.delta)
      agent.last = state.partial
      agent.unread = activeAgent !== agent.key
      agent.time = Date.now()/1000
    } else if (kind.startsWith('tool')) {
      const name = str(payload.name || payload.tool_name || payload.tool || record(payload.function).name)
      const id = str(payload.tool_call_id || payload.call_id || payload.id)
      const steps = state.steps ??= []
      if (name && !steps.some(step => id ? step.id === id : step.name === name && !kind.includes('start'))) {
        steps.push({name,id})
        if (kind.includes('start')) {
          const result = toolCall(turn,name,payload.arguments ?? payload.args ?? payload.tool_args ?? payload.input ?? record(payload.function).arguments)
          turn.calls = result.calls
          if (result.alarm) turn.looped = true
          raise(agent,result.alarm)
        }
      }
    }
    queuePaint(sourceOf(agent))
    return
  }
  if (['message.complete','message.error','message.interrupted','session.interrupted'].includes(kind)) {
    const text = content(payload) || content(record(payload.message)) || state.partial
    const failure = payload.status === 'error' || payload.status === 'failed' || kind === 'message.error'
    const stopped = payload.status === 'interrupted' || kind.endsWith('.interrupted')
    if (!agent.working && (!text || text === agent.last) && !failure) return
    const stats = payload.usage ?? record(payload.message).usage ?? event.usage
    if (stats) {
      state.turn ??= {start:Date.now(),last:Date.now()}
      agent.working = false
      account(agent,record(stats))
    }
    const reason = str(payload.error) || str(record(payload.error).message) || str(payload.failure_reason) || (failure && text) || 'Hermes could not complete this turn.'
    ended(agent,text || '',failure ? reason : undefined,str(payload.provider || event.provider || record(stats).provider),stopped)
    if (participant) {
      state.complete?.(failure ? reason : text || '',failure || stopped)
      return
    }
    finish(agent,failure ? [text === reason ? '' : text,reason].filter(Boolean).join('\n\n') : text || (stopped ? 'Stopped.' : ''))
    return
  }
  if (kind === 'approval.cancelled' && Array.isArray(payload.request_ids)) {
    const cancelled = new Set(payload.request_ids)
    state.prompts = state.prompts?.filter(p => !cancelled.has(promptId(p)))
    refresh(agent)
    return
  }
  if (['approval.settled','clarify.settled','request.cancel','approval.cancelled','approval.resolved','approval.responded'].includes(kind))
    dismiss(agent,promptId(payload) || promptId(event))
}

onGateway(handleFrame).then(async () => {
  if (preview) {
    for (const machine of machines) await loadMachine(machine)
    const now = Date.now()
    const working = findAgent('local:eco')!, stuck = findAgent('demo@preview:tess')!
    begin(working,now-120000).last = now
    begin(stuck,now-720000)
    refresh(working)
    refresh(stuck)
    const sample:Turn = {start:now,last:now}
    for (let i=0;i<5;i++) {
      const result = toolCall(sample,'browser',{})
      sample.calls = result.calls
      raise(findAgent('local:piper')!,result.alarm)
    }
    const stock = findAgent('demo@preview:livestock')!
    ended(stock,stock.last)
    routines(findAgent('demo@preview:brief')!,[{next_run_at:new Date(now-86400000).setHours(8,30,0,0)}])
    connection(machineId(machines[2]),false,now-31000)
  } else for (const machine of machines) void loadMachine(machine)
}).catch(error => body.replaceChildren(el('p','muted',errorText(error))))

const pendingRows = new Set<Agent>()
function queuePaint(agent: Agent) {
  if (pendingRows.has(agent)) return
  pendingRows.add(agent)
  requestAnimationFrame(() => { pendingRows.delete(agent); refresh(agent) })
}

function finish(agent: Agent, text: string) {
  const state = thread(agent)
  const duration = state.started ? Math.max(1,Math.round((performance.now()-state.started)/1000)) : 0
  agent.working = false
  agent.unread = activeAgent !== agent.key
  agent.time = Date.now()/1000
  if (text) {
    agent.last = text
    state.history = [...(state.history || []), { role:'assistant', content:text, duration, tool_calls:state.steps }]
  } else {
    void ensureThread(agent,false,true).then(() => {
      const last = state.history?.at(-1)
      if (last) agent.last = content(last)
      refresh(agent)
    }).catch(error => {
      if (agent.key === activeAgent) {
        const status = body.querySelector('.composer-status')
        if (status) status.textContent = errorText(error)
      }
    })
  }
  state.turn = undefined
  state.partial = state.started = state.steps = undefined
  refresh(agent)
}

// Local clock only. No requests or session refreshes.
if (typeof document.addEventListener === 'function') window.setInterval(()=>{
  for (const id of down.keys()) connection(id,false)
  const active = new Set(agents.filter(a=>a.working || a.health.jobs?.length))
  for (const bot of participants.values()) if (bot.working) active.add(sourceOf(bot))
  for (const agent of active) updateRow(agent,true)
},5000)

startPaintings()
