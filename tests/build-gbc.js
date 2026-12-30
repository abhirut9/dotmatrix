// Tiny Game Boy Color test programs: paint the background with a CGB palette (red) and write 0x5A to save RAM.
const fs = require('fs');
const { makeRom, Asm } = require('./asm.js');
for (const [file, flag, title] of [['build/test-gbc-only.gbc', 0xC0, 'GBCONLY'], ['build/test-gbc-enh.gbc', 0x80, 'GBCENH']]) {
  const rom = makeRom({ type: 0x13, banks: 4, ramCode: 3, title });
  rom[0x143] = flag;
  rom.set([0xCE, 0xED, 0x66, 0x66], 0x104); // the 4-byte header signature mGBA checks to recognise a Game Boy cartridge
  const a = new Asm(rom, 0x150);
  a.b(0x31, 0xFE, 0xDF);
  a.b(0x3E, 0x0A, 0xEA, 0x00, 0x00, 0x3E, 0x5A, 0xEA, 0x00, 0xA0);   // RAM on; [A000] = 5A
  a.b(0x3E, 0x80, 0xE0, 0x68, 0x3E, 0x1F, 0xE0, 0x69, 0xAF, 0xE0, 0x69); // BG palette 0, colour 0 = red
  a.b(0x3E, 0x91, 0xE0, 0x40);
  a.label('l').jr(0x18, 'l');
  a.done();
  let x = 0; for (let i = 0x134; i <= 0x14C; i++) x = (x - rom[i] - 1) & 0xFF; rom[0x14D] = x;
  fs.writeFileSync(file, rom);
}
console.log('written');
