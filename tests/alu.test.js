// Exhaustive ALU check against an independently written reference (XOR-based half-carry).
const { GB } = require('../gb.js');
const { makeRom } = require('./asm.js');
const gb = new GB(makeRom());
let bad = 0;
function ref(op, a, v, cin) {
  let r, n = 0, h, c;
  switch (op) {
    case 0: r = a + v; h = (a ^ v ^ r) & 0x10; c = r & 0x100; break;
    case 1: r = a + v + cin; h = (a ^ v ^ r) & 0x10; c = r & 0x100; break;
    case 2: case 7: r = a - v; h = (a ^ v ^ r) & 0x10; c = r & 0x100; n = 1; break;
    case 3: r = a - v - cin; h = (a ^ v ^ r) & 0x10; c = r & 0x100; n = 1; break;
    case 4: r = a & v; h = 1; c = 0; break;
    case 5: r = a ^ v; h = 0; c = 0; break;
    case 6: r = a | v; h = 0; c = 0; break;
  }
  const res = r & 0xFF;
  const f = (res ? 0 : 0x80) | (n ? 0x40 : 0) | (h ? 0x20 : 0) | (c ? 0x10 : 0);
  return [op === 7 ? a : res, f];
}
for (let op = 0; op < 8; op++)
  for (let a = 0; a < 256; a++)
    for (let v = 0; v < 256; v++)
      for (const cin of [0, 1]) {
        gb.a = a; gb.f = cin ? 0x10 : 0;
        gb.alu(op, v);
        const [ra, rf] = ref(op, a, v, cin);
        if (gb.a !== ra || gb.f !== rf) { if (bad++ < 5) console.log('ALU mismatch', op, a, v, cin, gb.a, gb.f, ra, rf); }
      }
// DAA: verify that ADD/SUB of two BCD numbers followed by DAA gives the BCD result
const bcd = (x) => ((x / 10) | 0) * 16 + (x % 10);
for (let x = 0; x < 100; x++)
  for (let y = 0; y < 100; y++) {
    gb.a = bcd(x); gb.f = 0; gb.alu(0, bcd(y));
    gb.pc = 0x150; gb.cart.rom[0x150] = 0x27; gb.exec();
    const s = x + y;
    if (gb.a !== bcd(s % 100) || !!(gb.f & 0x10) !== (s >= 100)) { if (bad++ < 10) console.log('DAA add', x, y, gb.a.toString(16)); }
    gb.a = bcd(x); gb.f = 0; gb.alu(2, bcd(y));
    gb.pc = 0x150; gb.exec();
    const d = x - y;
    if (gb.a !== bcd((d + 100) % 100) || !!(gb.f & 0x10) !== (d < 0)) { if (bad++ < 10) console.log('DAA sub', x, y, gb.a.toString(16)); }
  }
console.log(bad ? `FAIL ${bad} mismatches` : 'ok   8 ALU ops x 131072 inputs match reference; DAA correct for all 20000 BCD add/sub pairs');
