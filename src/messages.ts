import { list, str, number, record, type Data } from './engine'
import { el, orb } from './ui'
export function time(seconds: number) { return new Date(seconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }
export function content(value: Data) {
  return str(value.content) || str(value.text) || list(value.content).map(part => str(part.text)).filter(Boolean).join('\n')
}


function inline(node: HTMLElement, text: string) {
  for (const part of text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)) {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) node.append(el('strong','',part.slice(2,-2)))
    else if (part.startsWith('`') && part.endsWith('`') && part.length > 2) node.append(el('code','',part.slice(1,-1)))
    else node.append(part)
  }
}

export function markdown(text: string) {
  const body = el('div','prose')
  const lines = text.split(/\r?\n/)
  const cells = (line: string) => line.trim().replace(/^\||\|$/g,'').split('|')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim()) continue
    if (line.startsWith('```')) {
      const start = ++i
      while (i < lines.length && !lines[i].startsWith('```')) i++
      body.append(el('pre','',lines.slice(start,i).join('\n')))
    } else if (line.includes('|') && lines[i+1]?.includes('|') && cells(lines[i+1]).every(v => /^\s*:?-{3,}:?\s*$/.test(v))) {
      const table = el('table')
      for (let j = i; j < lines.length && lines[j].includes('|'); j++) {
        if (j === i+1) continue
        const row = table.insertRow()
        for (const cell of cells(lines[j])) {
          const item = el(j === i ? 'th' : 'td')
          inline(item,cell.trim())
          row.append(item)
        }
      }
      i += table.rows.length
      body.append(table)
    } else {
      const match = line.match(/^\s*([-*+]|\d+\.)\s+/)
      const tag = match ? (match[1].endsWith('.') ? 'ol' : 'ul') : 'p'
      let block = body.lastElementChild as HTMLElement | null
      if (!block || block.localName !== tag || !lines[i-1]?.trim()) body.append(block = el(tag))
      if (match) {
        const item = el('li')
        inline(item,line.slice(match[0].length))
        block.append(item)
      } else {
        if (block.childNodes.length) block.append(el('br'))
        inline(block,line)
      }
    }
  }
  return body
}

export function messageLine(value: Data) {
  if (value.role === 'user') return el('article','user',content(value))
  if (value.display_kind === 'failed_turn') return el('article','muted','Hermes could not process this message.')
  const row = el('article')
  if (value.note) return el('article','muted',content(value))
  if (value.author) {
    const author = el('strong','row author')
    author.append(orb(str(value.company)),el('span','',str(value.name)))
    row.append(author,markdown(content(value)))
    return row
  }
  const duration = number(value.duration ?? value.duration_s ?? record(value.display_metadata).duration_s)
  const details = el('details','worked')
  details.append(el('summary','',duration ? 'Worked for '+Math.round(duration)+'s' : 'Work details'))
  for (const tool of list(value.tool_calls)) details.append(el('div','',str(tool.name || record(tool.function).name)))
  if (!details.children[1]) details.append(el('div','','No tool steps recorded'))
  row.append(details,markdown(content(value)))
  return row
}

// Keep a bounded window. Preserve the first visible row when shifting it.
export function timeline(view: HTMLElement, rows: HTMLElement) {
  let history: Data[] = []
  let start = 0, end = 0
  function show(from: number, to: number) {
    const anchor = [...rows.children].find(node => node.getBoundingClientRect().bottom > view.getBoundingClientRect().top)
    const top = anchor?.getBoundingClientRect().top
    while (start < from && start < end) { rows.firstChild?.remove(); start++ }
    while (end > to && end > start) { rows.lastChild?.remove(); end-- }
    if (start === end) start = end = from
    while (start > from) rows.prepend(messageLine(history[--start]))
    while (end < to) rows.append(messageLine(history[end++]))
    if (anchor?.isConnected && top !== undefined) view.scrollTop += anchor.getBoundingClientRect().top - top
  }
  view.onscroll = () => {
    if (view.scrollTop < 250 && start) show(Math.max(0,start-15),Math.max(40,end-15))
    else if (view.scrollHeight-view.scrollTop-view.clientHeight < 250 && end < history.length)
      show(Math.min(history.length-40,start+15),Math.min(history.length,end+15))
  }
  return (data: Data[], force = false) => {
    const bottom = force || !history.length || (end === history.length && view.scrollHeight-view.scrollTop-view.clientHeight < 90)
    const next = data.filter(v => v.display_kind === 'failed_turn' || (['user','assistant'].includes(str(v.role)) && content(v)))
    for (let i=start; i<Math.min(end,next.length); i++) {
      if (history[i] !== next[i] && JSON.stringify(history[i]) !== JSON.stringify(next[i]))
        rows.children[i-start].replaceWith(messageLine(next[i]))
    }
    history = next
    if (bottom || end > next.length) {
      show(Math.max(0,next.length-40),next.length)
      view.scrollTop = view.scrollHeight
    }
  }
}
