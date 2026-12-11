import { rest, record, str, type Data, type Machine } from './engine'
import { button, el, errorText, field, input, picker } from './ui'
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

export async function renderSettings(body: HTMLElement, machines: Machine[], setPainted: (on: boolean) => void) {
  let machine = machines[0]
  let section = 'appearance'
  let revision = 0
  const layout = el('div', 'settings-layout')
  const menu = el('aside', 'settings-menu')
  const content = el('div', 'settings-content')
  layout.append(menu, content)
  body.append(layout)
  const panels = ['appearance', 'voiceEngine', 'apiKeys', ...sections]
  const schema = new Map<Machine, Data>()
  const configCache = new Map<Machine, Data>()
  const titles = (key: string) => key === 'voiceEngine' ? 'Voice engine' : key === 'apiKeys' ? 'API access' : label(key)
  const reload = () => void load()
  if (machines.length > 1) menu.append(picker('Computer', machines.map((m, i) => [String(i), m.ssh ? 'Hetzner box' : 'This laptop']), '0', index => {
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
    if (section === 'appearance') {
      content.append(button('Plain black', () => setPainted(false)), button('Painted glass', () => setPainted(true)))
      return
    }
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
