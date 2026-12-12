import { record, rest, str, type Machine } from './engine'
import { button, el, errorText, input, popup } from './ui'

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
    const children = row.providers ?? row.groups ?? row.models ?? row.options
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


export function filterModels(models: Model[], query: string) {
  const words = query.trim().toLowerCase().split(/\s+/)
  return models.filter(m => {
    const text = [m.provider,m.model,m.label].join(' ').toLowerCase()
    return words.every(word => text.includes(word))
  })
}
const id = (m: Model) => JSON.stringify([m.provider,m.model])
export function modelPicker(profile = 'default', saved = '') {
  let models: Model[] = [], version = 0
  let current: Model | undefined
  const menu = button('Default',open,'model')
  menu.setAttribute('aria-label','Model')
  function open() {
    const panel = popup(menu,true)
    const search = input('Search models')
    search.className = 'model-search'
    const view = el('div','catalog')
    const space = el('div')
    view.append(space)
    panel.append(search,view)
    let rows: (Model|string)[] = [], index = 0
    const height = 30
    function choose(m: Model) {
      menu.value = m === current ? '' : id(m)
      menu.textContent = m.label
      menu.dispatchEvent(new Event('change'))
      panel.hidePopover()
      menu.focus()
    }
    function draw() {
      const first = Math.floor(view.scrollTop/height)
      space.style.paddingTop = first*height+'px'
      space.replaceChildren(...rows.slice(first,first+Math.ceil(view.clientHeight/height)+1).map((m,i) => {
        if (typeof m === 'string') return el('h3','muted',m === 'anthropic' ? 'Anthropic' : m)
        const item = button(((menu.value ? id(m) === menu.value : m === current) ? '\u2713 ' : '')+m.label,()=>choose(m))
        item.tabIndex = -1
        item.title = m.model
        item.dataset.selected = String(first+i === index)
        return item
      }))
    }
    function reveal() {
      const top = index*height
      if (top < view.scrollTop) view.scrollTop = top
      else if (top+height > view.scrollTop+view.clientHeight) view.scrollTop = top+height-view.clientHeight
      draw()
    }
    search.oninput = () => {
      const groups = new Map<string,Model[]>()
      for (const m of filterModels(models,search.value)) {
        const key = m.provider || 'Default'
        if (!groups.has(key)) groups.set(key,[])
        groups.get(key)!.push(m)
      }
      rows = [...groups].flatMap(([name,items])=>[name,...items])
      if (!rows.length) rows.push('No models found')
      space.style.height = rows.length*height+'px'
      index = search.value ? 1 : Math.max(1,rows.findIndex(m=>typeof m !== 'string' && (menu.value ? id(m) === menu.value : m === current)))
      view.scrollTop = 0
      reveal()
    }
    view.onscroll = draw
    search.onkeydown = e => {
      if (e.isComposing || !['ArrowDown','ArrowUp','Enter'].includes(e.key)) return
      e.preventDefault()
      const m = rows[index]
      if (!m || typeof m === 'string') return
      if (e.key === 'Enter') return choose(m)
      const step = e.key === 'ArrowDown' ? 1 : -1
      do index = (index+step+rows.length)%rows.length
      while (typeof rows[index] === 'string')
      reveal()
    }
    search.dispatchEvent(new Event('input'))
    search.focus()
  }
  async function load(machine: Machine) {
    const ticket = ++version
    menu.disabled = true
    current = undefined
    menu.textContent = 'Loading...'
    menu.value = menu.title = ''
    const data = record(await rest(machine,'/api/model/options',profile).catch(error => {
      if (ticket === version) menu.title = errorText(error)
    }))
    const info = data.model || data.current_model ? data :
      record(await rest(machine,'/api/model/info',profile).catch(() => undefined))
    if (ticket !== version) return
    models = options(data)
    const model = str(info.model || data.current_model)
    const provider = str(info.provider || data.current_provider)
    current = models.find(m => m.model === model && (!provider || m.provider === provider))
    if (!current && model) models.unshift(current = {model,provider,label:model})
    const selected = models.find(m=>id(m) === saved)
    if (selected) menu.value = saved
    menu.textContent = selected?.label || current?.label || 'Default'
    menu.disabled = !models.length
  }
  function choice(m?: Model) { if (m) return {model:m.model,provider:m.provider} }
  return {menu,load,selected:()=>choice(models.find(m=>id(m) === menu.value)),current:()=>choice(current)}
}
