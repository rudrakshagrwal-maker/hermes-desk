import { conflict } from './main'
import { modelPicker } from './models'
import { localMachineLabel, machineId, machineLabel, machineLabels, list, record, rest, rpc, str, type Data, type Machine } from './engine'
import { button, dialog, dot, el, errorText, field, input, picker } from './ui'
import { createAssignment, repeatFields } from './routines'

export function machineDialog(connected: (machine: Machine) => void) {
  const address = input('user@host')
  const identity = input('Use OpenSSH defaults')
  const remoteLabels = machineLabels.filter(name => name !== localMachineLabel)
  const destination = picker('Computer', remoteLabels.map(name => [name,name]), '', () => {})
  const hint = el('p', 'muted', 'Use the SSH address from your saved Hermes connection. The host must already be trusted by OpenSSH.')
  const save = button('Connect', async () => {
    save.disabled = true
    try {
      const ssh = address.value.trim()
      if (!ssh) return
      const label = remoteLabels.find(name => name === destination.value)
      if (!label) { hint.textContent = 'Choose which computer to connect.'; return }
      const machine = { ssh, label, identity: identity.value.trim() || undefined }
      await rpc(machine, 'profiles.list', { include_sessions: false })
      connected(machine)
      root.close()
    } catch (error) { hint.textContent = errorText(error) }
    finally { save.disabled = false }
  }, 'primary')
  const root = dialog('Connect a computer', [field('Computer', destination), field('SSH address', address), field('Key filename in .ssh (optional)', identity), hint, save])
}

export function newAgent(machines: Machine[], initial: Machine, done: () => void) {
  let machine = initial
  let company = 'none'
  let created = ''
  const name = input('Listing monitor')
  const job = input('Check listings and report changes')
  const model = modelPicker()
  void model.load(machine)
  const routine = repeatFields()
  const status = el('p', 'muted')
  const create = button('Create agent', async () => {
    const display = name.value.trim()
    if (!created && conflict(display)) { status.textContent = conflict(display); return }
    const slug = display.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    if (!slug || !job.value.trim()) { status.textContent = 'Enter a name and a job.'; return }
    create.disabled = true
    try {
      const schedule = routine.rule()
      if (!created) {
        const result = await rpc(machine, 'profiles.create', {
          name: slug, clone_from: 'default', share_auth: true, description: job.value.trim(),
          soul: '## ' + display + '\n\nYour job: ' + job.value.trim() + '\n',
          ...model.selected()
        })
        created = str(result.name, slug)
        name.readOnly = true
        machinePicker.inert = true
      }
      const result = await rpc(machine, 'profiles.configure', {
        name: created, ui_meta: { 'hermes-desk': { company, display_name: display } }
      })
      if (result.ok === false) throw new Error('The profile exists. Its appearance settings still need to be saved.')
      if (schedule) await createAssignment(machine, created, job.value.trim(), schedule, '')
      root.close()
      done()
    } catch (error) { status.textContent = errorText(error); if (created) create.textContent = 'Finish setup' }
    finally { create.disabled = false }
  }, 'primary')
  const machinePicker = picker('Machine', machines.map(item => [machineId(item), machineLabel(item)]), machineId(machine), id => {
    machine = machines.find(item => machineId(item) === id) || initial
    void model.load(machine)
  })
  const root = dialog('New agent', [
    field('Name', name), field('Job', job), field('Machine', machinePicker),
    field('Company', picker('Company', [['none', 'None'], ['safure', 'SAFURE'], ['ecovalley', 'EcoValley'], ['a2z', 'A2Z']], company, value => { company = value })),
    field('Model', model.menu), el('details', 'optional-routine'), status, create
  ])
  const details = root.querySelector('details')!
  details.append(el('summary', '', 'Add a routine'), routine.root)
}

export async function renderConnections(body: HTMLElement, machines: Machine[], settings: () => void) {
  for (const machine of machines) {
    const card = el('section', 'card machine-card')
    const header = el('div', 'row')
    const indicator = dot('unknown')
    header.append(indicator, el('h2', '', machineLabel(machine)), button('Open settings', settings))
    card.append(header)
    body.append(card)
    const read = async () => {
      const status = await rest(machine, '/api/status').catch(() => ({} as Data))
      const mcp = await rpc(machine, 'mcp.servers.status').catch(() => ({} as Data))
      const keys = await rest(machine, '/api/env').catch(() => ({} as Data))
      const oauth = await rest(machine, '/api/oauth/providers').catch(() => ({} as Data))
      const config = await rest(machine, '/api/config').catch(() => ({} as Data))
      if (!card.isConnected) return
      indicator.dataset.status = status.gateway_running ? 'connected' : 'offline'
      const rows = (heading: string, data: [string, string, string][]) => {
        const group = el('section', 'connection-group')
        group.append(el('h3', '', heading))
        for (const [name, detail, state] of data) {
          const row = el('div', 'row connection-row')
          row.append(dot(state), el('strong', '', name), el('small', '', detail), button('Open settings', settings))
          group.append(row)
        }
        if (!data.length) group.append(el('p', 'muted', 'No status reported'))
        card.append(group)
      }
      rows('MCP servers', list(mcp.servers).map(server => [
        str(server.name), str(server.status) + ' / ' + String(server.tools ?? 0) + ' tools', str(server.status)
      ]))
      const codex = list(oauth.providers).find(provider => provider.id === 'openai-codex')
      rows('Model providers and API access', [
        ...(['OpenRouter', 'Anthropic', 'DeepSeek'] as const).map((provider): [string, string, string] => {
          const entry = record(keys[provider.toUpperCase() + '_API_KEY'])
          return [provider, entry.is_set === true ? 'Key present' : entry.is_set === false ? 'Key unset' : 'Key status unavailable',
            entry.is_set === true ? 'connected' : 'unknown']
        }),
        ['Codex OAuth', codex?.logged_in ? 'Signed in' : codex?.failed ? 'Sign-in check failed' : 'Status unavailable',
          codex?.logged_in ? 'connected' : 'unknown']
      ])
      rows('Messaging platforms', Object.entries(record(status.gateway_platforms)).map(([name, value]) => [
        name, str(record(value).state, 'Unknown'), str(record(value).state)
      ]))
      const browser = record(record(config.config ?? config).browser)
      rows('Browser', [['Browser runtime', record(browser.cdp_url).configured ? 'CDP configured' :
        str(browser.provider) || 'Mode unavailable', 'unknown']])
    }
    void read()
  }
}
