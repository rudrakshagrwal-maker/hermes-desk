import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

import { isMac } from './platform'

export const machineLabels = ['Lappy','Hetzner Box','Mac mini'] as const
export type MachineLabel = typeof machineLabels[number]
export const localMachineLabel: MachineLabel = isMac ? 'Mac mini' : 'Lappy'
export const machineStorage: Record<MachineLabel, string> = {
  Lappy: 'desk.lappy', 'Hetzner Box': 'desk.ssh', 'Mac mini': 'desk.mac'
}

export type Machine = { ssh?: string; identity?: string; label?: MachineLabel }
const gatewayMachine = ({ ssh, identity }: Machine) => ({ ssh, identity })
export type Data = Record<string, unknown>
export const record = (value: unknown): Data =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Data : {}
export const list = (value: unknown): Data[] => Array.isArray(value) ? value.map(record) : []
export const str = (value: unknown, fallback = '') => typeof value === 'string' ? value : fallback
export const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : 0
export const machineId = (machine: Machine) => machine.ssh || 'local'
export function machineLabel({ssh, label}: Machine): MachineLabel {
  if (!ssh) return localMachineLabel
  if (label) return label
  const host = ssh.split('@').pop()!
  if (/(?:^|[.-])mac(?:[-_.]?mini)?(?:[.\d_-]|$)/i.test(host)) return 'Mac mini'
  return 'Hetzner Box'
}
export const preview = import.meta.env.DEV && !('__TAURI_INTERNALS__' in window) && new URLSearchParams(location.search).get('preview') === '1'

export function startPaintings() {
  const root = document.documentElement
  if (preview) {
    root?.style.setProperty('--painting','url("/preview-painting.jpg")')
    return
  }
  let previous: string | null = null
  let due = 0
  async function rotate() {
    if (document.hidden || Date.now() < due) return
    due = Date.now() + 3_600_000
    try {
      const next = await invoke<[string,string] | null>('next_painting',{previous})
      if (!next) {
        previous = null
        root.style.removeProperty('--painting')
        return
      }
      if (previous === next[0]) return
      const image = new Image()
      image.src = 'data:image/jpeg;base64,' + next[1]
      await image.decode()
      previous = next[0]
      root.style.setProperty('--painting','url("' + image.src + '")')
    } catch { /* Keep the gradient or the last decoded painting. */ }
    finally { window.setTimeout(rotate,Math.max(0,due-Date.now())) }
  }
  document.addEventListener('visibilitychange',rotate)
  void rotate()
}

export const rpc = (machine: Machine, method: string, params: Data = {}) =>
  preview ? fixture(method, params, machine) : invoke<Data>('rpc', { machine: gatewayMachine(machine), method, params })

export const rest = (machine: Machine, path: string, profile = 'default', method = 'GET', body?: Data, query: Record<string, string> = {}) =>
  preview ? fixture(path, { profile, ...body }, machine) : invoke<Data>('rest', {
    machine: gatewayMachine(machine), path, profile, method, body: body ?? null, query: Object.entries(query)
  })

export const answerClarification = (machine: Machine, request: string, answers: Data) =>
  preview ? Promise.resolve() : invoke('answer_clarification', { machine: gatewayMachine(machine), request, answers })

let demoEvent: (machine: string, frame: Data) => void
const runs = new Map<string,number[]>()
export async function onGateway(action: (machine: string, frame: Data) => void) {
  if (preview) demoEvent = action
  else await Promise.all([
    listen<{ machine: string; frame: Data }>('hermes-event', ({ payload }) => action(payload.machine, payload.frame)),
    listen<string>('hermes-disconnect', ({ payload }) => action(payload,{method:'disconnect'}))
  ])
}

const demoProfiles = [
  ['default','Hermes EA','none','The supplier draft is ready.'],
  ['piper','Piper','safure','I saved the replies for review.'],
  ['eco','EcoValley','ecovalley','Two deliveries are due today.'],
  ['tess','Tess','safure','The listing checks are complete.'],
  ['livestock','A2Z Livestock','a2z','OpenRouter rejected your API key'],
  ['brief','Mira','none','The morning brief is due.'],
  ['archive','Kit','none','Files are saved.']
].map(([name,display_name,company,preview],i) => ({
  name, display_name:name === 'piper' ? '' : display_name,
  description:["Executive Assistant","SAFURE's Comment Replies","Supplier Follow-ups","SAFURE's Listing Watch","Stock and Dispatch","Morning Brief","File Archive"][i],
  ui_meta: {'hermes-desk': {company}},
  canonical_session:{id:name,preview,last_active:Date.now()/1000-i*820}
}))
const demoMessages = [
  {role:'user',content:'What needs my attention this morning?'},
  {role:'assistant',content:'Two items are due today.\n\n- **EcoValley** needs a delivery date from the supplier.\n- **SAFURE** has three customer replies ready for review.',duration:21,tool_calls:[{name:'Read delivery schedule'},{name:'Check pending replies'}]},
  {role:'user',content:'Draft a follow-up for the supplier.'},
  {role:'assistant',content:'The supplier draft is ready.\n\nCan you confirm the dispatch date for our next silicone shipment and share the tracking number?',duration:8,tool_calls:[{name:'Read last order'},{name:'Draft follow-up'}]}
]
function fixture(action: string, params: Data, machine: Machine): Promise<Data> {
  let result: Data
  switch (action) {
    case 'prompt.submit': {
      const session_id = str(params.session_id)
      const events = [['message.start',{}],['tool.start',{name:'Read notes'}],
        ['message.delta',{text:'I checked **the notes**.'}],['message.delta',{text:' There are no new items.'}],['message.complete',{}]] as const
      runs.set(session_id,events.map(([type,payload],i) => window.setTimeout(() => {
        if (type === 'message.complete') runs.delete(session_id)
        demoEvent(machineId(machine),{params:{type,session_id,payload}})
      },i*650)))
      result = {}
      break
    }
    case 'session.interrupt':
      runs.get(str(params.session_id))?.forEach(id => clearTimeout(id))
      runs.delete(str(params.session_id))
      result = {}
      break
    case 'profiles.describe': result = {soul:'## Piper\n'}; break
    case 'profiles.list': result = { profiles: machineLabel(machine) === 'Mac mini' ? demoProfiles.slice(6) : machineLabel(machine) === 'Hetzner Box' ? demoProfiles.slice(3,6) : demoProfiles.slice(0,3) }; break
    case 'session.resume': result = {execution_generation:1,session_id:params.session_id,stored_session_id:params.session_id,
      messages:params.profile === 'default' ? demoMessages : [{role:'assistant',duration:5,content:demoProfiles.find(p=>p.name===params.profile)?.canonical_session.preview}]}; break
    case 'approval.pending': result = params.profile === 'default' && machineLabel(machine) === 'Lappy' ? { approvals: [{ request_id: 'preview-approval', command: 'Send this follow-up to the supplier?', session_id: 'default' }] } : {}; break
    case 'session.create': result = {session_id:params.request_id,stored_session_id:params.request_id}; break
    case 'mcp.servers.status': result = { servers: [{ name: 'google-workspace', status: 'connected', tools: 14 }, { name: 'chrome-devtools', status: 'disabled', tools: 0 }] }; break
    case '/api/status': result = { gateway_running: true, gateway_platforms: { telegram: { state: 'connected' } } }; break
    case '/api/env': result = { ANTHROPIC_API_KEY: { is_set: true, provider: 'anthropic' } }; break
    case '/api/cron/jobs': result = { jobs: [{ id: 'sample-routine', name: 'Morning brief', enabled: true, schedule_display: '08:30 daily', next_run_at: new Date().toISOString() }] }; break
    case '/api/config': result = { model: { default: 'claude-haiku', provider: 'anthropic' }, agent: { max_turns: 40 }, stt: { enabled: true }, browser: {}, mcp_servers: {} }; break
    case '/api/model/options': result = {model:'claude-haiku',provider:'anthropic',providers:[
      {provider:'anthropic', models:[{id:'claude-haiku',label:'Haiku'}, {id:'claude-sonnet',label:'Sonnet'}]},
      {provider:'Claude subscription',models:['Claude Sonnet','Claude Opus']},
      {provider:'Ollama Cloud',models:['qwen3','gemma3']},
      {provider:'OpenRouter',models:['deepseek/deepseek-v4-pro', ...['qwen','llama','gemma','mistral','phi','deepseek','gpt-oss','nemotron'].flatMap(name =>
        [3,7,14,32,70].map(size => name+'-'+size+'b'))]}
    ]}; break
    case '/api/model/info': result = { model: 'claude-haiku', provider: 'anthropic' }; break
    default: result = {}
  }
  return Promise.resolve(result)
}
