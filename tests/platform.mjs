import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isMacUserAgent, sendsComposer } from '../src/platform.ts'

assert.equal(isMacUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X) AppleWebKit/605.1.15'), true)
assert.equal(isMacUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'), false)

const press = (mac, mods = {}) => sendsComposer({
  key:'Enter', shiftKey:false, isComposing:false, altKey:false, ctrlKey:false, metaKey:false, ...mods
}, mac)
for (const mac of [false, true]) {
  assert.ok(press(mac))
  assert.ok(press(mac, mac ? {metaKey:true} : {ctrlKey:true}))
  assert.ok(!press(mac, mac ? {ctrlKey:true} : {metaKey:true}))
  for (const ignore of [{shiftKey:true},{isComposing:true},{altKey:true},{key:'k'}]) assert.ok(!press(mac,ignore))
}

const read = (name) => JSON.parse(readFileSync(new URL('../src-tauri/'+name, import.meta.url), 'utf8'))
const windows = read('tauri.conf.json')
const mac = read('tauri.macos.conf.json')
assert.equal(windows.app.windows[0].decorations, false)
assert.deepEqual(windows.bundle.targets, ['nsis'])
assert.deepEqual(mac.app.windows[0], {
  ...windows.app.windows[0], decorations:true, titleBarStyle:'Overlay', hiddenTitle:true
})
assert.deepEqual(mac.bundle.targets, ['dmg'])
for (const path of mac.bundle.icon) {
  const image = readFileSync(new URL('../src-tauri/'+path, import.meta.url))
  assert.equal(path.endsWith('.icns') ? image.toString('ascii',0,4) : image.toString('hex',0,8),
    path.endsWith('.icns') ? 'icns' : '89504e470d0a1a0a')
}
console.log('Platform checks passed')
