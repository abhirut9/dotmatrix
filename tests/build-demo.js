// Builds the built-in demo cartridge (an original homebrew test program).
const fs = require('fs');
const path = require('path');
const { makeRom, Asm } = require('./asm.js');

function tile(rows) {
  const out = [];
  for (const r of rows) {
    let lo = 0, hi = 0;
    for (let x = 0; x < 8; x++) {
      const c = +r[x];
      lo |= (c & 1) << (7 - x);
      hi |= ((c >> 1) & 1) << (7 - x);
    }
    out.push(lo, hi);
  }
  return out;
}

const GLYPHS = {
  D: ['XXXX.', 'X...X', 'X...X', 'X...X', 'X...X', 'X...X', 'XXXX.'],
  O: ['.XXX.', 'X...X', 'X...X', 'X...X', 'X...X', 'X...X', '.XXX.'],
  T: ['XXXXX', '..X..', '..X..', '..X..', '..X..', '..X..', '..X..'],
  M: ['X...X', 'XX.XX', 'X.X.X', 'X.X.X', 'X...X', 'X...X', 'X...X'],
  A: ['.XXX.', 'X...X', 'X...X', 'XXXXX', 'X...X', 'X...X', 'X...X'],
  R: ['XXXX.', 'X...X', 'X...X', 'XXXX.', 'X.X..', 'X..X.', 'X...X'],
  I: ['.XXX.', '..X..', '..X..', '..X..', '..X..', '..X..', '.XXX.'],
  X: ['X...X', 'X...X', '.X.X.', '..X..', '.X.X.', 'X...X', 'X...X'],
  E: ['XXXXX', 'X....', 'X....', 'XXXX.', 'X....', 'X....', 'XXXXX'],
  V: ['X...X', 'X...X', 'X...X', 'X...X', 'X...X', '.X.X.', '..X..'],
  B: ['XXXX.', 'X...X', 'X...X', 'XXXX.', 'X...X', 'X...X', 'XXXX.'],
  P: ['XXXX.', 'X...X', 'X...X', 'XXXX.', 'X....', 'X....', 'X....'],
  F: ['XXXXX', 'X....', 'X....', 'XXXX.', 'X....', 'X....', 'X....'],
  L: ['X....', 'X....', 'X....', 'X....', 'X....', 'X....', 'XXXXX'],
  ':': ['.....', '..X..', '..X..', '.....', '..X..', '..X..', '.....'],
};

// Glyph pixels in colour 0 on a colour-3 bar.
function glyphTile(g) {
  const rows = [];
  for (let y = 0; y < 8; y++) {
    let r = '';
    for (let x = 0; x < 8; x++) {
      const on = y < 7 && x >= 1 && x <= 5 && g[y][x - 1] === 'X';
      r += on ? '0' : '3';
    }
    rows.push(r);
  }
  return tile(rows);
}

const tiles = [];
tiles.push(...tile(Array(8).fill('00000000')));                     // 0 blank
tiles.push(...tile(['00000000', '00000000', '00000000', '00010000',
  '00000000', '00000000', '00000000', '00000000']));                 // 1 light square
tiles.push(...tile(['11111112', '11111112', '11111112', '11111112',
  '11111112', '11111112', '11111112', '22222222']));                 // 2 mid square, bevel
tiles.push(...tile(['00333300', '03222230', '32112223', '32122223',
  '32222223', '32222223', '03222230', '00333300']));                 // 3 ball sprite
tiles.push(...tile(Array(8).fill('33333333')));                     // 4 dark bar
const order = Object.keys(GLYPHS);
for (const k of order) tiles.push(...glyphTile(GLYPHS[k]));          // 5.. glyphs
const glyphIndex = (ch) => (ch === ' ' ? 4 : 5 + order.indexOf(ch));

function textRow(s) {
  const row = new Array(32).fill(4);
  for (let i = 0; i < s.length; i++) row[i] = glyphIndex(s[i]);
  return row;
}
const text = [...textRow('  DOT MATRIX DEMO'), ...textRow('MOVE  A:BEEP  B:FLIP')];

const rom = makeRom({ title: 'DOTMATRIX DEMO' });
rom[0x40] = 0xD9; // VBlank ISR: reti
const a = new Asm(rom, 0x150);
a.b(0xF3, 0x31, 0xFE, 0xDF);                                  // di; ld sp,$DFFE
a.label('wvb').b(0xF0, 0x44, 0xFE, 0x90).jr(0x38, 'wvb');     // wait for LY >= 144
a.b(0xAF, 0xE0, 0x40);                                        // LCD off
a.b(0x21, 0x00, 0x80).abs(0x11, 'tiles').b(0x01).w(tiles.length).abs(0xCD, 'memcpy');
a.b(0x21, 0x00, 0x9C).abs(0x11, 'text').b(0x01).w(64).abs(0xCD, 'memcpy');
// checkerboard background map
a.b(0x21, 0x00, 0x98, 0x01, 0x00, 0x04);
a.label('bg').b(0x7D, 0xE6, 0x21).jr(0x28, 't1').b(0xFE, 0x21).jr(0x28, 't1')
  .b(0x3E, 0x02).jr(0x18, 'put').label('t1').b(0x3E, 0x01)
  .label('put').b(0x22, 0x0B, 0x78, 0xB1).jr(0x20, 'bg');
// clear OAM, place ball sprite
a.b(0x21, 0x00, 0xFE, 0x06, 0xA0, 0xAF).label('oc').b(0x22, 0x05).jr(0x20, 'oc');
a.b(0x21, 0x00, 0xFE, 0x36, 80, 0x23, 0x36, 84, 0x23, 0x36, 3);
// palettes, window, sound, counters
a.b(0x3E, 0xE4, 0xE0, 0x47, 0xE0, 0x48);
a.b(0x3E, 128, 0xE0, 0x4A, 0x3E, 7, 0xE0, 0x4B);
a.b(0x3E, 0x80, 0xE0, 0x26, 0x3E, 0x77, 0xE0, 0x24, 0x3E, 0xFF, 0xE0, 0x25);
a.b(0xAF, 0xE0, 0x80, 0xE0, 0x81, 0xE0, 0x0F);
a.b(0x3E, 0xF3, 0xE0, 0x40);                                  // LCD on: win@9C00, win, tiles@8000, obj, bg
a.b(0x3E, 0x01, 0xE0, 0xFF, 0xFB);                            // IE=vblank; ei
a.label('main').b(0x76, 0x00);
a.b(0x21, 0x80, 0xFF, 0x34, 0xCB, 0x46).jr(0x20, 'ns')
  .b(0xF0, 0x43, 0x3C, 0xE0, 0x43, 0xF0, 0x42, 0x3C, 0xE0, 0x42).label('ns');
a.b(0x3E, 0x20, 0xE0, 0x00, 0xF0, 0x00, 0xF0, 0x00, 0x2F, 0xE6, 0x0F, 0x47);
a.b(0x3E, 0x10, 0xE0, 0x00, 0xF0, 0x00, 0xF0, 0x00, 0x2F, 0xE6, 0x0F, 0x4F);
a.b(0x3E, 0x30, 0xE0, 0x00);
a.b(0xCB, 0x40).jr(0x28, 'n1').b(0x21, 0x01, 0xFE, 0x34).label('n1');
a.b(0xCB, 0x48).jr(0x28, 'n2').b(0x21, 0x01, 0xFE, 0x35).label('n2');
a.b(0xCB, 0x50).jr(0x28, 'n3').b(0x21, 0x00, 0xFE, 0x35).label('n3');
a.b(0xCB, 0x58).jr(0x28, 'n4').b(0x21, 0x00, 0xFE, 0x34).label('n4');
a.b(0x21, 0x81, 0xFF, 0x7E, 0x2F, 0xA1, 0x57, 0x71);
a.b(0xCB, 0x42).jr(0x28, 'n5')
  .b(0x3E, 0x26, 0xE0, 0x10, 0x3E, 0x80, 0xE0, 0x11, 0x3E, 0xF2, 0xE0, 0x12)
  .b(0x3E, 0x00, 0xE0, 0x13, 0x3E, 0x86, 0xE0, 0x14).label('n5');
a.b(0xCB, 0x4A).jr(0x28, 'n6').b(0xF0, 0x47, 0x2F, 0xE0, 0x47).label('n6');
a.abs(0xC3, 'main');
a.label('memcpy').b(0x1A, 0x22, 0x13, 0x0B, 0x78, 0xB1).jr(0x20, 'memcpy').b(0xC9);
a.label('tiles').b(tiles);
a.label('text').b(text);
a.done();
let x = 0;
for (let i = 0x134; i <= 0x14C; i++) x = (x - rom[i] - 1) & 0xFF;
rom[0x14D] = x;

const out = path.join(__dirname, '..', 'build');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'demo.gb'), rom);
console.log('demo.gb', rom.length, 'bytes; code+data end at', a.pc.toString(16));
module.exports = rom;
