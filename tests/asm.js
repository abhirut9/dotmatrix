// Tiny helper for hand-assembling test ROMs.
function makeRom({ type = 0x00, banks = 2, ramCode = 0, title = 'TEST' } = {}) {
  const rom = new Uint8Array(banks * 0x4000);
  rom.set([0x00, 0xC3, 0x50, 0x01], 0x100); // nop; jp $0150
  for (let i = 0; i < title.length; i++) rom[0x134 + i] = title.charCodeAt(i);
  rom[0x147] = type;
  rom[0x148] = Math.log2(banks) - 1;
  rom[0x149] = ramCode;
  return rom;
}

class Asm {
  constructor(rom, org) { this.rom = rom; this.pc = org; this.labels = {}; this.fix = []; }
  b(...bytes) { for (const x of bytes.flat()) this.rom[this.pc++] = x & 0xFF; return this; }
  w(v) { return this.b(v & 0xFF, v >> 8); }
  label(n) { this.labels[n] = this.pc; return this; }
  jr(op, n) { this.b(op); this.fix.push({ at: this.pc, n, rel: true }); this.pc++; return this; }
  abs(op, n) { this.b(op); this.fix.push({ at: this.pc, n, rel: false }); this.pc += 2; return this; }
  done() {
    for (const f of this.fix) {
      const t = this.labels[f.n];
      if (t === undefined) throw new Error('no label ' + f.n);
      if (f.rel) {
        const d = t - (f.at + 1);
        if (d < -128 || d > 127) throw new Error('jr out of range ' + f.n);
        this.rom[f.at] = d & 0xFF;
      } else { this.rom[f.at] = t & 0xFF; this.rom[f.at + 1] = t >> 8; }
    }
    return this.rom;
  }
}

module.exports = { makeRom, Asm };
