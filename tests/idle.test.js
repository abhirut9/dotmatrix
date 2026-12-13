// Idle skipping must give exactly the same results as stepping 4 cycles at a time.
const { GB } = require('../gb.js');
const demo = require('./build-demo.js');
const { makeRom, Asm } = require('./asm.js');
let failures = 0;
const ok = (n, c, info = '') => { if (!c) failures++; console.log(`${c ? 'ok  ' : 'FAIL'} ${n} ${info}`); };
function sig(gb) {
  return [Buffer.from(gb.front).toString('hex'), Buffer.from(gb.wram).toString('hex'), Buffer.from(gb.vram).toString('hex'),
    gb.pc, gb.sp, gb.a, gb.f, gb.ly, gb.dot, gb.mode, gb.divCounter, gb.tima, gb.if, gb.apu.read(0xFF26),
    gb.apu.ch.map((c) => [c.vol, c.length, c.enabled, c.freq].join()).join('/')].join('|');
}
function play(rom, skip, frames, script, capture = true) {
  const gb = new GB(rom); gb.idleSkip = skip; gb.apu.capture = capture;
  let audio = [];
  for (let f = 0; f < frames; f++) { script && script(gb, f); gb.runFrame(); audio.push(gb.apu.take()); }
  const all = Float32Array.from(audio.flatMap((a) => Array.from(a)));
  return { gb, sig: sig(gb), audio: all };
}
const input = (gb, f) => { if (f === 20) gb.setKey('right', true); if (f === 60) { gb.setKey('right', false); gb.setKey('a', true); } if (f === 64) gb.setKey('a', false); if (f === 90) gb.setKey('b', true); };
{
  const a = play(demo, false, 150, input), b = play(demo, true, 150, input);
  ok('demo: identical machine state after 150 frames with input and a beep', a.sig === b.sig);
  let maxd = 0; for (let i = 0; i < Math.min(a.audio.length, b.audio.length); i++) maxd = Math.max(maxd, Math.abs(a.audio[i] - b.audio[i]));
  ok('demo: identical sound', a.audio.length === b.audio.length && maxd === 0, `(${a.audio.length} samples, max diff ${maxd})`);
}
// timer interrupt + HALT, STAT HBlank + HALT, LCD off + HALT
const mk = (bytes, isr) => { const r = makeRom(); const a = new Asm(r, 0x150); r.set(isr.bytes, isr.at); a.b(...bytes).label('l').b(0x76, 0x00).jr(0x18, 'l'); a.done(); return r; };
const cases = {
  'timer IRQ (TMA=F0, 4096 Hz)': mk([0x31, 0xFE, 0xDF, 0x3E, 0xF0, 0xE0, 0x06, 0x3E, 0x04, 0xE0, 0x07, 0x3E, 0x04, 0xE0, 0xFF, 0xAF, 0xE0, 0x0F, 0xFB], { at: 0x50, bytes: [0x04, 0xD9] }),
  'timer IRQ (fast, 262 kHz)': mk([0x31, 0xFE, 0xDF, 0x3E, 0x00, 0xE0, 0x06, 0x3E, 0x05, 0xE0, 0x07, 0x3E, 0x04, 0xE0, 0xFF, 0xAF, 0xE0, 0x0F, 0xFB], { at: 0x50, bytes: [0x04, 0xD9] }),
  'STAT HBlank IRQ': mk([0x31, 0xFE, 0xDF, 0x3E, 0x08, 0xE0, 0x41, 0x3E, 0x02, 0xE0, 0xFF, 0xAF, 0xE0, 0x0F, 0xFB], { at: 0x48, bytes: [0x04, 0xD9] }),
  'LYC IRQ': mk([0x31, 0xFE, 0xDF, 0x3E, 0x30, 0xE0, 0x45, 0x3E, 0x40, 0xE0, 0x41, 0x3E, 0x02, 0xE0, 0xFF, 0xAF, 0xE0, 0x0F, 0xFB], { at: 0x48, bytes: [0x04, 0xD9] }),
  'LCD off, halted with no interrupts': mk([0x31, 0xFE, 0xDF, 0xAF, 0xE0, 0x40, 0xE0, 0xFF], { at: 0x40, bytes: [0xD9] }),
  'serial transfer IRQ': mk([0x31, 0xFE, 0xDF, 0x3E, 0x08, 0xE0, 0xFF, 0xAF, 0xE0, 0x0F, 0xFB, 0x3E, 0x81, 0xE0, 0x02], { at: 0x58, bytes: [0x04, 0x3E, 0x81, 0xE0, 0x02, 0xD9] }),
};
for (const [name, rom] of Object.entries(cases)) {
  const a = play(rom, false, 40), b = play(rom, true, 40);
  ok(name, a.sig === b.sig && a.gb.b === b.gb.b, `(ISR ran ${b.gb.b} times)`);
}
// speed
const t = (skip) => { const gb = new GB(demo); gb.idleSkip = skip; gb.apu.capture = false; for (let i = 0; i < 30; i++) gb.runFrame(); const t0 = process.hrtime.bigint(); for (let i = 0; i < 600; i++) gb.runFrame(); return Number(process.hrtime.bigint() - t0) / 1e7; };
const slow = t(false), fast = t(true);
console.log(`     idle game, muted: ${slow.toFixed(1)} ms → ${fast.toFixed(1)} ms of CPU per emulated second (${(slow / fast).toFixed(0)}x less)`);
console.log(failures ? failures + ' FAILED' : 'all passed');
process.exitCode = failures ? 1 : 0;
