import type { Agent } from './main'
import { machineLabel, preview, type Data } from './engine'
import { button, el, errorText, input, orb, popup } from './ui'
import { time, timeline } from './messages'

type Member = Pick<Agent,'key'|'title'|'company'> & { session?:string; seen?:number }
type Room = { id:string; name:string; members:Member[]; messages:Data[]; time:number }
type Ask = (room:Room, member:Member, text:string) => Promise<string>
const storage = preview ? 'preview.groups' : 'desk.groups'

function targets(members:Member[], text:string, from?:Member) {
  const names = [...members].sort((a,b)=>b.title.length-a.title.length)
  const selected = new Set<Member>()
  for (const hit of text.matchAll(/(?:^|[\s(])@(?=[\p{L}\p{N}_])/gu)) {
    const rest = text.slice(hit.index+hit[0].length).toLowerCase()
    const bot = names.find(m=>rest.startsWith(m.title.toLowerCase()) && !/^[\p{L}\p{N}_-]/u.test(rest.slice(m.title.length)))
    if (bot && bot !== from) selected.add(bot)
  }
  if (from || selected.size || /(?:^|\s)@\S/.test(text)) return [...selected]
  return members.slice()
}

export async function discuss(room:Room, text:string, ask:Ask, update:()=>void, signal:AbortSignal) {
  function post(message:Data) {
    room.messages.push(message)
    room.time = Date.now()/1000
    update()
  }
  const note = (content:string) => post({role:'assistant',note:true,content})
  const queue = targets(room.members,text)
  if (!queue.length) return note('No matching member. Check the name.')
  post({role:'user',content:text})
  let remaining = 6
  while (queue.length && !signal.aborted) {
    if (!remaining) return note('Six bot turns reached. Waiting for your next message.')
    const batch = queue.splice(0,remaining)
    remaining -= batch.length
    const end = room.messages.length
    await Promise.all(batch.map(async member=>{
      const context = room.messages.slice(member.seen || 0,end)
        .filter(m=>m.author && m.author !== member.key)
        .map(m=>'['+m.name+']: '+m.content)
      if (room.messages[end-1].role === 'user') context.push('[Rudraksh]: '+text)
      try {
        const answer = await ask(room,member,context.join('\n'))
        if (signal.aborted) return
        member.seen = end
        post({role:'assistant',author:member.key,name:member.title,company:member.company,content:answer})
        for (const next of targets(room.members,answer,member)) if (!queue.includes(next)) queue.push(next)
      } catch (e) { if (!signal.aborted) note(member.title+': '+errorText(e)) }
    }))
  }
}

export function groupChats(agents:Agent[], nav:HTMLElement, titlebar:HTMLElement, body:HTMLElement,
  select:(key:string)=>void, ask:Ask, stop:(id:string)=>void) {
  const section = el('section','groups')
  section.append(el('h3','muted','Groups'))
  nav.prepend(section)
  const rooms:Room[] = JSON.parse(localStorage.getItem(storage) || '[]')
  const rows = new Map<Room,HTMLButtonElement>()
  const running = new Map<Room,AbortController>()
  let current:Room|undefined, paint:(()=>void)|undefined
  const prompts = el('div','prompts')
  const name = (room:Room) => room.name || room.members.map(m=>m.title).join(', ')
  function stack(room:Room) {
    const icons = el('div','stack')
    icons.append(...room.members.slice(0,3).map(m=>orb(m.company)))
    return icons
  }
  function update(room:Room) {
    let row = rows.get(room)
    if (!row) {
      row = button('',()=>open(room),'group-row')
      rows.set(room,row)
      section.append(row)
    }
    const last = String(room.messages.at(-1)?.content || '')
    row.replaceChildren(stack(room),el('span','',name(room)),el('time','',room.time ? time(room.time) : ''),el('small','',last))
    row.dataset.selected = String(room === current)
    if (room === current) {
      titlebar.children[1].textContent = name(room)
      paint?.()
    }
  }
  function save(room:Room) {
    update(room)
    try { localStorage.setItem(storage,JSON.stringify(rooms)) }
    catch { rows.get(room)!.children[3].textContent = 'Could not save group history.' }
  }
  function sync() {
    if (preview && !rooms.length && agents.length >= 5) {
      const [a,b,,,c] = agents
      create('Ops',[a,b,c],[
        {role:'user',content:'Any updates?'},
        {role:'assistant',author:b.key,name:b.title,company:b.company,content:'Three replies are ready for review.'},
        {role:'assistant',author:c.key,name:c.title,company:c.company,content:'Stock is up to date.'}
      ])
    }
    section.hidden = !rooms.length
    for (const room of rooms) {
      for (const m of room.members) {
        const bot = agents.find(a=>a.key === m.key)
        if (bot) { m.title = bot.title; m.company = bot.company }
      }
      update(room)
    }
  }
  function create(name:string,bots:Agent[],messages:Data[] = []) {
    const room = {id:crypto.randomUUID(),name,members:bots.map(({key,title,company})=>({key,title,company})),messages,time:Date.now()/1000}
    rooms.push(room)
    section.hidden = false
    save(room)
    return room
  }
  function start(anchor:HTMLElement, available:(machine:Agent["machine"])=>boolean) {
    const panel = popup(anchor)
    const label = input('Group name (optional)')
    const chosen = new Set<Agent>()
    const submit = button('Start',()=>{
      if (chosen.size < 2 || [...chosen].some(bot=>!available(bot.machine))) return
      panel.hidePopover()
      open(create(label.value.trim(),[...chosen]))
    },'primary')
    submit.disabled = true
    const list = el('div','members')
    for (const machine of ['Lappy','Hetzner Box','Mac mini']) {
      const bots = agents.filter(a=>machineLabel(a.machine) === machine)
      if (!bots.length) continue
      list.append(el('h3','muted',machine+(available(bots[0].machine) ? '' : ' offline')))
      for (const bot of bots) {
        const row = el('label','row')
        const box = input()
        box.type = 'checkbox'
        box.disabled = !available(bot.machine)
        box.onchange = ()=>{
          if (box.checked) chosen.add(bot)
          else chosen.delete(bot)
          submit.disabled = chosen.size < 2
        }
        row.append(box,orb(bot.company),el('span','',bot.title))
        list.append(row)
      }
    }
    panel.append(label,list,submit)
    label.focus()
  }
  function close() {
    if (current) rows.get(current)!.dataset.selected = 'false'
    current = paint = undefined
    prompts.replaceChildren()
  }
  const cards = new Map<string,HTMLElement[]>()
  function showCards() {
    prompts.replaceChildren(...[...cards].filter(([key])=>key.startsWith(current?.id+':')).flatMap(([,items])=>items))
  }
  function open(room:Room) {
    select(room.id)
    current = room
    titlebar.replaceChildren(stack(room),el('h1','',name(room)))
    const view = el('div','conversation'), messages = el('div','messages')
    view.append(messages,prompts)
    const draw = timeline(view,messages)
    const controls = el('div','composer row')
    const text = el('textarea')
    text.placeholder = 'Message everyone or @Name'
    const send = button('Send',async ()=>{
      const run = running.get(room)
      if (run) { run.abort(); stop(room.id); return }
      const prompt = text.value.trim()
      if (!prompt) return
      text.value = ''
      const controller = new AbortController()
      running.set(room,controller)
      try { await discuss(room,prompt,ask,()=>save(room),controller.signal) }
      finally { running.delete(room); update(room) }
    })
    text.onkeydown = e=>{
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault()
        if (!running.has(room)) send.click()
      }
    }
    controls.append(text,send)
    body.replaceChildren(view,controls)
    paint = ()=>{
      draw(room.messages)
      send.textContent = running.has(room) ? 'Stop' : 'Send'
    }
    showCards()
    update(room)
    text.focus()
  }
  sync()
  return {start,close,sync,filter(q:string) {
    for (const [room,row] of rows) row.hidden = !!q && ![name(room),...room.members.map(m=>m.title),...room.messages.map(m=>String(m.content))]
      .some(s=>s.toLowerCase().includes(q))
  }, cards(key:string,items:HTMLElement[]) {
    if (items.length) cards.set(key,items)
    else if (!cards.delete(key)) return
    if (current && key.startsWith(current.id+':')) showCards()
  }}
}
