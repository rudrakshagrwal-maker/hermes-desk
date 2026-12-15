// node tests/preview.mjs (Node 24). Exercise the dev fixtures without Tauri or a browser.
import assert from 'node:assert/strict'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { readFileSync } from 'node:fs'

registerHooks({
  resolve(id, context, next) {
    if (id.startsWith('./') && context.parentURL?.endsWith('.ts') && !id.endsWith('.css')) id += '.ts'
    return next(id, context)
  },
  load(url, context, next) {
    if (url.endsWith('.css')) return { shortCircuit:true, format:'module', source:'' }
    if (!url.endsWith('.ts')) return next(url, context)
    const source = readFileSync(new URL(url),'utf8').replace('import.meta.env.DEV','true')
    return { shortCircuit:true, format:'module', source:stripTypeScriptTypes(source) }
  }
})

class Element {
  constructor(tag) {
    this.style={};this.localName=tag;this.className='';this.children=[];this.dataset={};this.value='';this.scrollHeight=0;this.clientHeight=0;this.scrollTop=0
    this.classList={toggle:()=>{},add:()=>{}}
  }
  addEventListener(key,cb){this['on'+key]=cb;if(key==='click')this.click=cb}
  dispatchEvent(event){this['on'+event.type]?.(event)}
  showPopover(){this.open=true}
  hidePopover(){this.open=false;this.ontoggle?.({newState:'closed'})}
  showModal(){this.open=true}
  close(){this.open=false;this.onclose()}
  focus(){}
  querySelector(selector){return [...this.walk()].find(n=>n.className.split(' ').includes(selector.slice(1)))}
  get isConnected(){return this===root || this.parent?.isConnected}
  get childNodes(){return this.children}
  get childElementCount(){return this.children.length}
  get lastElementChild(){return this.children.at(-1)}
  get firstChild(){return this.children[0]}
  get lastChild(){return this.children.at(-1)}
  get options(){return [...this.walk()].filter(n=>n.localName==='option')}
  get rows(){return this.children}
  insertRow(){const row=new Element('tr');this.append(row);return row}
  append(...nodes){for(const n of nodes)if(typeof n==='object')n.parent=this;this.children.push(...nodes)}
  prepend(n){n.parent=this;this.children.unshift(n)}
  replaceChildren(...nodes){for(const n of this.children)if(n instanceof Element)n.parent=null;this.children=[];this.append(...nodes)}
  remove(){this.parent.children.splice(this.parent.children.indexOf(this),1)}
  setAttribute(key,v){this[key]=v}
  toggleAttribute(key,v){this[key]=v}
  querySelectorAll(k){return this.children.filter(n=>n.localName===k)}
  getBoundingClientRect(){return {top:0,bottom:20}}
  *walk(){yield this;for(const n of this.children)if(n instanceof Element)yield* n.walk()}
}
const root=new Element('body')
global.document={createElement:t=>new Element(t),querySelector:()=>root,body:root}
global.localStorage={getItem:key=>localStorage[key]??null,setItem:(key,value)=>localStorage[key]=value}
global.location={search:'?preview=1'}
global.window=global
const mac = process.argv.includes('--mac')
if (mac) Object.defineProperty(global.navigator, 'userAgent', { value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X) AppleWebKit/605.1.15' })
global.Option=class extends Element{constructor(text,value){super('option');this.value=value;this.text=text}}
global.requestAnimationFrame=cb=>setTimeout(cb,0)
const all=k=>[...root.walk()].filter(n=>n.localName===k||n.className.split(' ').includes(k)||n.title===k||n.textContent===k)
const get=k=>all(k)[0]
const wait=ms=>new Promise(r=>setTimeout(r,ms))
export const { handleFrame } = await import('../src/main.ts')
export { all, get, wait, root }
await wait(20)
assert.equal(all('contact').length,7)
const { machineLabel, machineId } = await import('../src/engine.ts')
assert.equal(machineLabel({}), mac ? 'Mac mini' : 'Lappy')
assert.equal(machineId({}), 'local')
assert.equal(machineLabel({ssh:'user@unusual-host', label:'Lappy'}), 'Lappy')
assert.equal(root.dataset.platform, mac ? 'mac' : undefined)
assert.equal(get('Send')['aria-keyshortcuts'], mac ? 'Enter Meta+Enter' : 'Enter Control+Enter')
assert.equal(machineLabel({ssh:'user@mac-mini.local'}),'Mac mini')
assert.equal(machineLabel({ssh:'mac@hetzner'}),'Hetzner Box')
const groups=all('machine')
assert.deepEqual(groups.map(g=>g.firstChild.textContent),['Lappy','Hetzner Box','Mac mini offline'])
assert.deepEqual(groups.map(g=>g.querySelectorAll('button').length),[3,3,1])
assert.deepEqual(all('Not connected').map(p=>p.hidden),[true,true,true])
const url = name => '/orbs/orb-'+name+'.webp'
assert.deepEqual(all('contact').map(row=>row.firstChild.src),['ea','safure','ecovalley','safure','a2z','ea','ea'].map(url))
for(const area of ['header','approval']) assert.equal([...get(area).walk()].find(n=>n.localName==='img').src,url('ea'))
assert.equal(get('header').childElementCount,3)
for(const region of ['header','search']) assert.equal(get(region).dataset.tauriDragRegion,'')
assert.equal(all('user').length,2)
assert.equal(all('approval').length,1)
assert.equal(all('select').length,1)
assert.equal(get('model').textContent,'Haiku')
assert.equal(all('li').length,2)
assert.ok(get('Worked for 21s'))
const first=get('contact'), marker=first.children[4]
assert.equal(marker.hidden,true)
await get('Deny').click();await wait(20)
assert.equal(marker.hidden,true);assert.equal(all('approval').length,0)
get('textarea').value='Hello'
await get('Send').click()
await wait(1500)
assert.ok(get('Stop'));assert.ok(get('Read notes'));assert.ok(get('strong'))
assert.ok(first['data-working'] && get('main')['data-working'])
assert.equal(all('contact').filter(row=>row['data-working']).length,2)
await get('Stop').click();await wait(20)
assert.equal(first['data-working'],false)
assert.equal(get('main')['data-working'],false)
assert.ok(get('Send'))
get('textarea').value='Second turn'
await get('Send').click()
await wait(2800)
assert.ok(get('Send'));assert.equal(get('messages').children.length,8)
assert.equal(first,get('contact'))
all('contact')[1].click();await wait(20)
assert.equal(get('h1').textContent,'Piper')
assert.equal(get('header').firstChild.src,url('safure'))
assert.equal(get('messages').children.length,1)
get('input').value='piper';get('input').oninput()
assert.equal(all('contact').filter(n=>!n.hidden).length,1)
get('input').value='tess';get('input').oninput()
assert.deepEqual(all('contact').filter(n=>!n.hidden).map(n=>n.title),['Hetzner Box'])

const { timeline, markdown } = await import('../src/messages.ts')
const prose = markdown('| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```\n<x>\n```')
assert.equal(prose.children[0].rows.length,2)
assert.equal(prose.children[1].textContent,'<x>')
const view = new Element('div'), rows = new Element('div')
timeline(view,rows)(Array.from({length:1000},(_,i)=>({role:'user',content:String(i)})))
assert.equal(rows.children.length,40)
assert.equal(rows.lastChild.textContent,'999')
view.onscroll()
assert.equal(rows.children.length,40)
assert.equal(rows.firstChild.textContent,'945')
console.log('Preview offline checks passed')
