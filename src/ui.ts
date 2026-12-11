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
  const root = el('div', 'picker')
  let value = initial
  const menu = el('div', 'menu')
  menu.hidden = true
  const toggle = button('', () => { menu.hidden = !menu.hidden; toggle.setAttribute('aria-expanded', String(!menu.hidden)) })
  toggle.setAttribute('aria-label', label)
  toggle.setAttribute('aria-expanded', 'false')
  const text = () => { toggle.textContent = (options.find(([key]) => key === value)?.[1] || label) + ' ▾' }
  menu.append(...options.map(([key, title]) => button(title, () => {
    value = key
    menu.hidden = true
    toggle.setAttribute('aria-expanded', 'false')
    text()
    onChange(value)
    toggle.focus()
  })))
  root.addEventListener('focusout', event => {
    if (!root.contains(event.relatedTarget as Node | null)) { menu.hidden = true; toggle.setAttribute('aria-expanded', 'false') }
  })
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape') { menu.hidden = true; toggle.focus() }
  })
  text()
  root.append(toggle, menu)
  return root
}

export function dialog(title: string, contents: HTMLElement[]) {
  const root = el('dialog', 'glass dialog')
  const header = el('header', 'row')
  const heading = el('h2', '', title)
  heading.id = 'dialog-' + crypto.randomUUID()
  root.setAttribute('aria-labelledby', heading.id)
  const close = button('Close', () => root.close(), 'icon-button dialog-close')
  close.setAttribute('aria-label', 'Close dialog')
  header.append(heading, close)
  root.append(header, ...contents)
  root.addEventListener('close', () => root.remove(), { once: true })
  document.body.append(root)
  root.showModal()
  return root
}

const logos: Record<string, string> = {
  safure: '/logos/safure.svg', ecovalley: '/logos/ev-lotus-white.png', a2z: '/logos/a2z-mark-white.webp'
}
export function orb(company: string) {
  const root = el('span', 'orb')
  root.dataset.company = company
  root.setAttribute('aria-hidden', 'true')
  if (logos[company]) {
    const img = el('img')
    img.src = logos[company]
    img.alt = ''
    root.append(img)
  }
  return root
}

export const dot = (status: string) => {
  const node = el('i', 'dot')
  node.dataset.status = status
  node.setAttribute('aria-label', status)
  return node
}

export function panel(title: string, action?: HTMLElement) {
  const section = el('section', 'glass panel')
  const header = el('header', 'row panel-bar')
  header.append(el('h1', '', title))
  if (action) header.append(action)
  const body = el('div', 'panel-body')
  section.append(header, body)
  return { section, body }
}

export const errorText = (error: unknown) => typeof error === 'string' ? error :
  error instanceof Error ? error.message : 'Hermes could not complete the request.'
