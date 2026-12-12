import { record, rest, str, type Machine } from './engine'
import { el, errorText } from './ui'

type Model = { model: string; provider?: string; label: string }

export function options(data: unknown) {
  const result: Model[] = []
  const seen = new Set<string>()
  function add(value: unknown, provider = '') {
    if (Array.isArray(value)) {
      for (const item of value) add(item,provider)
      return
    }
    const row = record(value)
    const children = row.models ?? row.options ?? row.providers ?? row.groups
    if (children) {
      const owner = str(row.provider || row.provider_id || row.slug || row.id || row.value || row.name,provider)
      if (Array.isArray(children)) add(children,owner)
      else for (const [name,items] of Object.entries(record(children))) add(items,name)
      return
    }
    const model = str(value) || str(row.model || row.model_id || row.id || row.value || row.name)
    if (!model || row.disabled === true) return
    const source = str(row.provider || row.provider_id,provider)
    const key = JSON.stringify([source,model])
    if (seen.has(key)) return
    seen.add(key)
    result.push({ model, provider:source || undefined, label:str(row.label || row.display_name || row.name,model) })
  }
  add(data)
  return result
}

export function modelPicker(profile = 'default') {
  const menu = el('select')
  menu.setAttribute('aria-label','Model')
  let models: Model[] = []
  let version = 0
  let active: Pick<Model, "model" | "provider"> | undefined
  async function load(machine: Machine) {
    const ticket = ++version
    menu.replaceChildren(new Option('Default',''))
    menu.disabled = true
    models = []
    active = undefined
    menu.title = ''
    const data = record(await rest(machine,'/api/model/options',profile).catch(error => {
      if (ticket === version) menu.title = errorText(error)
    }))
    if (ticket !== version) return
    const info = data.model || data.current_model ? data :
      record(await rest(machine,'/api/model/info',profile).catch(() => undefined))
    if (ticket !== version) return
    models = options(data)
    const current = str(info.model || data.current_model)
    const provider = str(info.provider || data.current_provider)
    const match = models.find(m => m.model === current && (!provider || m.provider === provider))
    if (current) active = {model:current,provider:provider || match?.provider}
    menu.options[0].text = match?.label || current || 'Default'
    for (const m of models) {
      if (m === match) continue
      const option = new Option(m.label,JSON.stringify([m.provider,m.model]))
      if (m.provider) {
        let group = [...menu.querySelectorAll('optgroup')].find(g => g.label === m.provider)
        if (!group) {
          group = el('optgroup')
          group.label = m.provider
          menu.append(group)
        }
        group.append(option)
      } else menu.append(option)
    }
    menu.disabled = menu.options.length < 2
  }
  function selected() {
    if (!menu.value) return
    const choice = models.find(m => JSON.stringify([m.provider,m.model]) === menu.value)
    if (choice) return {model:choice.model,provider:choice.provider}
  }
  return {menu,load,selected,current: () => active}
}
