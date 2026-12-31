// Test cartridges for the Gen 2 wild Pokémon picker, titled like the real games so the picker shows up.
// Each frame the program reads the byte the cheat targets (WRAM bank 1, which the real games keep selected),
// clears it, and paints the screen: green (white on Dot Matrix's own core) if it read 0x9B, Cyndaquil;
// red (black) otherwise. It also counts frames in WRAM and copies the count's high byte to save RAM every
// 256 frames, so a test can tell a game that carried on from one that was restarted.
const fs = require('fs');
const { makeRom, Asm } = require('./asm.js');
const games = [
  ['build/test-crystal.gbc', 0xC0, 'PM_CRYSTAL', 0xD204],
  ['build/test-gold.gbc', 0x80, 'POKEMON_GLD', 0xD0ED],
];
for (const [file, flag, title, addr] of games) {
  const rom = makeRom({ type: 0x10, banks: 4, ramCode: 3, title });
  rom[0x143] = flag;
  rom[0x14A] = 0x01; // not Japanese
  rom.set([0xCE, 0xED, 0x66, 0x66], 0x104); // header signature mGBA checks
  const lo = addr & 0xFF, hi = addr >> 8;
  const a = new Asm(rom, 0x150);
  a.b(0x31, 0xFE, 0xDF);
  a.b(0x3E, 0x0A, 0xEA, 0x00, 0x00);                 // save RAM on
  a.b(0xAF, 0xEA, 0x00, 0xC0, 0xEA, 0x01, 0xC0);     // frame counter = 0
  a.b(0x3E, 0x01, 0xE0, 0x70);                       // WRAM bank 1
  a.b(0x3E, 0x91, 0xE0, 0x40);                       // LCD on
  a.label('loop');
  a.label('w1').b(0xF0, 0x44, 0xFE, 0x40).jr(0x20, 'w1'); // wait for LY 64
  a.b(0xFA, lo, hi, 0x47);                           // b = [addr]
  a.b(0xAF, 0xEA, lo, hi);                           // [addr] = 0
  a.b(0x21, 0x00, 0xC0, 0x34).jr(0x20, 'w2');        // count; every 256 frames:
  a.b(0x2C, 0x34, 0x7E, 0xEA, 0x00, 0xA0);           //   [A000] = high byte
  a.label('w2').b(0xF0, 0x44, 0xFE, 0x91).jr(0x20, 'w2'); // wait for VBlank
  a.b(0x3E, 0x80, 0xE0, 0x68);                       // BG palette 0, colour 0
  a.b(0x78, 0xFE, 0x9B).jr(0x28, 'green');
  a.b(0x3E, 0x1F, 0xE0, 0x69, 0xAF, 0xE0, 0x69);     // red
  a.b(0x3E, 0xFF, 0xE0, 0x47);                       // DMG: black
  a.jr(0x18, 'loop');
  a.label('green');
  a.b(0x3E, 0xE0, 0xE0, 0x69, 0x3E, 0x03, 0xE0, 0x69); // green
  a.b(0xAF, 0xE0, 0x47);                             // DMG: white
  a.jr(0x18, 'loop');
  a.done();
  let x = 0; for (let i = 0x134; i <= 0x14C; i++) x = (x - rom[i] - 1) & 0xFF; rom[0x14D] = x;
  fs.writeFileSync(file, rom);
}
console.log('written');
