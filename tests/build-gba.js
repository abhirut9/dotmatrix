// A tiny homemade Game Boy Advance test program (ARM code, assembled by hand).
// Draws a colour gradient in mode 3; while A is held it paints the top row red and writes
// 0x5A to cartridge SRAM (so saves can be tested).
const fs = require('fs'), path = require('path');
const rom = new Uint8Array(0x8000);
const w32 = (a, v) => { rom[a] = v & 255; rom[a + 1] = (v >>> 8) & 255; rom[a + 2] = (v >>> 16) & 255; rom[a + 3] = v >>> 24; };
function imm(v) { for (let r = 0; r < 16; r++) { const x = ((v << (2 * r)) | (v >>> (32 - 2 * r))) >>> 0; if (x < 256) return (r << 8) | x; } throw new Error('imm ' + v.toString(16)); }
const DP = { AND: 0, SUB: 2, ADD: 4, TST: 8, CMP: 10, ORR: 12, MOV: 13 };
const dpi = (op, rd, rn, v, cond = 0xE) => ((cond << 28) | (1 << 25) | (DP[op] << 21) | ((op === 'TST' || op === 'CMP') ? 1 << 20 : 0) | (rn << 16) | (rd << 12) | imm(v)) >>> 0;
const cmpr = (rn, rm) => (0xE1500000 | (rn << 16) | rm) >>> 0;
const strhPost2 = (rd, rn) => (0xE0C000B2 | (rn << 16) | (rd << 12)) >>> 0;
const strh0 = (rd, rn) => (0xE1C000B0 | (rn << 16) | (rd << 12)) >>> 0;
const ldrh = (rd, rn, off) => (0xE1D000B0 | (rn << 16) | (rd << 12) | ((off >> 4) << 8) | (off & 15)) >>> 0;
const strb0 = (rd, rn) => (0xE5C00000 | (rn << 16) | (rd << 12)) >>> 0;
let pc = 0xC0; const labels = {}, fix = [];
const emit = (v) => { w32(pc, v); pc += 4; };
const label = (n) => { labels[n] = pc; };
const br = (cond, n) => { fix.push({ at: pc, cond, n }); pc += 4; };
w32(0x00, 0xEA000000 | ((0xC0 - 8) >> 2)); // b start
const title = 'DMTX TEST'; for (let i = 0; i < title.length; i++) rom[0xA0 + i] = title.charCodeAt(i);
'DMTX'.split('').forEach((c, i) => { rom[0xAC + i] = c.charCodeAt(0); });
rom[0xB0] = 0x30; rom[0xB1] = 0x30; rom[0xB2] = 0x96;
let chk = 0; for (let i = 0xA0; i <= 0xBC; i++) chk = (chk - rom[i]) & 255; rom[0xBD] = (chk - 0x19) & 255;
emit(dpi('MOV', 0, 0, 0x04000000));
emit(dpi('MOV', 1, 0, 0x400)); emit(dpi('ORR', 1, 1, 3)); emit(strh0(1, 0));   // DISPCNT = mode 3, BG2
emit(dpi('MOV', 2, 0, 0x06000000)); emit(dpi('MOV', 3, 0, 0)); emit(dpi('MOV', 4, 0, 0x9600));
label('fill'); emit(strhPost2(3, 2)); emit(dpi('ADD', 3, 3, 1)); emit(cmpr(3, 4)); br(1, 'fill');
emit(dpi('MOV', 6, 0, 0x0E000000)); emit(dpi('ADD', 7, 0, 0x100));
label('main'); emit(ldrh(5, 7, 0x30)); emit(dpi('TST', 0, 5, 1)); br(1, 'main');            // KEYINPUT bit 0 = A (0 = held)
emit(dpi('MOV', 8, 0, 0x5A)); emit(strb0(8, 6));                                             // SRAM[0] = 0x5A
emit(dpi('MOV', 2, 0, 0x06000000)); emit(dpi('MOV', 9, 0, 0x1F)); emit(dpi('MOV', 3, 0, 0));
label('row'); emit(strhPost2(9, 2)); emit(dpi('ADD', 3, 3, 1)); emit(dpi('CMP', 0, 3, 240)); br(1, 'row');
br(0xE, 'main');
for (const f of fix) w32(f.at, ((f.cond << 28) | (0b101 << 25) | (((labels[f.n] - (f.at + 8)) >> 2) & 0xFFFFFF)) >>> 0);
const id = 'SRAM_V113'; for (let i = 0; i < id.length; i++) rom[0x400 + i] = id.charCodeAt(i); // save-type marker
const out = path.join(__dirname, '..', 'build'); fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'test.gba'), rom);
console.log('test.gba written, code ends at 0x' + pc.toString(16));
