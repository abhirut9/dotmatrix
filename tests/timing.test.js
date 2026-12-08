const { GB } = require('../gb.js');
const { makeRom, Asm } = require('./asm.js');
let failures = 0;
const T = [
1,3,2,2,1,1,2,1,5,2,2,2,1,1,2,1, 1,3,2,2,1,1,2,1,3,2,2,2,1,1,2,1,
2,3,2,2,1,1,2,1,2,2,2,2,1,1,2,1, 2,3,2,2,3,3,3,1,2,2,2,2,1,1,2,1,
1,1,1,1,1,1,2,1,1,1,1,1,1,1,2,1, 1,1,1,1,1,1,2,1,1,1,1,1,1,1,2,1,
1,1,1,1,1,1,2,1,1,1,1,1,1,1,2,1, 2,2,2,2,2,2,1,2,1,1,1,1,1,1,2,1,
1,1,1,1,1,1,2,1,1,1,1,1,1,1,2,1, 1,1,1,1,1,1,2,1,1,1,1,1,1,1,2,1,
1,1,1,1,1,1,2,1,1,1,1,1,1,1,2,1, 1,1,1,1,1,1,2,1,1,1,1,1,1,1,2,1,
2,3,3,4,3,4,2,4,2,4,3,0,3,6,2,4, 2,3,3,0,3,4,2,4,2,4,3,0,3,0,2,4,
3,3,2,0,0,4,2,4,4,1,4,0,0,0,2,4, 3,3,2,1,0,4,2,4,3,2,4,1,0,0,2,4];
const TAKEN = {0x20:3,0x28:3,0x30:3,0x38:3,0xC0:5,0xC8:5,0xD0:5,0xD8:5,0xC2:4,0xCA:4,0xD2:4,0xDA:4,0xC4:6,0xCC:6,0xD4:6,0xDC:6};
const ILLEGAL = new Set([0xD3,0xDB,0xDD,0xE3,0xE4,0xEB,0xEC,0xED,0xF4,0xFC,0xFD]);
const rom = makeRom();
function run(bytes, f) {
  rom.fill(0, 0x150, 0x160); rom.set(bytes, 0x150);
  const gb = new GB(rom);
  gb.pc = 0x150; gb.f = f; gb.setHL(0xC100); gb.sp = 0xDFF0; gb.lcdc = 0; // LCD off: no PPU interrupts
  gb.ie = 0;
  const c = gb.exec();
  return { c, gb };
}
let bad = [];
for (let op = 0; op < 256; op++) {
  if (ILLEGAL.has(op) || op === 0xCB) continue;
  for (const f of [0x00, 0x90]) {
    const { c, gb } = run([op, 0x00, 0xC1], f);
    let want = T[op];
    if (TAKEN[op]) {
      const cc = (op >> 3) & 3, flags = f;
      const take = [!(flags & 0x80), !!(flags & 0x80), !(flags & 0x10), !!(flags & 0x10)][cc];
      if (take) want = TAKEN[op];
    }
    if (op === 0x76) want = 1;
    if (gb.locked || c / 4 !== want) bad.push(`op ${op.toString(16)} f=${f.toString(16)}: ${c / 4} vs ${want}${gb.locked ? ' LOCKED' : ''}`);
  }
}
for (let op = 0; op < 256; op++) {
  const { c } = run([0xCB, op], 0);
  const want = (op & 7) === 6 ? ((op >> 6) === 1 ? 3 : 4) : 2;
  if (c / 4 !== want) bad.push(`CB ${op.toString(16)}: ${c / 4} vs ${want}`);
}
for (const op of ILLEGAL) { const { gb } = run([op], 0); if (!gb.locked) bad.push('illegal ' + op.toString(16) + ' did not lock'); }
if (bad.length) { failures += bad.length; console.log('FAIL timing:\n' + bad.join('\n')); } else console.log('ok   all 245 opcodes + 256 CB opcodes: cycle counts match reference');

// STAT interrupts: HBlank count per frame and one LYC hit per frame
{
  const r = makeRom();
  r.set([0x04, 0xD9], 0x48); // STAT ISR: inc b; reti
  const a = new Asm(r, 0x150);
  a.b(0x31, 0xFE, 0xDF, 0x06, 0x00, 0x3E, 0x08, 0xE0, 0x41, 0x3E, 0x02, 0xE0, 0xFF, 0xAF, 0xE0, 0x0F, 0xFB);
  a.label('l').b(0x76, 0x00).jr(0x18, 'l');
  a.done();
  const gb = new GB(r);
  for (let i = 0; i < 3; i++) gb.runFrame();
  while (gb.ly !== 150) gb.step();
  gb.b = 0;
  while (gb.ly !== 149) gb.step();
  const ok = gb.b === 144;
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} HBlank STAT IRQs in one frame: ${gb.b} (expect 144)`);
}
{
  const r = makeRom();
  r.set([0x04, 0xD9], 0x48);
  const a = new Asm(r, 0x150);
  a.b(0x31, 0xFE, 0xDF, 0x06, 0x00, 0x3E, 0x40, 0xE0, 0x45, 0x3E, 0x40, 0xE0, 0x41, 0x3E, 0x02, 0xE0, 0xFF, 0xAF, 0xE0, 0x0F, 0xFB);
  a.label('l').b(0x76, 0x00).jr(0x18, 'l');
  a.done();
  const gb = new GB(r);
  gb.runFrame(); gb.b = 0;
  for (let i = 0; i < 10; i++) gb.runFrame();
  const ok = gb.b === 10;
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} LYC=64 STAT IRQs in 10 frames: ${gb.b} (expect 10)`);
}
// RTC latch + save round-trip
{
  const r = makeRom({ type: 0x10, banks: 4, ramCode: 3 });
  const gb = new GB(r);
  gb.cart.rtc.base = Date.now() - ((2 * 24 + 3) * 3600 + 4 * 60 + 5) * 1000;
  gb.wb(0x0000, 0x0A); gb.wb(0x6000, 0); gb.wb(0x6000, 1);
  const read = (reg) => { gb.wb(0x4000, reg); return gb.rb(0xA000); };
  const got = [read(8), read(9), read(10), read(11), read(12)].join(',');
  const ok = got === '5,4,3,2,0';
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} RTC latched s,m,h,d,dh = ${got} (expect 5,4,3,2,0)`);
  gb.wb(0x4000, 1); gb.wb(0xA123, 0x5A);
  const s = gb.cart.getSave();
  const gb2 = new GB(r); gb2.cart.loadSave(s.ram, s.rtc);
  gb2.wb(0x0000, 0x0A); gb2.wb(0x4000, 1);
  const ok2 = gb2.rb(0xA123) === 0x5A && gb2.cart.rtc.base === gb.cart.rtc.base;
  if (!ok2) failures++;
  console.log(`${ok2 ? 'ok  ' : 'FAIL'} save round-trip keeps RAM bank 1 and clock`);
}
console.log(failures ? `${failures} FAILED` : 'all passed');
