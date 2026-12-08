const { GB } = require('../gb.js');
const { makeRom, Asm } = require('./asm.js');
let failures = 0;
const eq = (n, g, w) => { const ok = g === w; if (!ok) failures++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${n}: got ${g} want ${w}`); };
function machine() {
  const rom = makeRom(); new Asm(rom, 0x150).b(0x18, 0xFE).done();
  const gb = new GB(rom);
  gb.wb(0xFF47, 0xE4); gb.wb(0xFF48, 0xE4); gb.wb(0xFF49, 0x1B);
  return gb;
}
const solid = (gb, addr, c) => { for (let r = 0; r < 8; r++) { gb.vram[addr - 0x8000 + r * 2] = c & 1 ? 0xFF : 0; gb.vram[addr - 0x8000 + r * 2 + 1] = c & 2 ? 0xFF : 0; } };
const px = (gb, x, y) => gb.front[y * 160 + x];
const frame = (gb) => { gb.runFrame(); gb.runFrame(); };

// 1. signed tile addressing
{ const gb = machine();
  solid(gb, 0x9000, 1); solid(gb, 0x8800, 2); solid(gb, 0x8000, 3);
  gb.vram[0x1800] = 0x00; gb.vram[0x1801] = 0x80;
  gb.wb(0xFF40, 0x81); frame(gb);
  eq('signed: tile 0 -> $9000', px(gb, 0, 0), 1);
  eq('signed: tile $80 -> $8800', px(gb, 8, 0), 2);
  gb.wb(0xFF40, 0x91); frame(gb);
  eq('unsigned: tile 0 -> $8000', px(gb, 0, 0), 3);
}
// 2. 8x16 sprites + flip, 3. BG priority, 4. X priority
{ const gb = machine();
  solid(gb, 0x8000, 0); solid(gb, 0x8010, 1); // bg tile0 colour0, tile1 colour1
  solid(gb, 0x8040, 2); solid(gb, 0x8050, 3); // sprite tiles 4 (top) and 5 (bottom)
  for (let i = 0; i < 0x400; i++) gb.vram[0x1800 + i] = 0;
  gb.vram[0x1800 + 32 * 5 + 5] = 1; // bg tile colour1 at (40..47, 40..47)
  const o = gb.oam; o.fill(0);
  o.set([16 + 0, 8 + 0, 5, 0x00], 0);    // sprite A at (0,0), tile 5 -> &FE = 4 ; top=4 bottom=5
  o.set([16 + 20, 8 + 20, 4, 0x40], 4);  // sprite B y-flipped at (20,20)
  o.set([16 + 40, 8 + 40, 4, 0x80], 8);  // behind BG at (40,40): bg colour1 there -> bg wins
  o.set([16 + 40, 8 + 48, 4, 0x80], 12); // behind BG at (48,40): bg colour0 -> sprite wins
  o.set([16 + 60, 8 + 64, 4, 0x10], 16); // OBP1 sprite at x=64 (later index, higher x)
  o.set([16 + 60, 8 + 60, 4, 0x00], 20); // OBP0 sprite at x=60 overlaps; lower x wins
  gb.wb(0xFF40, 0x97); frame(gb);
  eq('8x16 top half uses even tile', px(gb, 0, 0), 2);
  eq('8x16 bottom half uses odd tile', px(gb, 0, 8), 3);
  eq('Y-flip: top shows bottom tile', px(gb, 20, 20), 3);
  eq('Y-flip: bottom shows top tile', px(gb, 20, 28), 2);
  eq('BG-priority sprite hidden by bg colour 1-3', px(gb, 41, 41), 1);
  eq('BG-priority sprite shows over bg colour 0', px(gb, 49, 41), 2);
  eq('lower X wins overlap (OBP0)', px(gb, 65, 61), 2);
  eq('higher-X sprite visible past overlap (OBP1 maps 2->1)', px(gb, 69, 61), 1);
}
// 5. window
{ const gb = machine();
  solid(gb, 0x8000, 0); solid(gb, 0x8010, 3);
  for (let i = 0; i < 0x400; i++) { gb.vram[0x1800 + i] = 0; gb.vram[0x1C00 + i] = 1; }
  gb.wb(0xFF4A, 72); gb.wb(0xFF4B, 87);
  gb.wb(0xFF40, 0xF1); frame(gb);
  eq('outside window', px(gb, 79, 71), 0);
  eq('inside window', px(gb, 80, 72), 3);
  eq('left of window', px(gb, 79, 100), 0);
}
// 6. ten sprites per line
{ const gb = machine();
  solid(gb, 0x8000, 0); solid(gb, 0x8010, 3);
  for (let i = 0; i < 0x400; i++) gb.vram[0x1800 + i] = 0;
  for (let i = 0; i < 12; i++) gb.oam.set([16 + 10, 8 + i * 12, 1, 0], i * 4);
  gb.wb(0xFF40, 0x93); frame(gb);
  eq('10th sprite drawn', px(gb, 9 * 12, 10), 3);
  eq('11th sprite dropped', px(gb, 10 * 12, 10), 0);
}
console.log(failures ? `${failures} FAILED` : 'all passed');
