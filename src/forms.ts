import { conflict, machineNames } from './main'
import { modelPicker } from './models'
import { machineLabel, list, record, rest, rpc, str, type Data, type Machine } from './engine'
import { button, dialog, dot, el, errorText, field, input, picker } from './ui'

export function machineDialog(connected: (machine: Machine) => void) {
  const address = input('user@host')
  const identity = input('Use OpenSSH defaults')
  const hint = el('p', 'muted', 'Use the SSH address from your saved Hermes connection. The host must already be trusted by OpenSSH.')
  const save = button('Connect', async () => {
    save.disabled = true
    try {
      const ssh = address.value.trim()
      if (!ssh) return
      const machine = { ssh, identity: identity.value.trim() || undefined }
      await rpc(machine, 'profiles.list', { include_sessions: false })
      connected(machine)
      root.close()
    } catch (error) { hint.textContent = errorText(error) }
    finally { save.disabled = false }
  }, 'primary')
  const root = dialog('Connect a computer', [field('SSH address', address), field('Key filename in .ssh (optional)', identity), hint, save])
}

export function newAgent(panel: HTMLElement, machines: Machine[], available: (m: Machine) => boolean,
  done: (machine: Machine, profile: string) => Promise<void>) {
  panel.className = 'popup agent-form'
  const name = input('Piper'), title = input('Comment replies')
  const job = el('textarea')
  job.placeholder = 'What should this agent do?'
  const model = modelPicker()
  const company = picker('Company', [['none','None'],['safure','SAFURE'],['ecovalley','EcoValley'],['a2z','A2Z']], 'none', ()=>{})
  const options = machineNames.map(label => machines.find(m=>machineLabel(m) === label && available(m)))
  let machine = options.find(Boolean)
  const select = picker('Machine', machineNames.map((label,i)=>[label,label+(options[i] ? '' : ' offline')]),
    machine ? machineLabel(machine) : machineNames[0], label=>{
      machine = options[machineNames.indexOf(label)]
      if (machine) void model.load(machine)
    })
  options.forEach((m,i)=>select.options[i].disabled = !m)
  if (machine) void model.load(machine)
  else model.menu.disabled = true
  const status = el('small','muted',machine ? '' : 'All machines offline.')
  const pair = el('div','row')
  pair.append(field('Machine',select),field('Company',company))
  let created = ''
  const create = button('Create',async ()=>{
    const display = name.value.trim(), description = title.value.trim()
    const slug = display.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')
    if (!machine || !available(machine)) { status.textContent = 'Machine offline.'; return }
    status.textContent = conflict(display)
    if (status.textContent) return
    if (!slug || !description || !job.value.trim()) { status.textContent = 'Enter a name, title and job.'; return }
    create.disabled = true
    panel.inert = true
    try {
      if (!created) {
        const result = await rpc(machine,'profiles.create',{
          name:slug, clone_from:'default', share_auth:true, description,
          soul:'## '+display+'\n\n'+job.value.trim()+'\n',
          ...(model.selected() || model.current())
        })
        if (result.ok === false || result.error) throw Error(str(result.error,'Could not create agent.'))
        created = str(result.name) || slug
        for (const control of [select,name,title,job,company,model.menu]) control.disabled = true
      }
      const result = await rpc(machine,'profiles.configure',{
        name:created, ui_meta:{'hermes-desk':{company:company.value,display_name:display}}
      })
      if (result.ok === false || result.error) throw Error(str(result.error,'Could not save appearance.'))
      await done(machine,created)
      if (panel.isConnected) panel.hidePopover()
    } catch (error) {
      status.textContent = errorText(error)
      if (created) create.textContent = 'Finish setup'
    } finally { panel.inert = create.disabled = false }
  },'primary')
  create.disabled = !machine
  panel.replaceChildren(pair,field('Name',name),field('Title',title),field('Model',model.menu),field('Job',job),status,create)
  name.focus()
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
