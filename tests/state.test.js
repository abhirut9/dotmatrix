// Save states: restoring a snapshot must reproduce exactly the same future.
const { GB } = require('../gb.js');
const rom = require('./build-demo.js');
const { makeRom, Asm } = require('./asm.js');
let failures = 0;
const eq = (n, ok, info = '') => { if (!ok) failures++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${n} ${info}`); };
const gb = new GB(rom);
gb.apu.capture = true;
for (let f = 0; f < 40; f++) { if (f === 10) gb.setKey('right', true); if (f === 20) gb.setKey('a', true); gb.runFrame(); gb.apu.take(); }
const snap = gb.saveState();
const json = JSON.stringify(snap, (k, v) => v instanceof Uint8Array ? { $b64: Buffer.from(v).toString('base64') } : v);
const run = (m) => { const out = []; for (let f = 0; f < 60; f++) { if (f === 5) m.setKey('a', false); if (f === 15) m.setKey('up', true); m.runFrame(); } out.push(Buffer.from(m.front).toString('hex'), m.pc, m.oam[0], m.oam[1], m.scx, m.apu.take().length); return out.join('|'); };
const keysAtSnap = gb.keys;
const a = run(gb);
const back = JSON.parse(json, (k, v) => v && typeof v === 'object' && typeof v.$b64 === 'string' ? new Uint8Array(Buffer.from(v.$b64, 'base64')) : v);
const gb2 = new GB(rom); gb2.apu.capture = true; gb2.keys = keysAtSnap;
gb2.loadState(back);
const b = run(gb2);
eq('state survives JSON and replays identically (screen, CPU, sprite, scroll, sound)', a === b);
console.log('     state JSON size:', (json.length / 1024).toFixed(1), 'KB');
// MBC3 banking + RAM restored
{
  const r = makeRom({ type: 0x13, banks: 8, ramCode: 3 });
  for (let i = 1; i < 8; i++) r[i * 0x4000] = i;
  new Asm(r, 0x150).b(0x3E, 0x0A, 0xEA, 0x00, 0x00, 0x3E, 0x05, 0xEA, 0x00, 0x20, 0x3E, 0x02, 0xEA, 0x00, 0x40, 0x3E, 0x77, 0xEA, 0x10, 0xA0, 0x18, 0xFE).done();
  const m = new GB(r); for (let i = 0; i < 200; i++) m.step();
  const s = m.saveState();
  const m2 = new GB(r); m2.loadState(s);
  eq('cartridge bank and RAM bank restored', m2.rb(0x4000) === 5 && m2.rb(0xA010) === 0x77);
  eq('loading does not mark the battery save as changed', m2.cart.dirty === false);
}
let threw = false; try { new GB(rom).loadState({ v: 1, cpu: {}, mem: {}, cart: {}, apu: {} }); } catch (e) { threw = true; }
eq('damaged state is rejected', threw);
console.log(failures ? failures + ' FAILED' : 'all passed');
process.exitCode = failures ? 1 : 0;
