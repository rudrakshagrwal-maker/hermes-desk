import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

export type Machine = { ssh?: string; identity?: string }
export type Data = Record<string, unknown>
export const record = (value: unknown): Data =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Data : {}
export const list = (value: unknown): Data[] => Array.isArray(value) ? value.map(record) : []
export const str = (value: unknown, fallback = '') => typeof value === 'string' ? value : fallback
export const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : 0
export const machineId = (machine: Machine) => machine.ssh || 'local'
export const machineLabel = (machine: Machine) => machine.ssh ? 'Hetzner box' : 'This laptop'
export const preview = import.meta.env.DEV && new URLSearchParams(location.search).get('preview') === '1'

export const rpc = (machine: Machine, method: string, params: Data = {}) =>
  preview ? fixture(method, params, machine) : invoke<Data>('rpc', { machine, method, params })

export const rest = (machine: Machine, path: string, profile = 'default', method = 'GET', body?: Data, query: Record<string, string> = {}) =>
  preview ? fixture(path, { profile, ...body }, machine) : invoke<Data>('rest', {
    machine, path, profile, method, body: body ?? null, query: Object.entries(query)
  })

export const answerClarification = (machine: Machine, request: string, answers: Data) =>
  preview ? Promise.resolve() : invoke('answer_clarification', { machine, request, answers })

export function onGateway(action: (machine: string, frame: Data) => void) {
  if (!preview) void listen<{ machine: string; frame: Data }>('hermes-event', ({ payload }) => action(payload.machine, payload.frame))
}

const demoProfiles = [
  { name: 'default', display_name: 'Hermes EA', canonical_session: { id: 'preview', preview: 'I grouped the decisions that need you.' } },
  { name: 'piper', display_name: 'Piper', canonical_session: { id: 'preview', preview: 'Drafts ready for review.' } },
  { name: 'tess', display_name: 'Tess', canonical_session: { id: 'preview', preview: 'The listing checks are complete.' } },
  { name: 'eco', display_name: 'EcoValley', ui_meta: { 'hermes-desk': { company: 'ecovalley' } } }
]
const demoMessages = [
  { role: 'user', content: 'Can you check what needs my attention this morning?' },
  { role: 'assistant', content: 'I found two decisions for you. I put the supplier follow-up and the product link review on Home.', duration: 12 },
  { role: 'user', content: 'Keep the other items moving.' },
  { role: 'assistant', content: 'I’ll continue the checks and put the results here.' }
]
function fixture(action: string, params: Data, machine: Machine): Promise<Data> {
  let result: Data
  switch (action) {
    case 'profiles.list': result = { profiles: machine.ssh ? demoProfiles :
      demoProfiles.filter(profile => profile.name === 'default') }; break
    case 'session.resume': result = { session_id: 'preview', stored_session_id: 'preview', messages: demoMessages }; break
    case 'approval.pending': result = params.profile === 'default' && !machine.ssh ? { pending: [{ id: 'preview-approval', command: 'Prepare the supplier follow-up', session_id: 'preview' }] } : {}; break
    case 'groups.list': result = { rooms: machine.ssh ? [{ room_id: 'sample-room', name: 'Company leads' }] : [] }; break
    case 'groups.log': result = { events: [] }; break
    case 'mcp.servers.status': result = { servers: [{ name: 'google-workspace', status: 'connected', tools: 14 }, { name: 'chrome-devtools', status: 'disabled', tools: 0 }] }; break
    case '/api/status': result = { gateway_running: true, gateway_platforms: { telegram: { state: 'connected' } } }; break
    case '/api/env': result = { ANTHROPIC_API_KEY: { is_set: true, provider: 'anthropic' } }; break
    case '/api/cron/jobs': result = { jobs: [{ id: 'sample-routine', name: 'Morning brief', enabled: true, schedule_display: '08:30 daily', next_run_at: new Date().toISOString() }] }; break
    case '/api/config': result = { model: { default: 'claude-haiku', provider: 'anthropic' }, agent: { max_turns: 40 }, stt: { enabled: true }, browser: {}, mcp_servers: {} }; break
    case '/api/model/info': result = { model: 'claude-haiku', provider: 'anthropic' }; break
    default: result = {}
  }
  return Promise.resolve(result)
}
