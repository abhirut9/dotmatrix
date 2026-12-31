# Dot Matrix

A small original Game Boy emulator that runs in the browser, written from scratch in plain JavaScript (no libraries, no WebAssembly). Game Boy Color and Game Boy Advance games also run, through [mGBA](https://mgba.io)'s WebAssembly build (see `mgba/`).

**Play:** open the site, tap **Load a .gb file** and choose a copy of a cartridge you own. Works on phones (touch D-pad and buttons) and with a keyboard.

- Arrows: D-pad · X: A · Z: B · Enter: Start · Shift: Select · hold Space: fast forward
- In-game saves are kept in your browser on your device. Nothing is uploaded. Use **Export save** in the menu for a backup `.sav` (works with other emulators too).
- Save states (the disk button): save the exact moment and come back to it. Pick a folder once and they're kept there as `.state.json` files, so clearing the browser doesn't delete them; otherwise they stay in the browser.
- GameShark codes, plus a wild-Pokémon picker for Pokémon Red, Blue, Yellow, Gold, Silver and Crystal (English versions). Cheats work on both engines for Game Boy and Game Boy Color games.
- Game Boy Color: Colour-only games (like Pokémon Crystal) run on mGBA in full colour. Colour-enhanced games (like Gold, Silver, Yellow) do too by default; switch it off in the menu to play them on Dot Matrix's own core. A save made on Dot Matrix's core carries over the first time.
- Game Boy Advance (`.gba`): loads on mGBA with L/R buttons, saves, save states and fast forward. The first time, the page reloads once to install `coi.js`, a service worker that enables the cross-origin isolation mGBA's threads need on GitHub Pages.

This site contains no games. Bring your own legally made cartridge dump (for example with a USB cartridge reader).

## What's emulated

- SM83 CPU (all opcodes, cycle counts checked against the standard reference)
- Scanline PPU: background, window, 8×8 and 8×16 sprites, priorities, STAT/LYC interrupts
- 4-channel APU (two squares with sweep/envelope, wave, noise) through Web Audio
- Timer, joypad, OAM DMA, serial stub (no link partner)
- Cartridges: ROM only, MBC1, MBC2, MBC3 with real-time clock, MBC5

Not yet: link cable, cheats for Game Boy Advance games.

## Files

- `gb.js`: the emulator core (no browser dependencies)
- `index.html`: the page: screen, controls, audio, saves, and the bridge to mGBA for GBA games
- `coi.js`: service worker that adds the cross-origin isolation headers (only installed when a GBA game is loaded)
- `mgba/`: mGBA's WebAssembly build (MPL 2.0), fetched by `.github/workflows/mgba.yml`
- `tests/`: Node tests: `node tests/cpu.test.js` (also `ppu`, `timing`, `alu`, `state`, `idle`); `node tests/build-gba.js` and `node tests/build-gbc.js` make tiny GBA and GBC test programs
