import { getCurrentWindow } from '@tauri-apps/api/window'
import { answerClarification, list, machineId, machineLabel, number, onGateway, preview, record, rest, rpc, str, type Data, type Machine } from './engine'
import { machineDialog, newAgent, renderConnections } from './forms'
import { createAssignment, occurrences, repeatFields, routineEditor } from './routines'
import { renderSettings } from './settings'
import { button, dialog, dot, el, errorText, field, input, orb, panel, picker } from './ui'
import { recordVoice } from './voice'
import './style.css'

interface Agent {
  key: string; machine: Machine; profile: string; title: string; company: string
  description: string; stored: string; last: string; time: number; unread: boolean; working: boolean
}
interface Thread { runtime?: string; history?: Data[]; prompts?: Data[]; inflight?: Promise<void>; started?: number; partial?: string }
interface Room { key: string; machine: Machine; id: string; name: string }
type Screen = 'Home' | 'Agents' | 'Connections' | 'Routines' | 'Settings' | 'Chat'

const app = document.querySelector<HTMLElement>('#app')!
const sidebar = el('aside', 'sidebar')
const roomList = el('section', 'room-list')
const machineTree = el('div', 'machine-tree')
const nav = el('nav')
const stage = el('main', 'stage')
const searchBox = input('Search agents and messages')
searchBox.setAttribute('aria-label', 'Search agents and messages')
const searchResults = el('section', 'search-results')
const titlebar = el('div', 'titlebar')
titlebar.setAttribute('data-tauri-drag-region', '')
const windowButtons = el('div', 'window-buttons')
if (!preview) {
  const window = getCurrentWindow()
  for (const [symbol, label, action] of [
    ['−', 'Minimize', () => window.minimize()], ['□', 'Maximize or restore', () => window.toggleMaximize()],
    ['×', 'Close', () => window.close()]
  ] as const) {
    const control = button(symbol, () => { void action().catch(() => {}) })
    control.setAttribute('aria-label', label)
    windowButtons.append(control)
  }
}
titlebar.append(windowButtons)
const masthead = el('div', 'masthead', 'Hermes Desk')
masthead.setAttribute('data-tauri-drag-region', '')
if (preview) masthead.append(el('small', '', 'Sample data'))
const settingsButton = button('Settings', () => render('Settings'), 'nav settings-link')
const sidebarScroll = el('div', 'sidebar-scroll')
sidebarScroll.append(searchResults, machineTree, roomList)
sidebar.append(masthead, searchBox, nav, sidebarScroll, settingsButton)
app.append(titlebar, sidebar, stage)

let machines: Machine[] = [{}]
const savedMachine = localStorage.getItem('desk.ssh')
if (savedMachine) machines.push({ ssh: savedMachine, identity: localStorage.getItem('desk.sshIdentity') || undefined })
if (preview && !savedMachine) machines.push({ ssh: 'demo@preview' })
let agents: Agent[] = []
let rooms: Room[] = []
const connected = new Set<string>()
const expanded = new Map<string, boolean>()
const openAgents: string[] = []
const threads = new Map<string, Thread>()
const boardTasks = new Map<string, Data[]>()
const routineCache = new Map<string, Data[]>()
const drafts = new Map<string, string>()
let activeAgent = ''
let activeRoom = ''
let current: Screen = 'Home'
let threadRefresh: (() => void) | undefined
let filterTimer: number | undefined
let filterVersion = 0

function thread(agent: Agent) {
  let value = threads.get(agent.key)
  if (!value) { value = {}; threads.set(agent.key, value) }
  return value
}
function findAgent(key: string) { return agents.find(agent => agent.key === key) }
function hydrate(machine: Machine, row: Data): Agent {
  const profile = str(row.name)
  const company = record(record(row.ui_meta)['hermes-desk'])
  const canonical = record(row.canonical_session)
  const latest = record(row.last_session)
  const key = machineId(machine) + ':' + profile
  const prior = findAgent(key)
  return {
    key, machine, profile, title: str(company.display_name) || str(row.display_name) || profile,
    company: str(company.company, profile.toLowerCase() === 'piper' ? 'safure' : 'none'),
    description: str(row.description) || str(row.title),
    stored: str(canonical.resolved_id) || str(canonical.id) || prior?.stored || '',
    last: str(canonical.preview) || str(latest.preview) || prior?.last || '',
    time: number(canonical.last_active) || number(latest.last_active) || prior?.time || 0,
    unread: prior?.unread || canonical.unread === true, working: prior?.working || canonical.running === true
  }
}

async function loadMachine(machine: Machine) {
  const scope = machineId(machine)
  try {
    const response = await rpc(machine, 'profiles.list', { include_sessions: true })
    const data = list(response.profiles).filter(row => str(row.name)).map(row => hydrate(machine, row))
    agents = [...agents.filter(agent => machineId(agent.machine) !== scope), ...data]
    connected.add(scope)
    redrawSidebar()
    if (current === 'Home' || current === 'Agents') render(current)
    void rpc(machine, 'groups.list').then(result => {
      rooms = [...rooms.filter(room => machineId(room.machine) !== scope), ...list(result.rooms)
        .filter(room => str(room.room_id)).map(room => ({
          key: scope + ':' + str(room.room_id), machine, id: str(room.room_id), name: str(room.name, 'Room')
        }))]
      redrawSidebar()
    }).catch(() => {})
    for (const agent of data) if (agent.stored) void loadApprovals(agent)
  } catch { connected.delete(scope); redrawSidebar() }
}
async function loadApprovals(agent: Agent) {
  try {
    const result = await rpc(agent.machine, 'approval.pending', { profile: agent.profile, session_id: agent.stored })
    thread(agent).prompts = list(result.approvals ?? result.pending)
    if (current === 'Home') render('Home')
  } catch { /* The snapshot will restore prompts when this thread opens. */ }
}

function taskState(task?: Data) {
  if (!task) return ''
  if (task.status === 'running') return 'Working'
  if (task.status === 'blocked' || task.status === 'review') return 'Waiting on RA'
  if (task.status === 'done') return 'Done'
  return 'Queued'
}
function tasksFor(agent: Agent) {
  return (boardTasks.get(machineId(agent.machine)) || []).filter(task => task.assignee === agent.profile)
    .sort((a, b) => number(b.created_at) - number(a.created_at))
}
function time(seconds: number) { return new Date(seconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }

function contact(agent: Agent) {
  const wrap = el('div', 'contact-wrap')
  const item = button('', () => openChat(agent), 'contact')
  item.dataset.selected = String(current === 'Chat' && activeAgent === agent.key)
  const status = el('div', 'contact-status')
  const task = tasksFor(agent)[0]
  status.append(el('strong', '', agent.title), el('small', '', agent.working ? 'Working' :
    task ? taskState(task) + ' / ' + str(task.title) : agent.last || agent.description || 'Open chat'))
  const meta = el('div', 'contact-meta')
  if (agent.time) meta.append(el('time', '', time(agent.time)))
  if (agent.working || agent.unread) meta.append(dot(agent.working ? 'working' : 'unread'))
  if (routineCache.get(agent.key)?.some(job => job.enabled !== false)) meta.append(el('small', '', '↻'))
  item.append(orb(agent.company), status, meta)
  const assign = button('+', () => assignmentDialog(agent), 'contact-action icon-button')
  assign.setAttribute('aria-label', 'Assign task to ' + agent.title)
  wrap.append(item, assign)
  return wrap
}

function redrawSidebar() {
  const query = searchBox.value.trim().toLowerCase()
  nav.replaceChildren(...(['Home', 'Agents', 'Connections', 'Routines'] as const).map((screen, index) => {
    const item = button(['⌂', '◎', '↗', '▦'][index] + '  ' + screen, () => render(screen), 'nav')
    item.dataset.selected = String(current === screen)
    if (current === screen) item.setAttribute('aria-current', 'page')
    return item
  }))
  settingsButton.dataset.selected = String(current === 'Settings')
  const pinned = agents.find(agent => !agent.machine.ssh && agent.profile === 'default')
  machineTree.replaceChildren()
  if (!query && pinned) machineTree.append(contact(pinned))
  machineTree.append(el('h2', 'section-label', 'Machines'))
  for (const machine of machines) {
    const id = machineId(machine)
    const shown = agents.filter(agent => machineId(agent.machine) === id &&
      (!query ? agent !== pinned : [agent.title, agent.description, agent.last].some(value => value.toLowerCase().includes(query))))
    if (query && !shown.length) continue
    const group = el('details', 'machine')
    group.open = expanded.get(id) ?? true
    group.addEventListener('toggle', () => expanded.set(id, group.open))
    const summary = el('summary', 'row')
    summary.append(dot(connected.has(id) ? 'connected' : 'offline'), el('span', '', machineLabel(machine)))
    const add = button('+', () => newAgent(machines, machine, () => void loadMachine(machine)), 'icon-button')
    add.setAttribute('aria-label', 'New agent on ' + machineLabel(machine))
    summary.append(add)
    group.append(summary, ...shown.map(contact))
    machineTree.append(group)
  }
  const header = el('div', 'row section-label', 'Rooms')
  const add = button('+', showNewRoom, 'icon-button')
  add.setAttribute('aria-label', 'New room')
  header.append(add)
  roomList.replaceChildren(header, ...rooms.filter(room => room.name.toLowerCase().includes(query))
    .map(room => button(room.name, () => openRoom(room), 'room-row')))
}

function render(view: Screen) {
  current = view
  threadRefresh = undefined
  redrawSidebar()
  if (view === 'Chat') {
    const selected = findAgent(activeAgent)
    const room = rooms.find(item => item.key === activeRoom)
    if (selected) { showChat(selected); return }
    if (room) { showRoom(room); return }
  }
  const add = view === 'Agents' ? button('+ New agent', () => newAgent(machines, machines[0], () => {
    for (const machine of machines) void loadMachine(machine)
  }), 'primary') : view === 'Connections' ? button('+ Computer', connectComputer) :
    view === 'Home' ? button('Assign', chooseAssignment) : undefined
  const { section, body } = panel(view, add)
  stage.replaceChildren(section)
  if (view === 'Home') {
    const target = el('div', 'narrow')
    target.append(el('h2', '', 'Needs you'))
    const count = agents.reduce((sum, agent) => sum + (thread(agent).prompts?.length || 0), 0)
    target.append(el('p', 'muted', count ? count + ' decisions waiting' : 'No decisions waiting.'))
    for (const agent of agents) for (const prompt of thread(agent).prompts || []) target.append(approvalCard(agent, prompt))
    body.append(target)
  }
  if (view === 'Agents') {
    const target = el('div', 'narrow')
    for (const agent of agents) {
      const row = el('div', 'agent-row row')
      row.append(orb(agent.company), el('strong', '', agent.title),
        el('small', '', agent.description || machineLabel(agent.machine)),
        button('Chat', () => openChat(agent)), button('Assign', () => assignmentDialog(agent)))
      target.append(row)
    }
    if (!agents.length) target.append(el('p', 'muted', 'No connected agents.'), button('Connections', () => render('Connections')))
    body.append(target)
  }
  if (view === 'Connections') void renderConnections(body, machines, () => render('Settings'))
  if (view === 'Routines') void showCalendar(body)
  if (view === 'Settings') void renderSettings(body, machines, setPainted)
}

function connectComputer() {
  machineDialog(machine => {
    machines = [{}, machine]
    localStorage.setItem('desk.ssh', machine.ssh!)
    localStorage.setItem('desk.sshIdentity', machine.identity || '')
    void loadMachine(machine)
    render('Connections')
  })
}
function setPainted(painted: boolean) {
  app.dataset.painted = String(painted)
  localStorage.setItem('desk.painted', String(painted))
}
function content(value: Data) {
  return str(value.content) || str(value.text) || list(value.content).map(part => str(part.text)).filter(Boolean).join('\n')
}

function openChat(agent: Agent) {
  activeAgent = agent.key
  activeRoom = ''
  if (!openAgents.includes(agent.key)) openAgents.push(agent.key)
  agent.unread = false
  render('Chat')
}
function openRoom(room: Room) { activeRoom = room.key; activeAgent = ''; render('Chat') }

async function ensureThread(agent: Agent, create = false, refresh = false) {
  const state = thread(agent)
  if (state.inflight) return state.inflight
  if (!refresh && state.runtime) return
  if (!agent.stored && !create) { state.history ??= []; return }
  state.inflight = (async () => {
    const args = { profile: agent.profile }
    const snapshot = agent.stored
      ? await rpc(agent.machine, 'session.resume', { ...args, session_id: agent.stored })
      : await rpc(agent.machine, 'session.create', { ...args, source: 'gui', title: 'Bot Chat',
          hidden: true, follow_profile_config: true, request_id: crypto.randomUUID() })
    state.runtime = str(snapshot.session_id, state.runtime)
    agent.stored = str(snapshot.stored_session_id, agent.stored)
    if (Array.isArray(snapshot.messages)) state.history = list(snapshot.messages)
    state.prompts = [
      ...list(snapshot.prompts).filter(prompt => prompt.kind !== 'clarify'),
      ...list(snapshot.open_requests).filter(request => request.method === 'clarify')
        .map(request => ({ ...record(request.params), kind: 'clarify', request_id: request.id }))
    ]
    agent.working = snapshot.running === true
    if (!state.runtime && !preview) throw new Error('Hermes did not return a thread.')
  })()
  try { await state.inflight } finally { state.inflight = undefined }
}
async function getRoutines(agent: Agent, refresh = false) {
  if (routineCache.has(agent.key) && !refresh) return routineCache.get(agent.key)!
  const data: unknown = await rest(agent.machine, '/api/cron/jobs', agent.profile)
  const jobs = list(Array.isArray(data) ? data : record(data).jobs)
  routineCache.set(agent.key, jobs)
  redrawSidebar()
  return jobs
}
async function loadBoard(machine: Machine, refresh = false) {
  const id = machineId(machine)
  if (boardTasks.has(id) && !refresh) return
  try {
    const result = await rest(machine, '/api/plugins/kanban/board')
    boardTasks.set(id, list(result.columns).flatMap(column => list(column.tasks)))
    redrawSidebar()
    threadRefresh?.()
  } catch { /* The board plugin is optional on a Hermes host. */ }
}

function approvalCard(agent: Agent, data: Data) {
  const card = el('div', 'card approval')
  card.append(el('strong', '', agent.title), el('p', '', str(data.question || data.description || data.command, 'A decision is waiting.')))
  const actions = el('div', 'row actions')
  const error = el('small', 'muted')
  async function answer(choice: string) {
    const id = str(data.prompt_id ?? data.request_id ?? data.id)
    if (!id) { error.textContent = 'Hermes did not include a request ID.'; return }
    actions.inert = true
    try {
      await ensureThread(agent)
      const session = thread(agent).runtime || str(data.session_id) || agent.stored
      await rpc(agent.machine, 'approval.respond', { profile: agent.profile, session_id: session, prompt_id: id, choice })
      const state = thread(agent)
      state.prompts = (state.prompts || []).filter(prompt => str(prompt.prompt_id ?? prompt.request_id ?? prompt.id) !== id)
      card.remove()
      if (current === 'Home') render('Home')
    } catch (failure) { error.textContent = errorText(failure) }
    finally { actions.inert = false }
  }
  if (data.kind === 'clarify') {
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
        thread(agent).prompts = (thread(agent).prompts || []).filter(prompt => prompt !== data)
        card.remove()
        if (current === 'Home') render('Home')
      } catch (failure) { error.textContent = errorText(failure) }
      finally { actions.inert = false }
    }, 'primary'))
    else actions.append(button('Open chat', () => openChat(agent)))
  } else actions.append(button('Allow', () => void answer('once'), 'primary'), button('Deny', () => void answer('deny')))
  card.append(actions, error)
  return card
}

function chooseAssignment() {
  if (!agents.length) { render('Agents'); return }
  let selected = agents[0]
  const choose = picker('Agent', agents.map(agent => [agent.key, agent.title]), selected.key, key => {
    selected = findAgent(key) || selected
  })
  const root = dialog('Assign a task', [field('Agent', choose), button('Continue', () => {
    root.close(); assignmentDialog(selected)
  }, 'primary')])
}

function assignmentDialog(agent: Agent, initial = '') {
  const text = el('textarea')
  text.value = initial
  text.placeholder = 'What should this agent do?'
  const repeat = repeatFields()
  const status = el('p', 'muted')
  const key = crypto.randomUUID()
  const assign = button('Assign', async () => {
    const prompt = text.value.trim()
    if (!prompt) { status.textContent = 'Enter a task.'; return }
    assign.disabled = true
    try {
      const schedule = repeat.rule()
      const result = await createAssignment(agent.machine, agent.profile, prompt, schedule, key)
      if (schedule) void getRoutines(agent, true)
      else {
        const task = record(result.task)
        const id = machineId(agent.machine)
        if (task.id) boardTasks.set(id, [task, ...(boardTasks.get(id) || [])])
        void loadBoard(agent.machine, true)
      }
      if (result.warning) {
        status.textContent = 'Task queued. Hermes reports that its dispatcher is unavailable.'
        return
      }
      root.close()
      openChat(agent)
    } catch (error) { status.textContent = errorText(error) }
    finally { assign.disabled = status.textContent.startsWith('Task queued.') }
  }, 'primary')
  const root = dialog('Assign to ' + agent.title, [field('Task', text), repeat.root, status, assign])
}

function messageLine(agent: Agent, value: Data) {
  const user = value.role === 'user'
  const failed = value.display_kind === 'failed_turn'
  const row = el('article', 'message ' + (user ? 'user' : failed ? 'failed' : 'agent'))
  if (!user && !failed) row.append(orb(agent.company))
  const body = el('div', 'message-content')
  const duration = number(value.duration ?? value.duration_s ?? record(value.display_metadata).duration_s)
  if (!user && duration > 0) {
    const details = el('details', 'worked')
    details.append(el('summary', '', 'Worked for ' + Math.round(duration) + 's'))
    details.append(el('small', '', list(value.tool_calls).map(row => str(row.name)).filter(Boolean).join(', ') || 'Turn completed'))
    body.append(details)
  }
  body.append(el('p', '', failed ? 'Hermes didn’t process this message.' : content(value)))
  row.append(body)
  return row
}

function showChat(agent: Agent) {
  const { section, body } = panel('Chat')
  const header = section.querySelector('header')!
  header.className = 'pane-tabstrip'
  header.replaceChildren(...openAgents.map(findAgent).filter((item): item is Agent => Boolean(item)).map(item => {
    const pill = el('div', 'tab row')
    pill.dataset.selected = String(agent.key === item.key)
    const select = button(item.title, () => openChat(item))
    select.prepend(orb(item.company))
    const close = button('×', () => {
      const index = openAgents.indexOf(item.key)
      openAgents.splice(index, 1)
      const next = findAgent(openAgents[Math.min(index, openAgents.length - 1)])
      if (activeAgent === item.key && next) openChat(next)
      else if (activeAgent === item.key) render('Agents')
      else render('Chat')
    }, 'tab-close')
    close.setAttribute('aria-label', 'Close ' + item.title)
    pill.append(select, close)
    return pill
  }))
  body.className = 'chat-body'
  const messages = el('div', 'messages')
  const conversation = el('div', 'conversation')
  conversation.append(messages)
  const controls = el('div', 'composer')
  const text = el('textarea')
  text.setAttribute('aria-label', 'Message ' + agent.title)
  text.placeholder = 'Message ' + agent.title
  text.value = drafts.get(agent.key) || ''
  text.addEventListener('input', () => drafts.set(agent.key, text.value))
  const status = el('p', 'composer-status muted')
  let effort = ''
  let model = ''
  let provider = ''
  let attachment: File | undefined
  const filePicker = el('input')
  filePicker.type = 'file'
  filePicker.accept = 'image/png,image/jpeg,image/webp'
  filePicker.hidden = true
  const attach = button('+', () => filePicker.click())
  attach.setAttribute('aria-label', 'Attach image')
  filePicker.addEventListener('change', () => {
    const file = filePicker.files?.[0]
    if (file && file.size <= 5 * 1024 * 1024) {
      attachment = file
      status.textContent = 'Attached ' + file.name
    } else if (file) status.textContent = 'Choose an image under 5 MB.'
    filePicker.value = ''
  })
  const modelMenu = button('Model', async () => {
    try {
      const info = await rest(agent.machine, '/api/model/info', agent.profile)
      const control = input('Model ID', model || str(info.model))
      provider = str(info.provider)
      const choice = dialog('Model for the next message', [field('Model ID', control),
        el('small', 'muted', str(info.provider)), button('Use model', () => {
          model = control.value.trim(); modelMenu.textContent = model || 'Model'; choice.close()
        }, 'primary')])
    } catch (error) { status.textContent = errorText(error) }
  })
  const state = thread(agent)
  const composeRow = el('div', 'row composer-actions')
  const updateMessages = () => {
    if (!messages.isConnected) return
    const previousBottom = conversation.scrollHeight - conversation.scrollTop - conversation.clientHeight < 100
    const shown = (state.history || []).filter(message => ['assistant', 'user'].includes(str(message.role)) || message.display_kind === 'failed_turn')
      .filter(message => Boolean(content(message)) || message.display_kind === 'failed_turn')
    messages.replaceChildren(...shown.map((message, index) => {
      const row = messageLine(agent, message)
      if (message.display_kind === 'failed_turn' && index === shown.length - 1) {
        const last = shown.slice(0, index).reverse().find(item => item.role === 'user')
        if (last) row.append(button('Retry', () => { text.value = content(last); text.focus() }))
      }
      return row
    }))
    for (const prompt of state.prompts || []) messages.append(approvalCard(agent, prompt))
    for (const task of tasksFor(agent)) {
      const card = el('div', 'card task')
      card.append(el('strong', '', str(task.title)), el('small', '', taskState(task)))
      if (task.latest_summary) card.append(el('p', '', str(task.latest_summary)))
      messages.append(card)
    }
    for (const routine of routineCache.get(agent.key) ?? []) {
      if (String(routine.deliver).startsWith('bot-chat')) {
        messages.append(button('↻ ' + str(routine.name, 'Routine'), () =>
          routineEditor(agent.machine, agent.profile, routine, () => { void getRoutines(agent, true).then(updateMessages) }), 'routine-link'))
      }
    }
    if (agent.working) {
      const streaming = el('p', 'live-message', state.partial || '')
      streaming.dataset.liveMessage = ''
      messages.append(streaming)
      const working = el('div', 'working-label row')
      working.append(dot('working'), el('span', '', agent.title + ' is working'))
      messages.append(working)
    }
    if (previousBottom) conversation.scrollTop = conversation.scrollHeight
  }
  threadRefresh = updateMessages
  const send = button('Send', async () => {
    const prompt = text.value.trim()
    if (!prompt || send.disabled) return
    send.disabled = true
    status.textContent = ''
    try {
      await ensureThread(agent, true)
      let modelOverride: Data = {}
      if (model || effort) {
        const info = model ? {} : await rest(agent.machine, '/api/model/info', agent.profile)
        const selected = model || str(info.model)
        if (!selected) throw new Error('Select a model before changing the effort.')
        modelOverride = { model_override: { model: selected, provider: provider || str(info.provider) || undefined,
          reasoning: effort || undefined } }
      }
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
        attachment = undefined
      }
      const result = await rpc(agent.machine, 'prompt.submit', {
        profile: agent.profile, session_id: state.runtime || 'preview', text: prompt,
        submission_id: crypto.randomUUID(), queued: true, surface: 'desktop',
        ...modelOverride
      })
      state.history = [...(state.history || []), { role: 'user', content: prompt }]
      text.value = ''
      drafts.delete(agent.key)
      agent.working = true
      agent.last = prompt
      agent.time = Date.now() / 1000
      status.textContent = result.status === 'queued' ? 'Queued' : ''
      updateMessages()
      redrawSidebar()
    } catch (error) { status.textContent = errorText(error) }
    finally { send.disabled = false }
  }, 'primary')
  const voice = button('Mic', () => {}, 'mic')
  voice.setAttribute('aria-label', 'Hold to talk')
  let stopVoice: Promise<() => Promise<string>> | undefined
  const startVoice = () => {
    if (stopVoice) return
    voice.dataset.recording = 'true'
    stopVoice = recordVoice(agent.machine, agent.profile)
    void stopVoice.catch(error => { status.textContent = errorText(error) })
  }
  const finishVoice = async () => {
    const stopping = stopVoice
    if (!stopping) return
    stopVoice = undefined
    delete voice.dataset.recording
    try {
      const transcript = await (await stopping)()
      text.value = [text.value.trim(), transcript].filter(Boolean).join(' ')
      if (text.value) drafts.set(agent.key, text.value)
      text.focus()
    } catch (error) { status.textContent = errorText(error) }
  }
  voice.addEventListener('pointerdown', event => { voice.setPointerCapture(event.pointerId); startVoice() })
  voice.addEventListener('pointerup', () => void finishVoice())
  voice.addEventListener('pointercancel', () => void finishVoice())
  voice.addEventListener('keydown', event => { if (event.code === 'Space') { event.preventDefault(); startVoice() } })
  voice.addEventListener('keyup', event => { if (event.code === 'Space') void finishVoice() })
  text.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
    event.preventDefault()
    if (event.ctrlKey || event.metaKey) assignmentDialog(agent, text.value)
    else send.click()
  })
  composeRow.append(attach, filePicker, button('Repeat', () => assignmentDialog(agent, text.value)), modelMenu,
    picker('Effort', [['', 'Default effort'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], effort, next => { effort = next }),
    voice, button('Assign', () => assignmentDialog(agent, text.value)), send)
  controls.append(text, composeRow, status)
  body.append(conversation, controls)
  stage.replaceChildren(section)
  updateMessages()
  if (!state.history && agent.stored) status.textContent = 'Opening chat...'
  void ensureThread(agent).then(() => { if (status.textContent === 'Opening chat...') status.textContent = ''; updateMessages() })
    .catch(error => { status.textContent = errorText(error); status.append(button('Retry', () => render('Chat'))) })
  void loadBoard(agent.machine)
  void getRoutines(agent).then(updateMessages).catch(() => {})
}

function showNewRoom() {
  let machine = machines[0]
  const name = input('Room name')
  const members = el('fieldset')
  const status = el('p', 'muted')
  const refresh = () => {
    members.replaceChildren(el('legend', '', 'Agents'))
    for (const agent of agents.filter(agent => machineId(agent.machine) === machineId(machine))) {
      const check = el('input')
      check.type = 'checkbox'
      check.value = agent.profile
      members.append(field(agent.title, check))
    }
  }
  const create = button('Create room', async () => {
    const names = [...members.querySelectorAll<HTMLInputElement>('input:checked')].map(item => item.value)
    if (names.length < 2 || !name.value.trim()) { status.textContent = 'Name the room and pick at least two agents.'; return }
    create.disabled = true
    try {
      const id = crypto.randomUUID()
      const result = await rpc(machine, 'groups.create', { room_id: id, name: name.value.trim(),
        members: names.map(profile => ({ profile, member_id: profile })) })
      const room = { id: str(record(result.room).room_id, id), name: name.value.trim(), machine, key: machineId(machine) + ':' + id }
      rooms.push(room)
      root.close()
      openRoom(room)
    } catch (error) { status.textContent = errorText(error) }
    finally { create.disabled = false }
  }, 'primary')
  const choice = picker('Computer', machines.map(item => [machineId(item), machineLabel(item)]), machineId(machine), key => {
    machine = machines.find(item => machineId(item) === key) || machines[0]; refresh()
  })
  refresh()
  const root = dialog('New room', [field('Name', name), field('Computer', choice), members, status, create])
}

function showRoom(room: Room) {
  const { section, body } = panel(room.name)
  const log = el('div', 'messages narrow')
  const status = el('p', 'muted')
  const text = el('textarea')
  text.placeholder = 'Message ' + room.name
  const read = async () => {
    try {
      const result = await rpc(room.machine, 'groups.log', { room_id: room.id, limit: 100 })
      log.replaceChildren(...list(result.events).filter(event => str(event.kind).startsWith('message.')).map(event => {
        const row = el('article', 'card')
        row.append(el('strong', '', str(record(event.actor).display_name, str(event.kind) === 'message.user' ? 'You' : 'Agent')),
          el('p', '', content(record(event.payload))))
        return row
      }))
    } catch (error) { status.textContent = errorText(error) }
  }
  threadRefresh = () => void read()
  const send = button('Send', async () => {
    if (!text.value.trim()) return
    send.disabled = true
    try {
      await rpc(room.machine, 'groups.send', { room_id: room.id, event_id: crypto.randomUUID(), payload: { text: text.value.trim() } })
      text.value = ''
      void read()
    } catch (error) { status.textContent = errorText(error) }
    finally { send.disabled = false }
  }, 'primary')
  const composer = el('div', 'composer room-composer')
  composer.append(text, send, status)
  body.append(log, composer)
  stage.replaceChildren(section)
  void read()
}

async function showCalendar(body: HTMLElement) {
  const results = await Promise.all(agents.map(async agent => ({ agent, jobs: await getRoutines(agent, true).catch(() => []) })))
  if (!body.isConnected) return
  const week = el('div', 'calendar')
  const now = new Date()
  const start = new Date(now)
  start.setDate(now.getDate() - (now.getDay() + 6) % 7)
  start.setHours(0, 0, 0, 0)
  const end = new Date(start)
  end.setDate(start.getDate() + 7)
  for (let day = 0; day < 7; day++) {
    const date = new Date(start)
    date.setDate(start.getDate() + day)
    const column = el('section', 'card day')
    column.append(el('h3', '', date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })))
    for (const { agent, jobs } of results) for (const job of jobs) {
      for (const next of occurrences(job, start, end)) {
        if (next.toDateString() !== date.toDateString()) continue
        column.append(button(time(next.getTime() / 1000) + '  ' + str(job.name, agent.title), () =>
          routineEditor(agent.machine, agent.profile, job, () => render('Routines')), 'routine-block'))
      }
    }
    week.append(column)
  }
  body.append(el('h2', '', 'This week'), week)
  const editable = results.flatMap(({ agent, jobs }) => jobs.map(job => ({ agent, job })))
  if (editable.length) {
    const all = el('section', 'narrow')
    all.append(el('h2', '', 'All routines'))
    for (const { agent, job } of editable) all.append(button(agent.title + ' / ' + str(job.name), () =>
      routineEditor(agent.machine, agent.profile, job, () => render('Routines')), 'routine-link'))
    body.append(all)
  }
}

searchBox.addEventListener('input', () => {
  redrawSidebar()
  window.clearTimeout(filterTimer)
  const query = searchBox.value.trim()
  const ticket = ++filterVersion
  searchResults.replaceChildren()
  if (query.length < 2) return
  filterTimer = window.setTimeout(async () => {
    const matches = await Promise.all(agents.map(async agent => {
      const result = await rest(agent.machine, '/api/sessions/search', agent.profile, 'GET', undefined, { q: query }).catch(() => ({} as Data))
      return { agent, rows: list(result.results ?? result.matches ?? result.sessions) }
    }))
    if (ticket !== filterVersion) return
    for (const { agent, rows } of matches) for (const result of rows.slice(0, 2)) {
      const title = str(result.snippet) || str(result.title, 'Matching message')
      searchResults.append(button(agent.title + ' / ' + title, () => {
        const stored = str(result.session_id || result.id)
        if (stored && stored !== agent.stored) {
          dialog('Past message from ' + agent.title, [el('p', '', title), button('Open current thread', () => openChat(agent))])
        } else openChat(agent)
      }, 'search-result'))
    }
  }, 300)
})

onGateway((machine, frame) => {
  const event = record(frame.params)
  const kind = str(event.type) || str(frame.method)
  const payload = record(event.payload ?? event.data ?? frame.params)
  if (/^groups?\./.test(kind) || kind.startsWith('room.')) {
    if (activeRoom) threadRefresh?.()
    return
  }
  const sessionId = str(event.session_id || payload.session_id)
  const agent = agents.find(item => machineId(item.machine) === machine && sessionId &&
    (item.stored === sessionId || thread(item).runtime === sessionId))
  if (!agent) return
  const state = thread(agent)
  if (kind === 'clarify' && str(frame.id)) {
    state.prompts = [...(state.prompts || []).filter(prompt => prompt.request_id !== frame.id),
      { ...payload, kind: 'clarify', request_id: frame.id }]
    if (current === 'Home') render('Home')
  }
  if (kind.includes('approval.request')) {
    const id = str(payload.prompt_id ?? payload.request_id)
    if (!(state.prompts || []).some(prompt => str(prompt.prompt_id ?? prompt.request_id) === id)) {
      state.prompts = [...(state.prompts || []), payload]
    }
    if (current === 'Home') render('Home')
  }
  if (kind === 'message.start') {
    agent.working = true
    state.started = performance.now()
    state.partial = ''
  }
  if (kind === 'message.delta') {
    const chunk = str(payload.text)
    if (!chunk) return
    state.partial = (state.partial || '') + chunk
    if (activeAgent === agent.key) {
      const streaming = stage.querySelector('[data-live-message]')
      if (streaming) streaming.textContent = state.partial
    }
    return
  }
  if (kind === 'message.complete') {
    const elapsed = state.started ? (performance.now() - state.started) / 1000 : 0
    state.started = undefined
    state.partial = ''
    agent.working = false
    agent.unread = activeAgent !== agent.key
    refreshSettledThread(agent, elapsed)
  }
  if (kind === 'approval.cancelled') {
    const id = str(payload.prompt_id || payload.request_id)
    state.prompts = (state.prompts || []).filter(prompt => str(prompt.prompt_id || prompt.request_id) !== id)
    if (current === 'Home') render('Home')
  }
  if (activeAgent === agent.key) threadRefresh?.()
  redrawSidebar()
})

function refreshSettledThread(agent: Agent, elapsed: number) {
  void ensureThread(agent, false, true).then(() => {
    const state = thread(agent)
    const last = state.history?.at(-1)
    if (last) {
      agent.last = content(last)
      if (last.role === 'assistant' && elapsed > 0) last.duration_s = elapsed
    }
    agent.time = Date.now() / 1000
    redrawSidebar()
    if (activeAgent === agent.key) threadRefresh?.()
  }).catch(() => {})
}

setPainted(localStorage.getItem('desk.painted') === 'true')
render('Home')
for (const machine of machines) void loadMachine(machine)
