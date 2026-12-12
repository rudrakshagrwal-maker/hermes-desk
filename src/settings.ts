import { machineDialog, newAgent, renderConnections } from './forms'
import { createAssignment, occurrences, repeatFields, routineEditor } from './routines'
import { conflict, identityKey, routines, type Agent } from './main'
import { time } from './messages'
import { list, rpc, machineLabel, machineKey, preview, rest, record, str, type Data, type Machine } from './engine'
import { button, dialog, el, errorText, field, input, picker } from './ui'
import { saveVoice, voiceChoice } from './voice'

const sections = ['model', 'fallback_providers', 'agent', 'terminal', 'web', 'browser', 'tool_loop_guardrails',
  'compression', 'prompt_caching', 'display', 'tts', 'stt', 'voice', 'memory', 'skills', 'telegram', 'plugins',
  'code_execution', 'streaming', 'onboarding', 'updates', 'session_reset', 'platform_toolsets', 'image_gen',
  'platforms', 'workspace', 'mcp_servers', 'gateway', 'command_allowlist', 'bot_peers', 'telemetry', 'update']

const label = (key: string) => key.replaceAll('_', ' ').replace(/^./, first => first.toUpperCase())

function put(root: Data, path: string[], value: unknown) {
  let cursor = root
  for (const key of path.slice(0, -1)) {
    if (['__proto__', 'prototype', 'constructor'].includes(key)) throw new Error('That settings key is invalid.')
    if (!Object.hasOwn(cursor, key)) cursor[key] = Object.create(null) as Data
    cursor = record(cursor[key])
  }
  const key = path.at(-1)!
  if (['__proto__', 'prototype', 'constructor'].includes(key)) throw new Error('That settings key is invalid.')
  cursor[key] = value
}

function editor(parent: HTMLElement, value: unknown, path: string[], dirty: Data, descriptor: Data = {}) {
  const key = path.at(-1)!
  const object = record(value)
  const choices = Array.isArray(descriptor.options) ? descriptor.options.filter((item): item is string => typeof item === 'string') : []
  if (choices.length && object.masked !== true) {
    parent.append(field(label(key), picker(label(key), choices.map(item => [item, label(item)]),
      str(value), next => put(dirty, path, next))))
  } else if (object.masked === true) {
    if (Array.isArray(value) || /^(env|headers|credentials|args)$/.test(key)) {
      parent.append(el('p', 'muted', label(key) + (object.configured ? ' is set' : ' is unset')))
      return
    }
    const secret = input(object.configured ? 'Set. Enter a replacement' : 'Unset')
    secret.type = 'password'
    secret.autocomplete = 'new-password'
    secret.addEventListener('input', () => {
      if (secret.value) put(dirty, path, secret.value)
      else if (path.length === 1) delete dirty[key]
      else delete path.slice(0, -1).reduce((current, part) => record(current[part]), dirty)[key]
    })
    parent.append(field(label(key), secret))
  } else if (Object.keys(object).length) {
    const group = el('fieldset')
    group.append(el('legend', '', label(key)))
    for (const [child, current] of Object.entries(object)) editor(group, current, [...path, child], dirty)
    parent.append(group)
  } else if (typeof value === 'boolean') {
    const toggle = button(value ? 'On' : 'Off', () => {
      const next = toggle.getAttribute('aria-checked') !== 'true'
      toggle.setAttribute('aria-checked', String(next))
      toggle.textContent = next ? 'On' : 'Off'
      put(dirty, path, next)
    }, 'toggle')
    toggle.setAttribute('role', 'switch')
    toggle.setAttribute('aria-checked', String(value))
    parent.append(field(label(key), toggle))
  } else if (Array.isArray(value) && value.every(item => typeof item === 'string')) {
    const control = el('textarea')
    control.value = value.join('\n')
    control.addEventListener('input', () => put(dirty, path, control.value.split('\n').map(item => item.trim()).filter(Boolean)))
    parent.append(field(label(key) + ' (one per line)', control))
  } else if (Array.isArray(value) || (value !== null && typeof value === 'object')) {
    const control = el('textarea')
    control.value = JSON.stringify(value, null, 2)
    if (control.value.includes('"masked": true')) {
      parent.append(el('p', 'muted', label(key) + ' contains protected fields. Edit those credentials in API access.'))
      return
    }
    control.addEventListener('change', () => {
      try { put(dirty, path, JSON.parse(control.value)); control.setCustomValidity('') }
      catch { control.setCustomValidity('Enter valid JSON.'); control.reportValidity() }
    })
    parent.append(field(label(key), control))
  } else {
    const control = input('', value === null || value === undefined ? '' : String(value))
    if (typeof value === 'number') { control.type = 'number'; control.step = 'any' }
    control.addEventListener('input', () => put(dirty, path, control.type === 'number' ? control.valueAsNumber : control.value))
    parent.append(field(label(key), control))
  }
}

async function renderSettings(body: HTMLElement, machines: Machine[]) {
  let machine = machines[0]
  let section = 'voiceEngine'
  let revision = 0
  const layout = el('div', 'settings-layout')
  const menu = el('aside', 'settings-menu')
  const content = el('div', 'settings-content')
  layout.append(menu, content)
  body.append(layout)
  const panels = ['voiceEngine', 'apiKeys', ...sections]
  const schema = new Map<Machine, Data>()
  const configCache = new Map<Machine, Data>()
  const titles = (key: string) => key === 'voiceEngine' ? 'Voice engine' : key === 'apiKeys' ? 'API access' : label(key)
  const reload = () => void load()
  if (machines.length > 1) menu.append(picker('Computer', machines.map((m, i) => [String(i), machineLabel(m)]), '0', index => {
    machine = machines[Number(index)]
    reload()
  }))
  const items = panels.map(key => {
    const item = button(titles(key), () => { section = key; reload() }, 'nav')
    item.dataset.section = key
    menu.append(item)
    return item
  })
  async function load() {
    const current = ++revision
    items.forEach(item => item.dataset.selected = String(item.dataset.section === section))
    content.replaceChildren(el('h2', '', titles(section)))
    const status = el('p', 'muted')
    if (section === 'voiceEngine') {
      const choice = voiceChoice()
      const url = input('http://127.0.0.1:9000/transcribe', choice.endpoint)
      content.append(picker('Speech-to-text engine', [['hermes', 'Hermes STT'], ['local', 'Local voice model']], choice.engine, next => {
        choice.engine = next === 'local' ? 'local' : 'hermes'
      }), field('Local model endpoint', url), button('Save voice', () => {
        try { saveVoice({ ...choice, endpoint: url.value.trim() }); status.textContent = 'Saved.' }
        catch (error) { status.textContent = errorText(error) }
      }), status)
      return
    }
    content.append(status)
    status.textContent = 'Reading settings...'
    try {
      if (section === 'apiKeys') {
        const keys = await rest(machine, '/api/env')
        if (current !== revision) return
        status.textContent = ''
        for (const [key, entry] of Object.entries(keys)) {
          const row = el('div', 'settings-value row')
          const replacement = input(record(entry).is_set ? 'Set' : 'Unset')
          replacement.type = 'password'
          replacement.autocomplete = 'new-password'
          const save = button('Save', async () => {
            if (!replacement.value) return
            save.disabled = true
            try {
              await rest(machine, '/api/env', 'default', 'PUT', { key, value: replacement.value })
              replacement.value = ''
              replacement.placeholder = 'Set'
              status.textContent = 'Saved.'
            } catch (error) { status.textContent = errorText(error) }
            finally { save.disabled = false }
          })
          row.append(field(key, replacement), save)
          content.append(row)
        }
        return
      }
      const owner = machine
      const [config, settingsSchema] = await Promise.all([
        configCache.get(owner) || rest(owner, '/api/config'),
        schema.get(owner) || rest(owner, '/api/config/schema').catch(() => ({} as Data))
      ])
      if (current !== revision) return
      configCache.set(owner, config)
      schema.set(owner, settingsSchema)
      status.textContent = ''
      const values = record(config.config ?? config)
      const dirty: Data = Object.create(null) as Data
      const form = el('form', 'settings-form')
      const descriptors = Object.entries(record(settingsSchema.fields)).filter(([key]) => key.startsWith(section + '.'))
      const value = values[section]
      const represented = new Set<string>()
      for (const [key, metadata] of descriptors) {
        const path = key.split('.')
        const spec = record(metadata)
        if (spec.masked === true) continue
        const configured = path.reduce<unknown>((object, segment) => record(object)[segment], values)
        const initial = configured ?? spec.default
        if (initial !== undefined) {
          editor(form, initial, path, dirty, spec)
          represented.add(path[1])
        }
      }
      const remaining = Object.fromEntries(Object.entries(record(value)).filter(([key]) => !represented.has(key)))
      if (Object.keys(remaining).length) editor(form, remaining, [section], dirty)
      else if (!represented.size) editor(form, value === undefined ? {} : value, [section], dirty)
      const save = button('Save changes', async () => {
        if (!form.reportValidity() || !Object.keys(dirty).length) return
        save.disabled = true
        try {
          await rest(owner, '/api/config', 'default', 'PUT', { config: dirty })
          configCache.delete(owner)
          await load()
          content.append(el('p', 'muted', 'Saved.'))
        } catch (error) { status.textContent = errorText(error) }
        finally { save.disabled = false }
      }, 'primary')
      content.append(form, save)
    } catch (error) { if (current === revision) status.textContent = str(error, errorText(error)) }
  }
  await load()
}


export function settings(machines: Machine[], agents: Agent[], loadMachine: (machine: Machine) => Promise<void>, update: (agent: Agent) => void) {
  const body = el('div', 'settings-body')
  const views = ['Preferences', 'Agents', 'Connections', 'Routines', 'Kanban']
  const nav = el('div','row')
  const root = dialog('Settings', [nav, body])
  root.classList.add('preferences')
  for (const view of views) nav.append(button(view, () => render(view)))

  function render(view: string) {
    for (const item of nav.children) (item as HTMLElement).dataset.selected = String(item.textContent === view)
    const target = el('div', 'narrow')
    body.replaceChildren(target)
    if (view === 'Preferences') void renderSettings(target, machines)
    if (view === 'Agents') {
      target.append(button('New agent', () => newAgent(machines, machines[0], async () => {
        await Promise.all(machines.map(loadMachine))
        render(view)
      })))
      for (const agent of agents) {
        const row = el('div', 'row agent-row')
        const name = input('Name',agent.title), title = input('Title',agent.description)
        const cap = input('No cap',agent.cap?.toString())
        cap.type = 'number'
        cap.min = '0'
        cap.step = 'any'
        const error = el('small')
        const save = button('Save',async () => {
          const display = name.value.trim(), description = title.value.trim()
          error.textContent = conflict(display,agent)
          if (error.textContent || !display || !description) {
            error.textContent ||= 'Enter a name and title.'
            return
          }
          const daily = cap.value === '' ? undefined : Number(cap.value)
          if (cap.validity?.badInput || (daily != null && (!Number.isFinite(daily) || daily < 0))) {
            error.textContent = 'Enter a daily cap of zero or more.'
            return
          }
          row.inert = true
          try {
            const local = preview || !agent.hasDescription
            if (!local && description !== agent.description) {
              const result = await rpc(agent.machine,'profiles.configure',{name:agent.profile,description})
              if (result.ok === false) throw Error(str(result.error,'Could not save title.'))
            }
            if (conflict(display,agent)) throw Error(conflict(display,agent))
            localStorage.setItem(identityKey(agent.key),JSON.stringify({name:display,cap:daily,title:local ? description : undefined}))
            agent.cap = daily
            agent.title = display
            agent.description = description
            update(agent)
            error.textContent = 'Saved'
          } catch (e) { error.textContent = errorText(e) }
          finally { row.inert = false }
        })
        row.append(field('Name',name),field('Title',title),field('Daily cap ($)',cap),el('small','',machineLabel(agent.machine)),save,button('Assign', () => assignmentDialog(agent)))
        target.append(row,error)
      }
    }
    if (view === 'Connections') {
      target.append(button('Add computer', connectComputer))
      void renderConnections(target, machines, () => render('Preferences'))
    }
    if (view === 'Routines') void showCalendar(target)
    if (view === 'Kanban') for (const machine of machines) {
      const report = (e: unknown) => target.append(el('small','',errorText(e)))
      void rest(machine,'/api/plugins/kanban/board').then(result => {
        target.append(el('h3','',machineLabel(machine)))
        for (const column of list(result.columns)) {
          target.append(el('strong','',str(column.name || column.title || column.id)))
          for (const task of list(column.tasks)) target.append(el('p','card',str(task.title)+' · '+str(task.status)))
        }
      }).catch(report)
    }
  }
  render('Preferences')
  function connectComputer() {
    machineDialog(machine => {
      // The local machine (no SSH) is never replaced by a remote one with the same section name.
      const index = machines.findIndex(m => !!m.ssh && machineLabel(m) === machineLabel(machine))
      if (index < 0) machines.push(machine)
      else machines[index] = machine
      if (!preview) for (const m of machines.slice(1)) {
        const key = machineKey(m)
        localStorage.setItem(key, m.ssh!)
        localStorage.setItem(key+'Identity', m.identity || '')
      }
      void loadMachine(machine)
      render('Connections')
    })
  }
  function assignmentDialog(agent: Agent) {
    const text = el('textarea')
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
        if (result.warning) {
          status.textContent = 'Task queued. Hermes reports that its dispatcher is unavailable.'
          return
        }
        root.close()
        render(schedule ? 'Routines' : 'Kanban')
      } catch (error) { status.textContent = errorText(error) }
      finally { assign.disabled = status.textContent.startsWith('Task queued.') }
    }, 'primary')
    const root = dialog('Assign to ' + agent.title, [field('Task', text), repeat.root, status, assign])
  }

  async function getRoutines(agent: Agent) {
    const data: unknown = await rest(agent.machine, '/api/cron/jobs', agent.profile)
    return routines(agent,list(Array.isArray(data) ? data : record(data).jobs))
  }
  async function showCalendar(body: HTMLElement) {
    const results = await Promise.all(agents.map(async agent => ({ agent, jobs: await getRoutines(agent).catch(() => []) })))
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
}
