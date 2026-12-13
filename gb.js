/*
 * Dot Matrix — a small original-Game-Boy (DMG) emulator.
 * Core: SM83 CPU, memory map, cartridge chips (MBC1/2/3/5), timer,
 * scanline PPU, 4-channel APU, joypad. No boot ROM: starts in post-boot state.
 */
(function (root) {
  'use strict';

  const CLOCK = 4194304;
  const FRAME_CYCLES = 70224;
  const FZ = 0x80, FN = 0x40, FH = 0x20, FC = 0x10;

  /* ------------------------------------------------------------------ */
  /* Cartridge                                                            */
  /* ------------------------------------------------------------------ */
  function readTitle(rom) {
    let s = '';
    for (let i = 0x134; i < 0x144; i++) {
      const c = rom[i];
      if (c === 0) break;
      if (i >= 0x13F && rom[0x143] & 0x80) break; // CGB-era header: title is shorter
      if (c >= 32 && c < 127) s += String.fromCharCode(c);
    }
    return s.trim() || 'UNTITLED';
  }

  class Cart {
    constructor(src) {
      const banks = Math.max(2, Math.ceil(src.length / 0x4000));
      const rom = new Uint8Array(banks * 0x4000).fill(0xFF);
      rom.set(src);
      this.rom = rom;
      this.romBanks = banks;
      const type = rom[0x147];
      this.type = type;
      this.title = readTitle(rom);
      this.cgbOnly = rom[0x143] === 0xC0;
      this.japan = rom[0x14A] === 0x00;
      const ramSizes = [0, 0x800, 0x2000, 0x8000, 0x20000, 0x10000];
      let ramSize = ramSizes[rom[0x149]] || 0;
      this.unsupported = false;
      if (type === 0x00 || type === 0x08 || type === 0x09) this.mbc = 0;
      else if (type >= 0x01 && type <= 0x03) this.mbc = 1;
      else if (type === 0x05 || type === 0x06) { this.mbc = 2; ramSize = 512; }
      else if (type >= 0x0F && type <= 0x13) this.mbc = 3;
      else if (type >= 0x19 && type <= 0x1E) this.mbc = 5;
      else { this.mbc = 5; this.unsupported = true; }
      if (this.mbc === 3 && ramSize === 0 && (type === 0x10 || type === 0x12 || type === 0x13)) ramSize = 0x8000;
      this.hasBattery = [0x03, 0x06, 0x09, 0x0F, 0x10, 0x13, 0x1B, 0x1E].includes(type);
      this.hasRtc = type === 0x0F || type === 0x10;
      this.ram = new Uint8Array(ramSize);
      this.ramMask = ramSize ? ramSize - 1 : 0;
      this.ramEnabled = this.mbc === 0;
      this.romBank = 1; this.ramBank = 0; this.bank2 = 0; this.mode = 0;
      this.rtcSel = -1; this.latchPrev = 0xFF;
      this.rtc = { base: Date.now(), frozen: 0, halt: false, carry: false };
      this.rtcLatched = [0, 0, 0, 0, 0];
      this.dirty = false;
      const g = (rom[0x14E] << 8) | rom[0x14F];
      this.key = this.title.replace(/[^A-Za-z0-9]+/g, '-') + '-' + g.toString(16).padStart(4, '0');
      this.updateBanks();
    }

    updateBanks() {
      let b0 = 0, b1 = 1;
      switch (this.mbc) {
        case 1: {
          b1 = (this.bank2 << 5) | ((this.romBank & 0x1F) || 1);
          if (this.mode === 1) b0 = this.bank2 << 5;
          break;
        }
        case 2: b1 = (this.romBank & 0x0F) || 1; break;
        case 3: b1 = (this.romBank & 0x7F) || 1; break;
        case 5: b1 = this.romBank & 0x1FF; break;
      }
      this.rom0Off = (b0 % this.romBanks) << 14;
      this.rom1Off = (b1 % this.romBanks) << 14;
      let rb = 0;
      if (this.mbc === 1) rb = this.mode === 1 ? this.bank2 : 0;
      else if (this.mbc === 3 || this.mbc === 5) rb = this.ramBank;
      this.ramOff = (rb << 13) & this.ramMask;
    }

    writeCtrl(a, v) {
      switch (this.mbc) {
        case 1:
          if (a < 0x2000) this.ramEnabled = (v & 0x0F) === 0x0A;
          else if (a < 0x4000) this.romBank = v & 0x1F;
          else if (a < 0x6000) this.bank2 = v & 3;
          else this.mode = v & 1;
          break;
        case 2:
          if (a < 0x4000) {
            if (a & 0x100) this.romBank = v & 0x0F;
            else this.ramEnabled = (v & 0x0F) === 0x0A;
          }
          break;
        case 3:
          if (a < 0x2000) this.ramEnabled = (v & 0x0F) === 0x0A;
          else if (a < 0x4000) this.romBank = v & 0x7F;
          else if (a < 0x6000) {
            if (v <= 7) { this.ramBank = v; this.rtcSel = -1; }
            else if (v >= 8 && v <= 0x0C) this.rtcSel = v - 8;
          } else {
            if (this.latchPrev === 0 && v === 1) this.latchRtc();
            this.latchPrev = v;
          }
          break;
        case 5:
          if (a < 0x2000) this.ramEnabled = (v & 0x0F) === 0x0A;
          else if (a < 0x3000) this.romBank = (this.romBank & 0x100) | v;
          else if (a < 0x4000) this.romBank = (this.romBank & 0xFF) | ((v & 1) << 8);
          else if (a < 0x6000) this.ramBank = v & 0x0F;
          break;
      }
      this.updateBanks();
    }

    readRam(a) {
      if (!this.ramEnabled) return 0xFF;
      if (this.rtcSel >= 0 && this.mbc === 3) return this.rtcLatched[this.rtcSel];
      if (this.mbc === 2) return 0xF0 | this.ram[a & 0x1FF];
      if (!this.ram.length) return 0xFF;
      return this.ram[(this.ramOff | (a & 0x1FFF)) & this.ramMask];
    }

    writeRam(a, v) {
      if (!this.ramEnabled) return;
      if (this.rtcSel >= 0 && this.mbc === 3) { this.writeRtc(this.rtcSel, v); this.dirty = true; return; }
      if (this.mbc === 2) { this.ram[a & 0x1FF] = v & 0x0F; this.dirty = true; return; }
      if (!this.ram.length) return;
      const i = (this.ramOff | (a & 0x1FFF)) & this.ramMask;
      if (this.ram[i] !== v) { this.ram[i] = v; this.dirty = true; }
    }

    rtcSeconds() {
      return this.rtc.halt ? this.rtc.frozen : Math.max(0, Math.floor((Date.now() - this.rtc.base) / 1000));
    }

    latchRtc() {
      let t = this.rtcSeconds();
      let days = Math.floor(t / 86400);
      if (days > 511) {
        this.rtc.carry = true;
        const wrap = Math.floor(days / 512) * 512 * 86400;
        if (this.rtc.halt) this.rtc.frozen -= wrap; else this.rtc.base += wrap * 1000;
        t -= wrap; days &= 511;
      }
      this.rtcLatched = [t % 60, Math.floor(t / 60) % 60, Math.floor(t / 3600) % 24, days & 0xFF,
        ((days >> 8) & 1) | (this.rtc.halt ? 0x40 : 0) | (this.rtc.carry ? 0x80 : 0)];
    }

    writeRtc(sel, v) {
      const t = this.rtcSeconds();
      let s = t % 60, m = Math.floor(t / 60) % 60, h = Math.floor(t / 3600) % 24, d = Math.floor(t / 86400) & 511;
      let halt = this.rtc.halt;
      if (sel === 0) s = (v & 0x3F) % 60;
      else if (sel === 1) m = (v & 0x3F) % 60;
      else if (sel === 2) h = (v & 0x1F) % 24;
      else if (sel === 3) d = (d & 0x100) | v;
      else { d = (d & 0xFF) | ((v & 1) << 8); halt = !!(v & 0x40); this.rtc.carry = !!(v & 0x80); }
      const total = ((d * 24 + h) * 60 + m) * 60 + s;
      this.rtc.halt = halt;
      if (halt) this.rtc.frozen = total; else this.rtc.base = Date.now() - total * 1000;
      this.rtcLatched[sel] = v;
    }

    getSave() {
      return { ram: this.ram.slice(), rtc: this.hasRtc ? Object.assign({}, this.rtc) : null };
    }

    loadSave(ram, rtc) {
      if (ram && this.ram.length) this.ram.set(ram.subarray(0, Math.min(ram.length, this.ram.length)));
      if (rtc && this.hasRtc) {
        this.rtc.base = +rtc.base || Date.now();
        this.rtc.frozen = +rtc.frozen || 0;
        this.rtc.halt = !!rtc.halt;
        this.rtc.carry = !!rtc.carry;
      }
      this.dirty = false;
    }
  }

  /* ------------------------------------------------------------------ */
  /* APU                                                                  */
  /* ------------------------------------------------------------------ */
  const DUTY = [
    [0, 0, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 1, 1, 1],
    [0, 1, 1, 1, 1, 1, 1, 0],
  ];
  const NOISE_DIV = [8, 16, 32, 48, 64, 80, 96, 112];
  const APU_MASK = [
    0x80, 0x3F, 0x00, 0xFF, 0xBF,
    0xFF, 0x3F, 0x00, 0xFF, 0xBF,
    0x7F, 0xFF, 0x9F, 0xFF, 0xBF,
    0xFF, 0xFF, 0x00, 0x00, 0xBF,
    0x00, 0x00, 0x70,
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
  ];

  function newChannel() {
    return {
      enabled: false, dac: false, length: 0, lengthEn: false, freq: 0, timer: 8192,
      duty: 0, dutyPos: 0, vol: 0, envInit: 0, envUp: false, envPer: 0, envTimer: 0,
      sweepPer: 0, sweepNeg: false, sweepShift: 0, sweepTimer: 0, sweepOn: false, shadow: 0, negUsed: false,
      pos: 0, volCode: 0, lfsr: 0x7FFF, shift: 0, width: false, div: 0,
    };
  }

  class APU {
    constructor() {
      this.regs = new Uint8Array(0x30);
      this.ch = [newChannel(), newChannel(), newChannel(), newChannel()];
      this.on = true;
      this.seqStep = 0;
      this.capture = false;
      this.buf = new Float32Array(32768);
      this.bufLen = 0;
      this.setSampleRate(48000);
      this.capL = 0; this.capR = 0;
      this.regs[0x14] = 0x77; this.regs[0x15] = 0xF3;
    }

    setSampleRate(rate) {
      this.sampleRate = rate;
      this.cyclesPerSample = CLOCK / rate;
      this.sampleClock = 0;
      this.hpf = Math.pow(0.999958, this.cyclesPerSample);
    }

    take() {
      const out = this.buf.slice(0, this.bufLen);
      this.bufLen = 0;
      return out;
    }

    read(a) {
      const r = a - 0xFF10;
      if (a >= 0xFF30) return this.regs[r];
      if (a === 0xFF26) {
        let v = 0x70 | (this.on ? 0x80 : 0);
        for (let i = 0; i < 4; i++) if (this.ch[i].enabled) v |= 1 << i;
        return v;
      }
      return this.regs[r] | APU_MASK[r];
    }

    env(c, v) {
      c.envInit = v >> 4; c.envUp = !!(v & 8); c.envPer = v & 7;
      c.dac = (v & 0xF8) !== 0;
      if (!c.dac) c.enabled = false;
    }

    write(a, v) {
      const r = a - 0xFF10;
      if (a >= 0xFF30) { this.regs[r] = v; return; }
      if (a === 0xFF26) {
        const was = this.on;
        this.on = !!(v & 0x80);
        if (was && !this.on) {
          for (let i = 0; i < 0x16; i++) this.regs[i] = 0;
          for (let i = 0; i < 4; i++) {
            const c = this.ch[i];
            c.enabled = false; c.dac = false; c.lengthEn = false; c.freq = 0; c.duty = 0;
            c.envInit = 0; c.envPer = 0; c.envUp = false; c.vol = 0;
          }
        } else if (!was && this.on) {
          this.seqStep = 0;
        }
        return;
      }
      if (!this.on) return;
      this.regs[r] = v;
      const [s1, s2, w, n] = this.ch;
      switch (a) {
        case 0xFF10:
          s1.sweepPer = (v >> 4) & 7; s1.sweepNeg = !!(v & 8); s1.sweepShift = v & 7;
          if (!s1.sweepNeg && s1.negUsed) s1.enabled = false;
          break;
        case 0xFF11: s1.duty = v >> 6; s1.length = 64 - (v & 0x3F); break;
        case 0xFF12: this.env(s1, v); break;
        case 0xFF13: s1.freq = (s1.freq & 0x700) | v; break;
        case 0xFF14:
          s1.freq = (s1.freq & 0xFF) | ((v & 7) << 8); s1.lengthEn = !!(v & 0x40);
          if (v & 0x80) this.trigger(0);
          break;
        case 0xFF16: s2.duty = v >> 6; s2.length = 64 - (v & 0x3F); break;
        case 0xFF17: this.env(s2, v); break;
        case 0xFF18: s2.freq = (s2.freq & 0x700) | v; break;
        case 0xFF19:
          s2.freq = (s2.freq & 0xFF) | ((v & 7) << 8); s2.lengthEn = !!(v & 0x40);
          if (v & 0x80) this.trigger(1);
          break;
        case 0xFF1A: w.dac = !!(v & 0x80); if (!w.dac) w.enabled = false; break;
        case 0xFF1B: w.length = 256 - v; break;
        case 0xFF1C: w.volCode = (v >> 5) & 3; break;
        case 0xFF1D: w.freq = (w.freq & 0x700) | v; break;
        case 0xFF1E:
          w.freq = (w.freq & 0xFF) | ((v & 7) << 8); w.lengthEn = !!(v & 0x40);
          if (v & 0x80) this.trigger(2);
          break;
        case 0xFF20: n.length = 64 - (v & 0x3F); break;
        case 0xFF21: this.env(n, v); break;
        case 0xFF22: n.shift = v >> 4; n.width = !!(v & 8); n.div = v & 7; break;
        case 0xFF23:
          n.lengthEn = !!(v & 0x40);
          if (v & 0x80) this.trigger(3);
          break;
      }
    }

    noisePeriod(n) { return NOISE_DIV[n.div] << n.shift; }

    trigger(i) {
      const c = this.ch[i];
      c.enabled = c.dac;
      if (c.length === 0) c.length = i === 2 ? 256 : 64;
      if (i === 2) {
        c.timer = (2048 - c.freq) * 2 + 6;
        c.pos = 0;
      } else {
        c.vol = c.envInit;
        c.envTimer = c.envPer || 8;
        if (i === 3) { c.timer = this.noisePeriod(c); c.lfsr = 0x7FFF; }
        else c.timer = (2048 - c.freq) * 4;
      }
      if (i === 0) {
        c.shadow = c.freq;
        c.sweepTimer = c.sweepPer || 8;
        c.sweepOn = !!(c.sweepPer || c.sweepShift);
        c.negUsed = false;
        if (c.sweepShift) this.sweepCalc(c);
      }
    }

    sweepCalc(c) {
      const d = c.shadow >> c.sweepShift;
      let nf;
      if (c.sweepNeg) { nf = c.shadow - d; c.negUsed = true; } else nf = c.shadow + d;
      if (nf > 2047) c.enabled = false;
      return nf;
    }

    frameSeq() {
      if (!this.on) return;
      const s = this.seqStep;
      this.seqStep = (s + 1) & 7;
      if (!(s & 1)) {
        for (let i = 0; i < 4; i++) {
          const c = this.ch[i];
          if (c.lengthEn && c.length > 0 && --c.length === 0) c.enabled = false;
        }
      }
      if (s === 2 || s === 6) {
        const c = this.ch[0];
        if (--c.sweepTimer <= 0) {
          c.sweepTimer = c.sweepPer || 8;
          if (c.sweepOn && c.sweepPer) {
            const nf = this.sweepCalc(c);
            if (nf <= 2047 && c.sweepShift) {
              c.freq = c.shadow = nf;
              this.regs[3] = nf & 0xFF; this.regs[4] = (this.regs[4] & 0xF8) | (nf >> 8);
              this.sweepCalc(c);
            }
          }
        }
      }
      if (s === 7) {
        for (const i of [0, 1, 3]) {
          const c = this.ch[i];
          if (c.envPer && --c.envTimer <= 0) {
            c.envTimer = c.envPer;
            if (c.envUp) { if (c.vol < 15) c.vol++; } else if (c.vol > 0) c.vol--;
          }
        }
      }
    }

    // Advance the sound hardware. Waveform timers only matter for what you hear, so when
    // nobody is listening (muted, paused) they're skipped entirely to save battery.
    tick(cyc) {
      if (!this.capture) return;
      while (cyc > 0) {
        let d = Math.ceil(this.cyclesPerSample - this.sampleClock);
        if (d < 1) d = 1;
        if (d > cyc) d = cyc;
        if (this.on) this.advance(d);
        this.sampleClock += d; cyc -= d;
        if (this.sampleClock >= this.cyclesPerSample) { this.sampleClock -= this.cyclesPerSample; this.mix(); }
      }
    }

    advance(cyc) {
      {
        const ch = this.ch;
        for (let i = 0; i < 2; i++) {
          const c = ch[i];
          c.timer -= cyc;
          while (c.timer <= 0) { c.timer += (2048 - c.freq) * 4; c.dutyPos = (c.dutyPos + 1) & 7; }
        }
        const w = ch[2];
        w.timer -= cyc;
        while (w.timer <= 0) { w.timer += (2048 - w.freq) * 2; w.pos = (w.pos + 1) & 31; }
        const n = ch[3];
        n.timer -= cyc;
        while (n.timer <= 0) {
          n.timer += this.noisePeriod(n);
          const x = (n.lfsr ^ (n.lfsr >> 1)) & 1;
          n.lfsr = (n.lfsr >> 1) | (x << 14);
          if (n.width) n.lfsr = (n.lfsr & ~0x40) | (x << 6);
        }
      }
    }

    mix() {
      let l = 0, r = 0;
      if (this.on) {
        const nr51 = this.regs[0x15], nr50 = this.regs[0x14];
        for (let i = 0; i < 4; i++) {
          const c = this.ch[i];
          if (!c.dac) continue;
          let d = 0;
          if (c.enabled) {
            if (i < 2) d = DUTY[c.duty][c.dutyPos] ? c.vol : 0;
            else if (i === 2) {
              const b = this.regs[0x20 + (c.pos >> 1)];
              const smp = (c.pos & 1) ? b & 0x0F : b >> 4;
              d = c.volCode ? smp >> (c.volCode - 1) : 0;
            } else d = (~c.lfsr & 1) ? c.vol : 0;
          }
          const an = d / 7.5 - 1;
          if (nr51 & (0x10 << i)) l += an;
          if (nr51 & (1 << i)) r += an;
        }
        l *= ((nr50 >> 4) & 7) + 1;
        r *= (nr50 & 7) + 1;
        l /= 32; r /= 32;
      }
      const ol = l - this.capL; this.capL = l - ol * this.hpf;
      const or = r - this.capR; this.capR = r - or * this.hpf;
      if (this.bufLen < this.buf.length - 1) {
        this.buf[this.bufLen++] = ol;
        this.buf[this.bufLen++] = or;
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* The machine                                                          */
  /* ------------------------------------------------------------------ */
  const TIMER_BITS = [1 << 9, 1 << 3, 1 << 5, 1 << 7];
  const STATE_FIELDS = ['a', 'f', 'b', 'c', 'd', 'e', 'h', 'l', 'sp', 'pc', 'ime', 'imeDelay', 'halted', 'haltBug', 'locked',
    'ie', 'if', 'divCounter', 'tima', 'tma', 'tac', 'joypSel', 'sb', 'sc', 'serialCycles',
    'lcdc', 'stat', 'scy', 'scx', 'ly', 'lyc', 'bgp', 'obp0', 'obp1', 'wy', 'wx', 'dma',
    'mode', 'dot', 'winLine', 'statLine', 'frameBudget', 'frames'];
  // Screen buffers hold shades 0-3: store four pixels per byte.
  function pack2(src) {
    const out = new Uint8Array(src.length >> 2);
    for (let i = 0; i < out.length; i++) {
      const j = i << 2;
      out[i] = (src[j] & 3) | ((src[j + 1] & 3) << 2) | ((src[j + 2] & 3) << 4) | ((src[j + 3] & 3) << 6);
    }
    return out;
  }
  function unpack2(src, dst) {
    for (let i = 0; i < src.length; i++) {
      const v = src[i], j = i << 2;
      dst[j] = v & 3; dst[j + 1] = (v >> 2) & 3; dst[j + 2] = (v >> 4) & 3; dst[j + 3] = v >> 6;
    }
    return dst;
  }
  const KEYS = { right: 0, left: 1, up: 2, down: 3, a: 4, b: 5, select: 6, start: 7 };

  class GB {
    constructor(romBytes) {
      this.cart = new Cart(romBytes);
      this.vram = new Uint8Array(0x2000);
      this.wram = new Uint8Array(0x2000);
      this.oam = new Uint8Array(0xA0);
      this.hram = new Uint8Array(0x7F);
      this.apu = new APU();
      this.back = new Uint8Array(160 * 144);
      this.front = new Uint8Array(160 * 144);
      this.lineBuf = new Uint8Array(160);
      this.spriteMask = new Uint8Array(160);
      this.keys = 0;
      this.cheats = []; // parsed GameShark codes, re-applied every VBlank
      this.idleSkip = true;
      this.sel = [];
      this.reset();
    }

    reset() {
      // CPU state right after the boot ROM hands over (DMG)
      this.a = 0x01; this.f = 0xB0; this.b = 0x00; this.c = 0x13;
      this.d = 0x00; this.e = 0xD8; this.h = 0x01; this.l = 0x4D;
      this.sp = 0xFFFE; this.pc = 0x0100;
      this.ime = false; this.imeDelay = 0; this.halted = false; this.haltBug = false; this.locked = false;
      this.ie = 0; this.if = 0x01;
      this.divCounter = 0xABCC; this.tima = 0; this.tma = 0; this.tac = 0;
      this.joypSel = 0x30; this.sb = 0; this.sc = 0; this.serialCycles = 0;
      this.lcdc = 0x91; this.stat = 0; this.scy = 0; this.scx = 0; this.ly = 0; this.lyc = 0;
      this.bgp = 0xFC; this.obp0 = 0xFF; this.obp1 = 0xFF; this.wy = 0; this.wx = 0; this.dma = 0xFF;
      this.mode = 2; this.dot = 0; this.winLine = 0; this.statLine = false;
      this.frameBudget = 0; this.frames = 0;
      this.vram.fill(0); this.wram.fill(0); this.oam.fill(0); this.hram.fill(0);
      this.back.fill(0); this.front.fill(0);
    }

    /* ---------------- memory ---------------- */
    rb(a) {
      if (a < 0x4000) return this.cart.rom[this.cart.rom0Off | a];
      if (a < 0x8000) return this.cart.rom[this.cart.rom1Off | (a & 0x3FFF)];
      if (a < 0xA000) return this.vram[a & 0x1FFF];
      if (a < 0xC000) return this.cart.readRam(a);
      if (a < 0xFE00) return this.wram[a & 0x1FFF];
      if (a < 0xFEA0) return this.oam[a - 0xFE00];
      if (a < 0xFF00) return 0xFF;
      if (a < 0xFF80) return this.readIO(a);
      if (a < 0xFFFF) return this.hram[a - 0xFF80];
      return this.ie;
    }

    wb(a, v) {
      v &= 0xFF;
      if (a < 0x8000) this.cart.writeCtrl(a, v);
      else if (a < 0xA000) this.vram[a & 0x1FFF] = v;
      else if (a < 0xC000) this.cart.writeRam(a, v);
      else if (a < 0xFE00) this.wram[a & 0x1FFF] = v;
      else if (a < 0xFEA0) this.oam[a - 0xFE00] = v;
      else if (a < 0xFF00) { /* unusable */ }
      else if (a < 0xFF80) this.writeIO(a, v);
      else if (a < 0xFFFF) this.hram[a - 0xFF80] = v;
      else this.ie = v;
    }

    readIO(a) {
      switch (a) {
        case 0xFF00: {
          let low = 0x0F;
          if (!(this.joypSel & 0x10)) low &= ~this.keys & 0x0F;
          if (!(this.joypSel & 0x20)) low &= ~(this.keys >> 4) & 0x0F;
          return 0xC0 | this.joypSel | low;
        }
        case 0xFF01: return this.sb;
        case 0xFF02: return this.sc | 0x7E;
        case 0xFF04: return (this.divCounter >> 8) & 0xFF;
        case 0xFF05: return this.tima;
        case 0xFF06: return this.tma;
        case 0xFF07: return this.tac | 0xF8;
        case 0xFF0F: return this.if | 0xE0;
        case 0xFF40: return this.lcdc;
        case 0xFF41: {
          const on = this.lcdc & 0x80;
          return 0x80 | this.stat | (on && this.ly === this.lyc ? 4 : 0) | (on ? this.mode : 0);
        }
        case 0xFF42: return this.scy;
        case 0xFF43: return this.scx;
        case 0xFF44: return this.ly;
        case 0xFF45: return this.lyc;
        case 0xFF46: return this.dma;
        case 0xFF47: return this.bgp;
        case 0xFF48: return this.obp0;
        case 0xFF49: return this.obp1;
        case 0xFF4A: return this.wy;
        case 0xFF4B: return this.wx;
      }
      if (a >= 0xFF10 && a < 0xFF40) return this.apu.read(a);
      return 0xFF;
    }

    writeIO(a, v) {
      switch (a) {
        case 0xFF00: this.joypSel = v & 0x30; return;
        case 0xFF01: this.sb = v; return;
        case 0xFF02:
          this.sc = v & 0x81;
          if ((v & 0x81) === 0x81) this.serialCycles = 4096; // no link partner: shifts in 0xFF
          return;
        case 0xFF04: {
          const bit = TIMER_BITS[this.tac & 3];
          if ((this.tac & 4) && (this.divCounter & bit)) this.incTima();
          if (this.divCounter & 0x1000) this.apu.frameSeq();
          this.divCounter = 0;
          return;
        }
        case 0xFF05: this.tima = v; return;
        case 0xFF06: this.tma = v; return;
        case 0xFF07: this.tac = v & 7; return;
        case 0xFF0F: this.if = v & 0x1F; return;
        case 0xFF40: {
          const was = this.lcdc & 0x80;
          this.lcdc = v;
          if (was && !(v & 0x80)) {
            this.ly = 0; this.dot = 0; this.mode = 0; this.winLine = 0;
            this.back.fill(0); this.front.fill(0); this.frames++;
            this.statLine = false;
          } else if (!was && (v & 0x80)) {
            this.ly = 0; this.dot = 0; this.mode = 2; this.winLine = 0;
            this.updateStat();
          }
          return;
        }
        case 0xFF41: this.stat = v & 0x78; this.updateStat(); return;
        case 0xFF42: this.scy = v; return;
        case 0xFF43: this.scx = v; return;
        case 0xFF44: return;
        case 0xFF45: this.lyc = v; this.updateStat(); return;
        case 0xFF46: {
          this.dma = v;
          const src = v << 8;
          for (let i = 0; i < 0xA0; i++) this.oam[i] = this.rb(src + i);
          return;
        }
        case 0xFF47: this.bgp = v; return;
        case 0xFF48: this.obp0 = v; return;
        case 0xFF49: this.obp1 = v; return;
        case 0xFF4A: this.wy = v; return;
        case 0xFF4B: this.wx = v; return;
      }
      if (a >= 0xFF10 && a < 0xFF40) this.apu.write(a, v);
    }

    setKey(name, down) {
      const bit = 1 << KEYS[name];
      if (down) {
        if (!(this.keys & bit)) this.if |= 0x10;
        this.keys |= bit;
      } else this.keys &= ~bit;
    }

    /* ---------------- cheats ---------------- */
    // Like the real GameShark: poke each value into memory once per frame, at VBlank.
    applyCheats() {
      for (const c of this.cheats) {
        if (c.bank >= 0) {
          const cart = this.cart;
          if (!cart.ram.length) continue;
          const i = ((c.bank << 13) | (c.addr & 0x1FFF)) & cart.ramMask;
          if (cart.ram[i] !== c.value) { cart.ram[i] = c.value; cart.dirty = true; }
        } else this.wb(c.addr, c.value);
      }
    }

    /* ---------------- timer ---------------- */
    incTima() {
      this.tima++;
      if (this.tima > 0xFF) { this.tima = this.tma; this.if |= 4; }
    }

    // TIMA ticks on each falling edge of one DIV bit, and the sound sequencer on bit 12:
    // count the edges crossed instead of walking every cycle.
    tickTimer(cyc) {
      const old = this.divCounter, now = old + cyc;
      this.divCounter = now & 0xFFFF;
      if (this.tac & 4) {
        const per = TIMER_BITS[this.tac & 3] << 1;
        for (let n = Math.floor(now / per) - Math.floor(old / per); n > 0; n--) this.incTima();
      }
      for (let n = (now >> 13) - (old >> 13); n > 0; n--) this.apu.frameSeq();
    }

    // While the CPU is halted nothing happens until the next hardware event, so jump
    // straight to it instead of stepping 4 cycles at a time. Each jump ends exactly where
    // stepping would have seen the event, so the result is identical.
    idleCycles() {
      let n = this.frameBudget > 0 ? this.frameBudget : 4;
      if (!this.idleSkip) return 4;
      if (this.lcdc & 0x80) {
        const next = this.ly >= 144 ? 456 : this.mode === 2 ? 80 : this.mode === 3 ? 252 : 456;
        n = Math.min(n, next - this.dot);
      }
      const div = this.divCounter;
      n = Math.min(n, 0x2000 - (div & 0x1FFF));
      if (this.tac & 4) {
        const per = TIMER_BITS[this.tac & 3] << 1;
        n = Math.min(n, per - (div & (per - 1)) + (0xFF - this.tima) * per);
      }
      if (this.serialCycles > 0) n = Math.min(n, this.serialCycles);
      return n < 4 ? 4 : n;
    }

    /* ---------------- PPU ---------------- */
    updateStat() {
      if (!(this.lcdc & 0x80)) { this.statLine = false; return; }
      const s = this.stat;
      const line = ((s & 0x40) && this.ly === this.lyc) ||
        ((s & 0x08) && this.mode === 0) ||
        ((s & 0x10) && this.mode === 1) ||
        ((s & 0x20) && this.mode === 2);
      if (line && !this.statLine) this.if |= 2;
      this.statLine = !!line;
    }

    ppuTick(cyc) {
      if (!(this.lcdc & 0x80)) return;
      this.dot += cyc;
      for (;;) {
        if (this.ly < 144) {
          if (this.mode === 2) {
            if (this.dot < 80) break;
            this.mode = 3; this.updateStat();
          } else if (this.mode === 3) {
            if (this.dot < 252) break;
            this.mode = 0; this.renderLine(); this.updateStat();
          } else {
            if (this.dot < 456) break;
            this.dot -= 456; this.ly++;
            if (this.ly === 144) {
              if (this.cheats.length) this.applyCheats();
              this.mode = 1; this.if |= 1;
              this.front.set(this.back); this.frames++;
            } else this.mode = 2;
            this.updateStat();
          }
        } else {
          if (this.dot < 456) break;
          this.dot -= 456; this.ly++;
          if (this.ly > 153) { this.ly = 0; this.mode = 2; this.winLine = 0; }
          this.updateStat();
        }
      }
    }

    renderLine() {
      const ly = this.ly, lcdc = this.lcdc, vram = this.vram;
      const line = this.lineBuf, out = this.back, base = ly * 160;
      if (lcdc & 1) {
        const unsignedTiles = lcdc & 0x10;
        const bgMap = (lcdc & 0x08) ? 0x1C00 : 0x1800;
        const winMap = (lcdc & 0x40) ? 0x1C00 : 0x1800;
        const y = (ly + this.scy) & 0xFF;
        const bgRow = bgMap + (y >> 3) * 32;
        const winOn = (lcdc & 0x20) && this.wy <= ly && this.wx <= 166;
        const wx = winOn ? this.wx - 7 : 999;
        const wy = this.winLine;
        const winRow = winMap + (wy >> 3) * 32;
        const bgp = this.bgp;
        for (let x = 0; x < 160; x++) {
          let tile, px, py;
          if (x >= wx) {
            const xx = x - wx;
            tile = vram[winRow + (xx >> 3)]; px = xx & 7; py = wy & 7;
          } else {
            const sx = (x + this.scx) & 0xFF;
            tile = vram[bgRow + (sx >> 3)]; px = sx & 7; py = y & 7;
          }
          const addr = (unsignedTiles ? tile << 4 : 0x1000 + ((tile << 24 >> 24) << 4)) + py * 2;
          const lo = vram[addr], hi = vram[addr + 1], bit = 7 - px;
          const ci = (((hi >> bit) & 1) << 1) | ((lo >> bit) & 1);
          line[x] = ci;
          out[base + x] = (bgp >> (ci << 1)) & 3;
        }
        if (winOn && wx < 160) this.winLine++;
      } else {
        line.fill(0);
        out.fill(0, base, base + 160);
      }

      if (lcdc & 2) {
        const tall = lcdc & 4, hgt = tall ? 16 : 8, oam = this.oam;
        const sel = this.sel;
        sel.length = 0;
        for (let i = 0; i < 40 && sel.length < 10; i++) {
          const sy = oam[i * 4] - 16;
          if (ly >= sy && ly < sy + hgt) {
            // insertion sort: lower X first, then lower OAM index
            let j = sel.length;
            while (j > 0 && oam[sel[j - 1] * 4 + 1] > oam[i * 4 + 1]) { sel[j] = sel[j - 1]; j--; }
            sel[j] = i;
          }
        }
        const drawn = this.spriteMask;
        drawn.fill(0);
        for (let k = 0; k < sel.length; k++) {
          const o = sel[k] * 4;
          const sy = oam[o] - 16, sx = oam[o + 1] - 8, attr = oam[o + 3];
          let tile = oam[o + 2];
          if (tall) tile &= 0xFE;
          let row = ly - sy;
          if (attr & 0x40) row = hgt - 1 - row;
          const addr = (tile << 4) + row * 2;
          const lo = vram[addr], hi = vram[addr + 1];
          const pal = (attr & 0x10) ? this.obp1 : this.obp0;
          for (let px = 0; px < 8; px++) {
            const x = sx + px;
            if (x < 0 || x >= 160 || drawn[x]) continue;
            const bit = (attr & 0x20) ? px : 7 - px;
            const ci = (((hi >> bit) & 1) << 1) | ((lo >> bit) & 1);
            if (!ci) continue;
            drawn[x] = 1;
            if ((attr & 0x80) && line[x]) continue;
            out[base + x] = (pal >> (ci << 1)) & 3;
          }
        }
      }
    }

    /* ---------------- CPU ---------------- */
    fetch() {
      const v = this.rb(this.pc);
      if (this.haltBug) this.haltBug = false; else this.pc = (this.pc + 1) & 0xFFFF;
      return v;
    }
    fetch16() { const lo = this.fetch(); return lo | (this.fetch() << 8); }
    push(v) {
      this.sp = (this.sp - 1) & 0xFFFF; this.wb(this.sp, v >> 8);
      this.sp = (this.sp - 1) & 0xFFFF; this.wb(this.sp, v & 0xFF);
    }
    pop() {
      const lo = this.rb(this.sp); this.sp = (this.sp + 1) & 0xFFFF;
      const hi = this.rb(this.sp); this.sp = (this.sp + 1) & 0xFFFF;
      return (hi << 8) | lo;
    }
    hl() { return (this.h << 8) | this.l; }
    setHL(v) { this.h = (v >> 8) & 0xFF; this.l = v & 0xFF; }

    getR(i) {
      switch (i) {
        case 0: return this.b; case 1: return this.c; case 2: return this.d; case 3: return this.e;
        case 4: return this.h; case 5: return this.l; case 6: return this.rb(this.hl()); default: return this.a;
      }
    }
    setR(i, v) {
      switch (i) {
        case 0: this.b = v; break; case 1: this.c = v; break; case 2: this.d = v; break; case 3: this.e = v; break;
        case 4: this.h = v; break; case 5: this.l = v; break; case 6: this.wb(this.hl(), v); break; default: this.a = v;
      }
    }
    getRR(p) {
      switch (p) {
        case 0: return (this.b << 8) | this.c; case 1: return (this.d << 8) | this.e;
        case 2: return (this.h << 8) | this.l; default: return this.sp;
      }
    }
    setRR(p, v) {
      v &= 0xFFFF;
      switch (p) {
        case 0: this.b = v >> 8; this.c = v & 0xFF; break;
        case 1: this.d = v >> 8; this.e = v & 0xFF; break;
        case 2: this.h = v >> 8; this.l = v & 0xFF; break;
        default: this.sp = v;
      }
    }
    cond(cc) {
      switch (cc) {
        case 0: return !(this.f & FZ); case 1: return !!(this.f & FZ);
        case 2: return !(this.f & FC); default: return !!(this.f & FC);
      }
    }

    alu(op, v) {
      const a = this.a;
      switch (op) {
        case 0: { const r = a + v; this.f = ((r & 0xFF) ? 0 : FZ) | (((a & 0xF) + (v & 0xF)) > 0xF ? FH : 0) | (r > 0xFF ? FC : 0); this.a = r & 0xFF; break; }
        case 1: { const cy = (this.f >> 4) & 1, r = a + v + cy; this.f = ((r & 0xFF) ? 0 : FZ) | (((a & 0xF) + (v & 0xF) + cy) > 0xF ? FH : 0) | (r > 0xFF ? FC : 0); this.a = r & 0xFF; break; }
        case 2: { const r = a - v; this.f = ((r & 0xFF) ? 0 : FZ) | FN | ((a & 0xF) < (v & 0xF) ? FH : 0) | (r < 0 ? FC : 0); this.a = r & 0xFF; break; }
        case 3: { const cy = (this.f >> 4) & 1, r = a - v - cy; this.f = ((r & 0xFF) ? 0 : FZ) | FN | (((a & 0xF) - (v & 0xF) - cy) < 0 ? FH : 0) | (r < 0 ? FC : 0); this.a = r & 0xFF; break; }
        case 4: this.a = a & v; this.f = (this.a ? 0 : FZ) | FH; break;
        case 5: this.a = a ^ v; this.f = this.a ? 0 : FZ; break;
        case 6: this.a = a | v; this.f = this.a ? 0 : FZ; break;
        default: { const r = a - v; this.f = ((r & 0xFF) ? 0 : FZ) | FN | ((a & 0xF) < (v & 0xF) ? FH : 0) | (r < 0 ? FC : 0); }
      }
    }

    addSP(v) {
      const e = (v << 24) >> 24, sp = this.sp;
      this.f = (((sp & 0xF) + (v & 0xF)) > 0xF ? FH : 0) | (((sp & 0xFF) + v) > 0xFF ? FC : 0);
      return (sp + e) & 0xFFFF;
    }

    execCB() {
      const op = this.fetch();
      const r = op & 7, x = op >> 6, y = (op >> 3) & 7;
      const v = this.getR(r);
      if (x === 1) {
        this.f = (this.f & FC) | FH | (((v >> y) & 1) ? 0 : FZ);
        return r === 6 ? 12 : 8;
      }
      let res;
      if (x === 2) res = v & ~(1 << y);
      else if (x === 3) res = v | (1 << y);
      else {
        let cy;
        switch (y) {
          case 0: cy = v >> 7; res = ((v << 1) | cy) & 0xFF; break;
          case 1: cy = v & 1; res = (v >> 1) | (cy << 7); break;
          case 2: cy = v >> 7; res = ((v << 1) | ((this.f >> 4) & 1)) & 0xFF; break;
          case 3: cy = v & 1; res = (v >> 1) | (((this.f >> 4) & 1) << 7); break;
          case 4: cy = v >> 7; res = (v << 1) & 0xFF; break;
          case 5: cy = v & 1; res = (v >> 1) | (v & 0x80); break;
          case 6: cy = 0; res = ((v & 0xF) << 4) | (v >> 4); break;
          default: cy = v & 1; res = v >> 1;
        }
        this.f = (res ? 0 : FZ) | (cy ? FC : 0);
      }
      this.setR(r, res & 0xFF);
      return r === 6 ? 16 : 8;
    }

    exec() {
      const op = this.fetch();
      if (op >= 0x40 && op < 0x80) {
        if (op === 0x76) {
          if (!this.ime && (this.ie & this.if & 0x1F)) this.haltBug = true;
          else this.halted = true;
          return 4;
        }
        const dst = (op >> 3) & 7, src = op & 7;
        this.setR(dst, this.getR(src));
        return (dst === 6 || src === 6) ? 8 : 4;
      }
      if (op >= 0x80 && op < 0xC0) {
        const src = op & 7;
        this.alu((op >> 3) & 7, this.getR(src));
        return src === 6 ? 8 : 4;
      }
      switch (op) {
        case 0x00: return 4;
        case 0x01: case 0x11: case 0x21: case 0x31: this.setRR(op >> 4, this.fetch16()); return 12;
        case 0x02: this.wb(this.getRR(0), this.a); return 8;
        case 0x12: this.wb(this.getRR(1), this.a); return 8;
        case 0x22: { const hl = this.hl(); this.wb(hl, this.a); this.setHL((hl + 1) & 0xFFFF); return 8; }
        case 0x32: { const hl = this.hl(); this.wb(hl, this.a); this.setHL((hl - 1) & 0xFFFF); return 8; }
        case 0x0A: this.a = this.rb(this.getRR(0)); return 8;
        case 0x1A: this.a = this.rb(this.getRR(1)); return 8;
        case 0x2A: { const hl = this.hl(); this.a = this.rb(hl); this.setHL((hl + 1) & 0xFFFF); return 8; }
        case 0x3A: { const hl = this.hl(); this.a = this.rb(hl); this.setHL((hl - 1) & 0xFFFF); return 8; }
        case 0x03: case 0x13: case 0x23: case 0x33: { const p = op >> 4; this.setRR(p, this.getRR(p) + 1); return 8; }
        case 0x0B: case 0x1B: case 0x2B: case 0x3B: { const p = op >> 4; this.setRR(p, this.getRR(p) - 1); return 8; }
        case 0x04: case 0x0C: case 0x14: case 0x1C: case 0x24: case 0x2C: case 0x34: case 0x3C: {
          const r = (op >> 3) & 7, v = this.getR(r), res = (v + 1) & 0xFF;
          this.f = (this.f & FC) | (res ? 0 : FZ) | ((v & 0xF) === 0xF ? FH : 0);
          this.setR(r, res);
          return r === 6 ? 12 : 4;
        }
        case 0x05: case 0x0D: case 0x15: case 0x1D: case 0x25: case 0x2D: case 0x35: case 0x3D: {
          const r = (op >> 3) & 7, v = this.getR(r), res = (v - 1) & 0xFF;
          this.f = (this.f & FC) | (res ? 0 : FZ) | FN | ((v & 0xF) === 0 ? FH : 0);
          this.setR(r, res);
          return r === 6 ? 12 : 4;
        }
        case 0x06: case 0x0E: case 0x16: case 0x1E: case 0x26: case 0x2E: case 0x36: case 0x3E: {
          const r = (op >> 3) & 7;
          this.setR(r, this.fetch());
          return r === 6 ? 12 : 8;
        }
        case 0x07: { const cy = this.a >> 7; this.a = ((this.a << 1) | cy) & 0xFF; this.f = cy ? FC : 0; return 4; }
        case 0x0F: { const cy = this.a & 1; this.a = (this.a >> 1) | (cy << 7); this.f = cy ? FC : 0; return 4; }
        case 0x17: { const cy = this.a >> 7; this.a = ((this.a << 1) | ((this.f >> 4) & 1)) & 0xFF; this.f = cy ? FC : 0; return 4; }
        case 0x1F: { const cy = this.a & 1; this.a = (this.a >> 1) | (((this.f >> 4) & 1) << 7); this.f = cy ? FC : 0; return 4; }
        case 0x08: { const ad = this.fetch16(); this.wb(ad, this.sp & 0xFF); this.wb((ad + 1) & 0xFFFF, this.sp >> 8); return 20; }
        case 0x09: case 0x19: case 0x29: case 0x39: {
          const hl = this.hl(), v = this.getRR(op >> 4), r = hl + v;
          this.f = (this.f & FZ) | (((hl & 0xFFF) + (v & 0xFFF)) > 0xFFF ? FH : 0) | (r > 0xFFFF ? FC : 0);
          this.setHL(r & 0xFFFF);
          return 8;
        }
        case 0x10: this.fetch(); return 4; // STOP (treated as a 2-byte NOP)
        case 0x18: { const e = (this.fetch() << 24) >> 24; this.pc = (this.pc + e) & 0xFFFF; return 12; }
        case 0x20: case 0x28: case 0x30: case 0x38: {
          const e = (this.fetch() << 24) >> 24;
          if (this.cond((op >> 3) & 3)) { this.pc = (this.pc + e) & 0xFFFF; return 12; }
          return 8;
        }
        case 0x27: {
          let a = this.a, f = this.f;
          if (!(f & FN)) {
            if ((f & FC) || a > 0x99) { a += 0x60; f |= FC; }
            if ((f & FH) || (a & 0x0F) > 0x09) a += 0x06;
          } else {
            if (f & FC) a -= 0x60;
            if (f & FH) a -= 0x06;
          }
          a &= 0xFF;
          this.f = (f & (FN | FC)) | (a ? 0 : FZ);
          this.a = a;
          return 4;
        }
        case 0x2F: this.a ^= 0xFF; this.f |= FN | FH; return 4;
        case 0x37: this.f = (this.f & FZ) | FC; return 4;
        case 0x3F: this.f = (this.f & FZ) | ((this.f & FC) ? 0 : FC); return 4;
        case 0xC0: case 0xC8: case 0xD0: case 0xD8:
          if (this.cond((op >> 3) & 3)) { this.pc = this.pop(); return 20; }
          return 8;
        case 0xC1: case 0xD1: case 0xE1: this.setRR((op >> 4) & 3, this.pop()); return 12;
        case 0xF1: { const v = this.pop(); this.a = v >> 8; this.f = v & 0xF0; return 12; }
        case 0xC2: case 0xCA: case 0xD2: case 0xDA: {
          const ad = this.fetch16();
          if (this.cond((op >> 3) & 3)) { this.pc = ad; return 16; }
          return 12;
        }
        case 0xC3: this.pc = this.fetch16(); return 16;
        case 0xC4: case 0xCC: case 0xD4: case 0xDC: {
          const ad = this.fetch16();
          if (this.cond((op >> 3) & 3)) { this.push(this.pc); this.pc = ad; return 24; }
          return 12;
        }
        case 0xC5: case 0xD5: case 0xE5: this.push(this.getRR((op >> 4) & 3)); return 16;
        case 0xF5: this.push((this.a << 8) | this.f); return 16;
        case 0xC6: case 0xCE: case 0xD6: case 0xDE: case 0xE6: case 0xEE: case 0xF6: case 0xFE:
          this.alu((op >> 3) & 7, this.fetch()); return 8;
        case 0xC7: case 0xCF: case 0xD7: case 0xDF: case 0xE7: case 0xEF: case 0xF7: case 0xFF:
          this.push(this.pc); this.pc = op & 0x38; return 16;
        case 0xC9: this.pc = this.pop(); return 16;
        case 0xD9: this.pc = this.pop(); this.ime = true; this.imeDelay = 0; return 16;
        case 0xCB: return this.execCB();
        case 0xCD: { const ad = this.fetch16(); this.push(this.pc); this.pc = ad; return 24; }
        case 0xE0: this.wb(0xFF00 | this.fetch(), this.a); return 12;
        case 0xF0: this.a = this.rb(0xFF00 | this.fetch()); return 12;
        case 0xE2: this.wb(0xFF00 | this.c, this.a); return 8;
        case 0xF2: this.a = this.rb(0xFF00 | this.c); return 8;
        case 0xE8: this.sp = this.addSP(this.fetch()); return 16;
        case 0xF8: this.setHL(this.addSP(this.fetch())); return 12;
        case 0xE9: this.pc = this.hl(); return 4;
        case 0xF9: this.sp = this.hl(); return 8;
        case 0xEA: this.wb(this.fetch16(), this.a); return 16;
        case 0xFA: this.a = this.rb(this.fetch16()); return 16;
        case 0xF3: this.ime = false; this.imeDelay = 0; return 4;
        case 0xFB: if (!this.ime) this.imeDelay = 2; return 4;
        default:
          // D3 DB DD E3 E4 EB EC ED F4 FC FD: the real CPU locks up
          this.locked = true;
          return 4;
      }
    }

    tick(cyc) {
      this.apu.tick(cyc);
      this.tickTimer(cyc);
      this.ppuTick(cyc);
      if (this.serialCycles > 0) {
        this.serialCycles -= cyc;
        if (this.serialCycles <= 0) { this.sb = 0xFF; this.sc &= 0x7F; this.if |= 8; }
      }
    }

    step() {
      let cyc;
      if (this.halted || this.locked) cyc = this.idleCycles();
      else cyc = this.exec();
      if (this.imeDelay && --this.imeDelay === 0) this.ime = true;
      this.tick(cyc);
      const pending = this.ie & this.if & 0x1F;
      if (pending && !this.locked) {
        this.halted = false;
        if (this.ime) {
          this.ime = false;
          if (this.haltBug) { this.haltBug = false; this.pc = (this.pc - 1) & 0xFFFF; } // EI;HALT: return to the HALT
          const bit = pending & -pending;
          this.if &= ~bit;
          this.push(this.pc);
          this.pc = 0x40 + (31 - Math.clz32(bit)) * 8;
          this.tick(20);
          cyc += 20;
        }
      }
      return cyc;
    }

    /* ---------------- save states ---------------- */
    // A snapshot of the whole machine. Typed arrays stay typed; the page encodes them.
    saveState() {
      const cpu = {};
      for (const k of STATE_FIELDS) cpu[k] = this[k];
      const c = this.cart, a = this.apu;
      return {
        v: 1,
        cpu,
        mem: {
          vram: this.vram.slice(), wram: this.wram.slice(), oam: this.oam.slice(), hram: this.hram.slice(),
          front: pack2(this.front), back: pack2(this.back),
        },
        cart: {
          ram: c.ram.slice(), romBank: c.romBank, ramBank: c.ramBank, bank2: c.bank2, mode: c.mode,
          ramEnabled: c.ramEnabled, rtcSel: c.rtcSel, latchPrev: c.latchPrev,
          rtc: Object.assign({}, c.rtc), rtcLatched: c.rtcLatched.slice(),
        },
        apu: { regs: a.regs.slice(), on: a.on, seqStep: a.seqStep, ch: a.ch.map((ch) => Object.assign({}, ch)) },
      };
    }

    loadState(s) {
      if (!s || s.v !== 1 || !s.cpu || !s.mem || !s.cart || !s.apu) throw new Error('Not a Dot Matrix save state');
      const need = (arr, n, what) => { if (!(arr instanceof Uint8Array) || arr.length !== n) throw new Error('Damaged save state (' + what + ')'); };
      need(s.mem.vram, 0x2000, 'vram'); need(s.mem.wram, 0x2000, 'wram'); need(s.mem.oam, 0xA0, 'oam');
      need(s.mem.hram, 0x7F, 'hram'); need(s.mem.front, 5760, 'screen'); need(s.mem.back, 5760, 'screen');
      need(s.apu.regs, 0x30, 'sound');
      for (const k of STATE_FIELDS) if (k in s.cpu) this[k] = s.cpu[k];
      this.vram.set(s.mem.vram); this.wram.set(s.mem.wram); this.oam.set(s.mem.oam); this.hram.set(s.mem.hram);
      unpack2(s.mem.front, this.front); unpack2(s.mem.back, this.back);
      const c = this.cart, sc = s.cart;
      if (sc.ram instanceof Uint8Array && c.ram.length) c.ram.set(sc.ram.subarray(0, Math.min(sc.ram.length, c.ram.length)));
      for (const k of ['romBank', 'ramBank', 'bank2', 'mode', 'ramEnabled', 'rtcSel', 'latchPrev']) if (k in sc) c[k] = sc[k];
      if (sc.rtc) Object.assign(c.rtc, sc.rtc);
      if (Array.isArray(sc.rtcLatched)) c.rtcLatched = sc.rtcLatched.slice(0, 5);
      c.updateBanks();
      c.dirty = false; // the battery save is only written when the game itself saves
      const a = this.apu;
      a.regs.set(s.apu.regs); a.on = !!s.apu.on; a.seqStep = s.apu.seqStep | 0;
      if (Array.isArray(s.apu.ch)) s.apu.ch.forEach((ch, i) => { if (a.ch[i] && ch) Object.assign(a.ch[i], ch); });
      a.take();
    }

    runFrame() {
      this.frameBudget += FRAME_CYCLES;
      while (this.frameBudget > 0) this.frameBudget -= this.step();
    }
  }

  // GameShark code "TTVVLLHH": type TT, value VV, address HHLL (low byte first).
  // 00-0F and 90-97 write to the address; 80-87 write to cartridge RAM bank 0-7.
  function parseGameShark(str) {
    const t = String(str).toUpperCase().replace(/[^0-9A-F]/g, '');
    if (t.length !== 8) return null;
    const type = parseInt(t.slice(0, 2), 16), value = parseInt(t.slice(2, 4), 16);
    const addr = parseInt(t.slice(6, 8) + t.slice(4, 6), 16);
    if (type >= 0x80 && type <= 0x87) {
      if (addr < 0xA000 || addr >= 0xC000) return null;
      return { code: t, type, value, addr, bank: type & 7 };
    }
    if (!(type <= 0x0F || (type >= 0x90 && type <= 0x97))) return null;
    if (addr < 0x8000) return null; // would hit the cartridge's control registers
    return { code: t, type, value, addr, bank: -1 };
  }

  const api = { GB, Cart, APU, CLOCK, FRAME_CYCLES, KEYS, parseGameShark, unpack2 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DotMatrix = api;
})(typeof window !== 'undefined' ? window : globalThis);
