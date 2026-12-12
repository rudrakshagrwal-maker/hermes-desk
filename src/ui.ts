export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

export function button(text: string, action: () => void, className = '') {
  const node = el('button', className, text)
  node.type = 'button'
  node.addEventListener('click', action)
  return node
}

export function field(text: string, input: HTMLElement) {
  const label = el('label', 'field')
  label.append(el('span', '', text), input)
  return label
}

export function input(placeholder = '', value = '') {
  const node = el('input')
  node.placeholder = placeholder
  node.value = value
  return node
}

export function picker(label: string, options: [string, string][], initial: string, onChange: (next: string) => void) {
  const menu = el('select')
  menu.setAttribute('aria-label', label)
  if (!options.some(([value]) => value === initial)) menu.append(new Option(label, initial))
  for (const [value, title] of options) menu.append(new Option(title, value))
  menu.value = initial
  menu.onchange = () => onChange(menu.value)
  return menu
}

export function dialog(title: string, contents: HTMLElement[]) {
  const root = el('dialog', 'dialog')
  const header = el('header', 'row')
  const heading = el('h2', '', title)
  heading.id = 'dialog-' + crypto.randomUUID()
  root.setAttribute('aria-labelledby', heading.id)
  const close = button('Close', () => root.close(), 'dialog-close')
  close.setAttribute('aria-label', 'Close dialog')
  header.append(heading, close)
  root.append(header, ...contents)
  root.addEventListener('close', () => root.remove(), { once: true })
  document.body.append(root)
  root.showModal()
  return root
}

export function orb(company = 'ea') {
  const name = company.toLowerCase()
  const img = el('img', 'orb')
  img.src = '/orbs/orb-' + (['safure','ecovalley','a2z'].includes(name) ? name : 'ea') + '.webp'
  img.alt = ''
  img.draggable = false
  return img
}

export const dot = (status: string) => {
  const node = el('i', 'dot')
  node.dataset.status = status
  node.setAttribute('aria-label', status)
  return node
}

export const errorText = (error: unknown) => typeof error === 'string' ? error :
  error instanceof Error ? error.message : 'Hermes could not complete the request.'

export function popup(anchor: HTMLElement, above = false) {
  const panel = el('div','popup')
  panel.popover = 'auto'
  const rect = anchor.getBoundingClientRect()
  const parent = anchor.closest?.('.popup, dialog') || document.body
  if (above && parent.classList.contains?.('popup')) {
    panel.style.top = '38px'
    panel.style.left = Math.min(window.innerWidth-320,parent.getBoundingClientRect().right+6)+'px'
  } else if (above) {
    panel.style.bottom = (window.innerHeight - rect.top + 6)+'px'
    panel.style.left = Math.max(8,Math.min(window.innerWidth-320,rect.left-80))+'px'
  } else {
    panel.style.top = rect.bottom+'px'
    panel.style.left = '10px'
  }
  panel.ontoggle = event => {
    if ((event as ToggleEvent).newState === 'closed') panel.remove()
  }
  panel.onkeydown = event => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      panel.hidePopover()
      anchor.focus()
    }
  }
  parent.append(panel)
  panel.showPopover()
  return panel
}
