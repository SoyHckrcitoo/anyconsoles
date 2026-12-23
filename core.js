/* AnyConsolas core: analizador y conversor web para PS1-PS4 y Nintendo.
   Sin dependencias, todo local en el navegador. Tambien corre en Node (tests).
   No incluye juegos, BIOS, firmware ni claves: usa solo tus copias. */
(function (global) {
  'use strict';
  var TE = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  var TD = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;
  function enc(s) { return TE ? TE.encode(s) : new Uint8Array([].map.call(s, function (c) { return c.charCodeAt(0) & 255; })); }
  function dec(b) {
    if (TD) return TD.decode(b);
    var s = ''; for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return s;
  }
  function ascii(b, off, len) {
    var s = '';
    for (var i = 0; i < len && off + i < b.length; i++) {
      var c = b[off + i];
      if (c === 0) break;
      s += (c >= 32 && c < 127) ? String.fromCharCode(c) : ' ';
    }
    return s.replace(/\s+/g, ' ').trim();
  }
  function hex(n, w) { var s = (n >>> 0).toString(16).toUpperCase(); while (s.length < (w || 2)) s = '0' + s; return s; }
  function u16le(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32le(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }
  function u16be(b, o) { return (b[o] << 8) | b[o + 1]; }
  function u32be(b, o) { return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0; }
  function startsWith(b, str, off) {
    off = off || 0;
    for (var i = 0; i < str.length; i++) if (b[off + i] !== str.charCodeAt(i)) return false;
    return true;
  }
  function humanBytes(n) {
    var u = ['B', 'KB', 'MB', 'GB'], i = 0;
    while (n >= 1024 && i < 3) { n /= 1024; i++; }
    return (i === 0 ? Math.round(n) : n.toFixed(n >= 100 ? 0 : 1)) + ' ' + u[i];
  }
  function slugify(s) {
    return String(s || 'juego').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'juego';
  }
  function sanitizePath(name) {
    return String(name || '').replace(/\\/g, '/').split('/')
      .filter(function (p) { return p && p !== '.' && p !== '..'; }).join('/');
  }

  /* CRC32 por partes + ZIP/ZIP64 por partes (sin compresion, sin copiar el juego) */
  var CRC_T = null;
  function crcTable() {
    if (!CRC_T) {
      CRC_T = new Int32Array(256);
      for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); CRC_T[n] = c; }
    }
    return CRC_T;
  }
  /* CRC incremental: crc empieza en 0, se alimenta trozo a trozo y no guarda nada. */
  function crc32Update(crc, bytes) {
    var t = crcTable(), c = (crc ^ -1) | 0;
    for (var i = 0; i < bytes.length; i++) c = (c >>> 8) ^ t[(c ^ bytes[i]) & 255];
    return (c ^ -1) >>> 0;
  }
  function crc32(bytes) { return crc32Update(0, bytes); }

  var ZIP64_LIMIT = 0xffffffff;
  function u64(view, off, value) {
    view.setUint32(off, value >>> 0, true);
    view.setUint32(off + 4, Math.floor(value / 4294967296), true);
  }
  /* entries: {name, data(Uint8Array|Blob), size, crc}. Devuelve las partes del ZIP
     SIN concatenar: el juego viaja como referencia (Blob del archivo original),
     asi un juego de varios GB nunca se copia entero en memoria. ZIP64 cuando
     un archivo o el paquete pasa de 4 GB. */
  function zipParts(entries) {
    var parts = [], central = [], offset = 0, total = 0;
    var now = new Date();
    var dt = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() >> 1) & 31);
    var dd = (((Math.max(1980, now.getFullYear()) - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);
    entries.forEach(function (f) {
      var nb = enc(f.name);
      var size = f.size;
      var big = size >= ZIP64_LIMIT;
      var version = big ? 45 : 20;
      var extra = null;
      if (big) {
        extra = new DataView(new ArrayBuffer(20));
        extra.setUint16(0, 0x0001, true); extra.setUint16(2, 16, true);
        u64(extra, 4, size); u64(extra, 12, size);
      }
      var l = new DataView(new ArrayBuffer(30));
      l.setUint32(0, 0x04034b50, true); l.setUint16(4, version, true); l.setUint16(6, 0x800, true);
      l.setUint16(10, dt, true); l.setUint16(12, dd, true); l.setUint32(14, f.crc, true);
      l.setUint32(18, big ? ZIP64_LIMIT : size, true);
      l.setUint32(22, big ? ZIP64_LIMIT : size, true);
      l.setUint16(26, nb.length, true);
      l.setUint16(28, extra ? 20 : 0, true);
      parts.push(new Uint8Array(l.buffer), nb);
      if (extra) parts.push(new Uint8Array(extra.buffer));
      parts.push(f.data);
      /* Central: el extra ZIP64 lleva solo los campos saturados, en orden:
         tamano sin comprimir, comprimido y desplazamiento local. */
      var bigOffset = offset >= ZIP64_LIMIT;
      var cExtraFields = (big ? 2 : 0) + (bigOffset ? 1 : 0);
      var cExtra = null;
      if (cExtraFields) {
        cExtra = new DataView(new ArrayBuffer(4 + cExtraFields * 8));
        cExtra.setUint16(0, 0x0001, true); cExtra.setUint16(2, cExtraFields * 8, true);
        var p = 4;
        if (big) { u64(cExtra, p, size); u64(cExtra, p + 8, size); p += 16; }
        if (bigOffset) u64(cExtra, p, offset);
      }
      var c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true);
      c.setUint16(4, (big || bigOffset) ? 45 : 20, true);
      c.setUint16(6, (big || bigOffset) ? 45 : 20, true);
      c.setUint16(8, 0x800, true); c.setUint16(12, dt, true); c.setUint16(14, dd, true);
      c.setUint32(16, f.crc, true);
      c.setUint32(20, big ? ZIP64_LIMIT : size, true);
      c.setUint32(24, big ? ZIP64_LIMIT : size, true);
      c.setUint16(28, nb.length, true);
      c.setUint16(30, cExtra ? cExtra.buffer.byteLength : 0, true);
      c.setUint32(42, bigOffset ? ZIP64_LIMIT : offset, true);
      central.push(new Uint8Array(c.buffer), nb);
      if (cExtra) central.push(new Uint8Array(cExtra.buffer));
      offset += 30 + nb.length + (extra ? 20 : 0) + size;
    });
    var cdSize = 0;
    central.forEach(function (part) { cdSize += part.length; });
    var need64 = entries.length >= 0xffff || cdSize >= ZIP64_LIMIT || offset >= ZIP64_LIMIT;
    parts = parts.concat(central);
    if (need64) {
      var z = new DataView(new ArrayBuffer(56));
      z.setUint32(0, 0x06064b50, true);
      u64(z, 4, 44);
      z.setUint16(12, 45, true); z.setUint16(14, 45, true);
      u64(z, 24, entries.length); u64(z, 32, entries.length);
      u64(z, 40, cdSize); u64(z, 48, offset);
      var loc = new DataView(new ArrayBuffer(20));
      loc.setUint32(0, 0x07064b50, true);
      u64(loc, 8, offset + cdSize);
      loc.setUint32(16, 1, true);
      parts.push(new Uint8Array(z.buffer), new Uint8Array(loc.buffer));
    }
    var e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true);
    e.setUint16(8, need64 ? 0xffff : entries.length, true);
    e.setUint16(10, need64 ? 0xffff : entries.length, true);
    e.setUint32(12, need64 ? ZIP64_LIMIT : cdSize, true);
    e.setUint32(16, need64 ? ZIP64_LIMIT : offset, true);
    parts.push(new Uint8Array(e.buffer));
    total = offset + cdSize + (need64 ? 76 : 0) + 22;
    return { parts: parts, size: total };
  }
  function ZipWriter() { this.files = []; }
  ZipWriter.prototype.add = function (name, data) {
    var clean = sanitizePath(name); if (!clean) return;
    if (typeof data === 'string') data = enc(data);
    this.files.push({ name: clean, data: data, size: data.length, crc: crc32(data) });
  };
  /* data puede ser el Blob del archivo original: no se lee ni se copia. */
  ZipWriter.prototype.addPart = function (name, data, size, crc) {
    var clean = sanitizePath(name); if (!clean) return;
    this.files.push({ name: clean, data: data, size: size, crc: crc });
  };
  ZipWriter.prototype.buildParts = function () { return zipParts(this.files); };
  ZipWriter.prototype.build = function () { return concat(zipParts(this.files).parts); };
  function concat(parts) {
    var t = 0, i; for (i = 0; i < parts.length; i++) t += parts[i].length;
    var out = new Uint8Array(t), o = 0;
    for (i = 0; i < parts.length; i++) { out.set(parts[i], o); o += parts[i].length; }
    return out;
  }

  /* ---------- Perfiles de consola ---------- */
  function emu(name, url, win, linux) { return { name: name, url: url, win: win, linux: linux }; }
  var PROFILES = [
    { id: 'ps1', name: 'AnyPS1', console: 'PlayStation (PS1)', family: 'PlayStation', cpu: 'MIPS R3000A a 33 MHz', accent: '#8b93ff',
      exts: ['iso', 'bin', 'cue', 'img', 'pbp', 'exe', 'chd'], formats: 'ISO/BIN+CUE, PBP, PS-X EXE, CHD',
      emulator: emu('DuckStation', 'https://www.duckstation.org/', 'duckstation-qt-x64-ReleaseLTCG.exe', 'duckstation-qt'),
      score: 30, note: 'La PS1 usa MIPS y su propio chip grafico: convertir un juego a .exe nativo exigiria reescribir el juego. Lo real hoy: analizar tu copia, extraer su codigo de disco y empaquetarla lista para DuckStation.' },
    { id: 'ps2', name: 'AnyPS2', console: 'PlayStation 2', family: 'PlayStation', cpu: 'MIPS R5900 Emotion Engine a 294 MHz', accent: '#5f7cff',
      exts: ['iso', 'bin', 'cue', 'img', 'elf', 'chd'], formats: 'ISO/BIN+CUE, ELF, CHD',
      emulator: emu('PCSX2', 'https://pcsx2.net/', 'pcsx2-qt.exe', 'pcsx2-qt'),
      score: 26, note: 'El Emotion Engine de PS2 es de los chips mas raros de la historia: no hay conversion nativa general. AnyPS2 analiza tu ISO/ELF, saca el codigo del juego y te lo deja listo para PCSX2.' },
    { id: 'ps3', name: 'AnyPS3', console: 'PlayStation 3', family: 'PlayStation', cpu: 'Cell Broadband Engine (PPE + 7 SPE)', accent: '#b48bff',
      exts: ['pkg', 'iso', 'bin', 'self', 'sprx', 'sfo'], formats: 'PKG, ISO, EBOOT.BIN/SELF, PARAM.SFO',
      emulator: emu('RPCS3', 'https://rpcs3.net/', 'rpcs3.exe', 'rpcs3'),
      score: 22, note: 'El Cell de PS3 no se parece a ningun PC: la conversion nativa general no existe. AnyPS3 lee tu PKG/ISO, extrae titulo e ID reales y empaqueta todo para RPCS3. Sin firmware ni claves incluidos.' },
    { id: 'ps4', name: 'AnyPS4', console: 'PlayStation 4', family: 'PlayStation', cpu: 'x86-64 AMD Jaguar (como un PC)', accent: '#4db2ff',
      exts: ['pkg', 'bin', 'self', 'sfo'], formats: 'PKG, eboot.bin/SELF, param.sfo',
      emulator: emu('shadPS4', 'https://shadps4.net/', 'shadPS4.exe', 'shadPS4'),
      score: 40, note: 'La PS4 es x86-64 como tu PC, igual que PS5: es la candidata real a un relinker tipo AnyPS5. Hoy AnyPS4 analiza tu PKG, extrae titulo e ID y empaqueta el juego para shadPS4 mientras la capa de compatibilidad madura.' },
    { id: 'nes', name: 'AnyNES', console: 'NES / Famicom', family: 'Nintendo', cpu: '6502 a 1,79 MHz', accent: '#ff6b6b',
      exts: ['nes', 'fds', 'unf', 'unif'], formats: 'iNES (.nes), FDS',
      emulator: emu('Mesen', 'https://www.mesen.ca/', 'Mesen.exe', 'Mesen'),
      score: 34, note: 'La NES es un 6502 con mappers en el cartucho: cada juego lleva hardware propio. AnyNES lee la cabecera iNES, detecta el mapper, limpia cabeceras danadas y empaqueta tu ROM para Mesen.' },
    { id: 'snes', name: 'AnySNES', console: 'Super Nintendo', family: 'Nintendo', cpu: '65C816 a 3,58 MHz', accent: '#c39bff',
      exts: ['sfc', 'smc', 'fig', 'swc'], formats: 'SFC/SMC',
      emulator: emu('Snes9x', 'https://www.snes9x.com/', 'snes9x-x64.exe', 'snes9x-gtk'),
      score: 34, note: 'AnySNES detecta LoROM/HiROM, quita la cabecera de copiadora SMC si la trae, repara el checksum de la ROM y empaqueta tu copia para Snes9x.' },
    { id: 'n64', name: 'AnyN64', console: 'Nintendo 64', family: 'Nintendo', cpu: 'MIPS R4300i a 93,75 MHz', accent: '#ffd166',
      exts: ['z64', 'n64', 'v64', 'rom'], formats: 'Z64/N64/V64',
      emulator: emu('simple64', 'https://simple64.github.io/', 'simple64-gui.exe', 'simple64-gui'),
      score: 30, note: 'AnyN64 detecta el orden de bytes de tu ROM y la convierte de verdad a .z64 (big-endian original) si viene en formato V64/N64, y empaqueta el juego para simple64.' },
    { id: 'gamecube', name: 'AnyGameCube', console: 'GameCube', family: 'Nintendo', cpu: 'PowerPC Gekko a 486 MHz', accent: '#7c6bff',
      exts: ['iso', 'gcm', 'gcz', 'rvz', 'ciso'], formats: 'ISO/GCM, GCZ, RVZ',
      emulator: emu('Dolphin', 'https://dolphin-emu.org/', 'Dolphin.exe', 'dolphin-emu'),
      score: 28, note: 'GameCube es PowerPC: no hay conversion nativa general. AnyGameCube lee la cabecera del disco, saca codigo y titulo reales y empaqueta tu copia para Dolphin.' },
    { id: 'wii', name: 'AnyWii', console: 'Wii', family: 'Nintendo', cpu: 'PowerPC Broadway a 729 MHz', accent: '#6bd5ff',
      exts: ['iso', 'wbfs', 'rvz', 'wad', 'ciso'], formats: 'ISO, WBFS, RVZ, WAD',
      emulator: emu('Dolphin', 'https://dolphin-emu.org/', 'Dolphin.exe', 'dolphin-emu'),
      score: 28, note: 'AnyWii reconoce ISO/WBFS/RVZ/WAD, extrae codigo y titulo del disco y empaqueta tu copia para Dolphin, con el mando de Wii emulado o real.' },
    { id: 'wiiu', name: 'AnyWiiU', console: 'Wii U', family: 'Nintendo', cpu: 'PowerPC Espresso (3 nucleos)', accent: '#4da3ff',
      exts: ['rpx', 'wud', 'wux', 'app'], formats: 'RPX, WUD/WUX, carpeta WUP (.app)',
      emulator: emu('Cemu', 'https://cemu.info/', 'Cemu.exe', 'Cemu'),
      score: 26, note: 'AnyWiiU analiza tu RPX/WUD, detecta la arquitectura PowerPC y empaqueta el juego para Cemu. Sin claves incluidas: las tuyas, de tu consola.' },
    { id: 'switch', name: 'AnySwitch', console: 'Nintendo Switch', family: 'Nintendo', cpu: 'ARM64 Cortex-A57 (Tegra X1)', accent: '#ff5a5a',
      exts: ['nsp', 'xci', 'nca', 'nro', 'nsz', 'xcz'], formats: 'NSP, XCI, NCA, NRO (homebrew)',
      emulator: emu('Eden', 'https://eden-emu.dev/', 'eden.exe', 'eden'),
      score: 30, note: 'AnySwitch lista el contenido real de tu NSP, reconoce XCI/NCA/NRO y empaqueta tu copia para un emulador de Switch de codigo abierto. Sin claves ni firmware incluidos.' },
    { id: 'gameboy', name: 'AnyGameBoy', console: 'Game Boy / Color', family: 'Nintendo', cpu: 'Sharp LR35902 a 4,19 MHz', accent: '#9bbc0f',
      exts: ['gb', 'gbc', 'sgb'], formats: 'GB/GBC',
      emulator: emu('mGBA', 'https://mgba.io/', 'mGBA.exe', 'mgba-qt'),
      score: 38, note: 'AnyGameBoy lee la cabecera del cartucho, detecta el MBC, repara los checksums si estan mal y empaqueta tu ROM para mGBA.' },
    { id: 'gba', name: 'AnyGBA', console: 'Game Boy Advance', family: 'Nintendo', cpu: 'ARM7TDMI a 16,78 MHz', accent: '#b48bff',
      exts: ['gba', 'agb', 'bin'], formats: 'GBA',
      emulator: emu('mGBA', 'https://mgba.io/', 'mGBA.exe', 'mgba-qt'),
      score: 36, note: 'AnyGBA extrae titulo y codigo del juego, verifica y repara el checksum de cabecera y empaqueta tu ROM para mGBA.' },
    { id: 'ds', name: 'AnyDS', console: 'Nintendo DS', family: 'Nintendo', cpu: 'ARM9 + ARM7', accent: '#8bd3ff',
      exts: ['nds', 'srl', 'dsi'], formats: 'NDS',
      emulator: emu('melonDS', 'https://melonds.kuribo64.net/', 'melonDS.exe', 'melonDS'),
      score: 34, note: 'AnyDS lee la cabecera NDS, detecta DSi, repara el CRC de cabecera y empaqueta tu copia para melonDS con las dos pantallas.' },
    { id: '3ds', name: 'Any3DS', console: 'Nintendo 3DS', family: 'Nintendo', cpu: 'ARM11 (doble nucleo)', accent: '#ff8b6b',
      exts: ['3ds', 'cci', 'cia', 'cxi'], formats: '3DS/CCI, CIA, CXI',
      emulator: emu('Azahar', 'https://azahar-emu.org/', 'azahar.exe', 'azahar'),
      score: 30, note: 'Any3DS reconoce CCI/CIA, extrae el Title ID y empaqueta tu copia para Azahar. Sin claves incluidas.' },
    { id: 'virtualboy', name: 'AnyVirtualBoy', console: 'Virtual Boy', family: 'Nintendo', cpu: 'NEC V810 a 20 MHz', accent: '#ff2e2e',
      exts: ['vb', 'vboy'], formats: 'VB',
      emulator: emu('Mednafen', 'https://mednafen.github.io/', 'mednafen.exe', 'mednafen'),
      score: 32, note: 'La consola mas rara de Nintendo tambien tiene su Any: analiza tu ROM de Virtual Boy y empaquetala para Mednafen, en rojo y negro como debe ser.' }
  ];
  function profileById(id) {
    for (var i = 0; i < PROFILES.length; i++) if (PROFILES[i].id === id) return PROFILES[i];
    return null;
  }

  /* ---------- Ayudas de formato ---------- */
  function parseElf(b) {
    if (!startsWith(b, '\x7fELF')) return null;
    var cls = b[4] === 2 ? 64 : 32;
    var little = b[5] !== 2;
    var machine = little ? u16le(b, 18) : u16be(b, 18);
    var names = { 3: 'x86', 8: 'MIPS', 20: 'PowerPC', 21: 'PowerPC64', 40: 'ARM', 62: 'x86-64', 183: 'AArch64', 243: 'RISC-V' };
    return { bits: cls, endian: little ? 'little-endian' : 'big-endian', machine: names[machine] || ('machine-' + machine) };
  }
  function parseSfo(b) {
    if (!startsWith(b, '\0PSF')) return null;
    var keyOff = u32le(b, 8), dataOff = u32le(b, 12), count = u32le(b, 16);
    var out = {};
    for (var i = 0; i < count; i++) {
      var p = 20 + i * 16;
      if (p + 16 > b.length) break;
      var kOff = u16le(b, p), fmt = u16le(b, p + 2), len = u32le(b, p + 4), dOff = u32le(b, p + 12);
      var key = ascii(b, keyOff + kOff, 64);
      var val;
      if (fmt === 0x0204) val = ascii(b, dataOff + dOff, len);
      else if (fmt === 0x0404) val = u32le(b, dataOff + dOff);
      else val = ascii(b, dataOff + dOff, Math.min(len, 64));
      if (key) out[key] = val;
    }
    return out;
  }
  /* ISO9660: lista la raiz y lee SYSTEM.CNF si esta en el trozo analizado */
  function parseIso(b, fileSize) {
    var sectorSizes = [2048, 2352, 2336];
    for (var s = 0; s < sectorSizes.length; s++) {
      var ss = sectorSizes[s];
      var pvd = 16 * ss + (ss === 2352 ? 24 : ss === 2336 ? 16 : 0);
      if (pvd + 200 > b.length) continue;
      if (!startsWith(b, 'CD001', pvd + 1)) continue;
      var volume = ascii(b, pvd + 40, 32);
      var rootRec = pvd + 156;
      var rootLba = u32le(b, rootRec + 2), rootSize = u32le(b, rootRec + 10);
      var rootOff = rootLba * ss + (ss === 2352 ? 24 : ss === 2336 ? 16 : 0);
      var files = [], cnf = null;
      var p = rootOff, end = Math.min(rootOff + rootSize, b.length);
      while (p < end) {
        var recLen = b[p];
        if (!recLen) { p = Math.floor(p / 2048 + 1) * 2048; if (p >= end) break; continue; }
        var lba = u32le(b, p + 2), size = u32le(b, p + 10);
        var nameLen = b[p + 32];
        var name = ascii(b, p + 33, nameLen).replace(/;1$/, '');
        if (name && name !== '.' && name !== '..') {
          files.push({ name: name, size: size });
          if (/^SYSTEM\.CNF$/i.test(name)) {
            var off = lba * ss + (ss === 2352 ? 24 : ss === 2336 ? 16 : 0);
            if (off < b.length) cnf = dec(b.subarray(off, Math.min(off + size, b.length)));
          }
        }
        p += recLen;
      }
      var boot = null, code = null;
      if (cnf) {
        var m = cnf.match(/BOOT2?\s*=\s*cdrom0?:\\?([^\s;]+)/i);
        if (m) {
          boot = m[1].replace(/\\/g, '/');
          var cm = boot.match(/([A-Z]{4})[_-]?(\d{3})\.(\d{2})/i);
          if (cm) code = cm[1].toUpperCase() + '-' + cm[2] + cm[3];
        }
      }
      return { sectorSize: ss, volume: volume, files: files, boot: boot, code: code };
    }
    return null;
  }
  function crc16(b, start, len) {
    var crc = 0xffff;
    for (var i = 0; i < len; i++) {
      crc ^= b[start + i];
      for (var k = 0; k < 8; k++) crc = (crc & 1) ? ((crc >> 1) ^ 0xa001) : (crc >> 1);
    }
    return crc & 0xffff;
  }
  function result(format, title, code, facts, extra) {
    var r = { recognized: true, format: format, title: title || null, code: code || null,
      facts: facts || [], blockers: [], notes: [], fix: null, scoreAdjust: 0 };
    if (extra) for (var k in extra) r[k] = extra[k];
    return r;
  }
  function noResult(why) {
    return { recognized: false, format: null, title: null, code: null, facts: [],
      blockers: [why], notes: [], fix: null, scoreAdjust: -40 };
  }

  /* ---------- Parsers PlayStation ---------- */
  function parsePS1(b, name, size) {
    if (startsWith(b, 'PS-X EXE')) {
      var entry = u32le(b, 0x10), load = u32le(b, 0x18), textSize = u32le(b, 0x1c);
      return result('PS-X EXE (ejecutable PS1)', null, null, [
        ['Punto de entrada', '0x' + hex(entry, 8)],
        ['Direccion de carga', '0x' + hex(load, 8)],
        ['Tamano del codigo', humanBytes(textSize)]
      ], { notes: ['Es un ejecutable suelto de PS1 (homebrew o extraido de un disco). DuckStation puede arrancarlo directamente.'] });
    }
    if (startsWith(b, '\0PBP') || startsWith(b, 'PBP')) {
      return result('PBP (PS1 Classics / PSP)', null, null, [['Formato', 'PBP de PSN/PSP']],
        { notes: ['El PBP es el contenedor de los PS1 Classics. Para PC lo comodo es extraer la ISO interna; DuckStation no lee PBP directamente.'],
          blockers: ['PBP no se ejecuta tal cual en PC: hay que extraer la imagen de disco de dentro.'] });
    }
    if (startsWith(b, 'MComprHD') || startsWith(b, 'MCompr')) {
      return result('CHD (disco comprimido)', null, null, [['Formato', 'CHD de MAME']],
        { notes: ['DuckStation lee CHD directamente, es el formato recomendado para PS1.'] });
    }
    var iso = parseIso(b, size);
    if (iso) {
      var facts = [['Volumen', iso.volume || '(sin nombre)'], ['Sector', iso.sectorSize + ' bytes'],
        ['Archivos en la raiz', iso.files.length]];
      if (iso.boot) facts.push(['Ejecutable de arranque', iso.boot]);
      if (iso.files.length) facts.push(['Primeros archivos', iso.files.slice(0, 6).map(function (f) { return f.name; }).join(', ')]);
      return result('Imagen de disco PS1 (ISO9660)', iso.volume || null, iso.code, facts,
        { notes: iso.code ? ['Codigo de disco detectado en SYSTEM.CNF: ' + iso.code + '.'] : [] });
    }
    return noResult('No reconozco este archivo como juego de PS1. Formatos: ISO/BIN+CUE, PBP, PS-X EXE o CHD.');
  }

  function parsePS2(b, name, size) {
    var elf = parseElf(b);
    if (elf) {
      var ok = elf.machine === 'MIPS';
      return result('ELF de PS2', null, null, [
        ['Arquitectura', elf.machine + ' ' + elf.bits + ' bits ' + elf.endian]
      ], ok ? { notes: ['ELF MIPS de PS2 (homebrew o ejecutable extraido). PCSX2 puede arrancarlo.'] }
             : { blockers: ['Este ELF es ' + elf.machine + ', no MIPS de PS2.'] });
    }
    if (startsWith(b, 'MComprHD') || startsWith(b, 'MCompr')) {
      return result('CHD (disco comprimido)', null, null, [['Formato', 'CHD de MAME']],
        { notes: ['PCSX2 lee CHD directamente.'] });
    }
    var iso = parseIso(b, size);
    if (iso) {
      var facts = [['Volumen', iso.volume || '(sin nombre)'], ['Archivos en la raiz', iso.files.length]];
      if (iso.boot) facts.push(['Ejecutable de arranque', iso.boot]);
      var isPS2 = iso.boot && /\.ELF/i.test(iso.boot) || (iso.code && /^(SLUS|SLES|SLPS|SCUS|SCES|SLPM|SCPS|SLKA)/.test(iso.code));
      return result(isPS2 ? 'Imagen de disco PS2 (ISO9660)' : 'Imagen de disco (ISO9660)', iso.volume || null, iso.code, facts,
        isPS2 ? { notes: ['Codigo de disco: ' + (iso.code || 'desconocido') + '. PCSX2 lo reconoce y aplica sus ajustes por juego.'] }
              : { blockers: ['Parece una imagen de disco, pero sin SYSTEM.CNF de PS2 reconocible en el trozo analizado. Puede ser de PS1: prueba AnyPS1.'] });
    }
    return noResult('No reconozco este archivo como juego de PS2. Formatos: ISO/BIN+CUE, ELF o CHD.');
  }

  function parsePS3(b, name, size) {
    var sfo = parseSfo(b);
    if (sfo) {
      return result('PARAM.SFO de PS3', sfo.TITLE || null, sfo.TITLE_ID || null, [
        ['Titulo', sfo.TITLE || '?'], ['Title ID', sfo.TITLE_ID || '?'],
        ['Categoria', sfo.CATEGORY || '?'], ['Version', sfo.APP_VER || sfo.VERSION || '?']
      ], { notes: ['Es solo el archivo de metadatos, no el juego. Sirve para identificarlo: ' + (sfo.TITLE_ID || '') + '.'] });
    }
    if (b[0] === 0x7f && startsWith(b, 'PKG', 1)) {
      var contentId = ascii(b, 0x30, 48);
      var m = contentId.match(/([A-Z]{4}\d{5})/);
      return result('PKG de PS3', null, m ? m[1] : null, [
        ['Content ID', contentId || '?'],
        ['Tipo', u16be(b, 4) === 1 ? 'Retail (PSN)' : 'Debug']
      ], { notes: ['RPCS3 instala PKG desde su menu. Si el juego pide archivo .rap, es tu licencia: AnyPS3 no incluye ninguna.'],
           blockers: ['Los PKG de PSN necesitan su archivo de licencia .rap de tu cuenta para funcionar.'] });
    }
    if (u32be(b, 0) === 0x53434500) {
      return result('SELF de PS3 (EBOOT.BIN)', null, null, [['Formato', 'SELF firmado de PS3']],
        { notes: ['Ejecutable firmado de PS3. RPCS3 lo arranca dentro de la carpeta del juego (dev_hdd0/game/<ID>).'] });
    }
    var elf = parseElf(b);
    if (elf && elf.machine === 'PowerPC64') {
      return result('ELF de PS3 (sin firmar)', null, null, [['Arquitectura', 'PowerPC64 big-endian']],
        { notes: ['ELF de PS3 descifrado/homebrew. RPCS3 puede arrancarlo.'] });
    }
    var iso = parseIso(b, size);
    if (iso) {
      var hasPs3 = iso.files.some(function (f) { return /PS3_GAME|PS3_DISC/i.test(f.name); });
      return result('Imagen de disco PS3', iso.volume || null, null, [
        ['Volumen', iso.volume || '(sin nombre)'],
        ['Carpeta PS3_GAME', hasPs3 ? 'Si' : 'No vista en la raiz']
      ], hasPs3 ? {} : { blockers: ['ISO sin estructura PS3_GAME visible: puede no ser un disco de PS3.'] });
    }
    return noResult('No reconozco este archivo como juego de PS3. Formatos: PKG, ISO, EBOOT.BIN o PARAM.SFO.');
  }

  function parsePS4(b, name, size) {
    var sfo = parseSfo(b);
    if (sfo) {
      return result('param.sfo de PS4', sfo.TITLE || null, sfo.TITLE_ID || null, [
        ['Titulo', sfo.TITLE || '?'], ['Title ID', sfo.TITLE_ID || '?'],
        ['Categoria', sfo.CATEGORY || '?'], ['Version', sfo.APP_VER || sfo.VERSION || '?']
      ], { scoreAdjust: 10, notes: ['Metadatos del juego. El ejecutable eboot.bin es x86-64, como tu PC.'] });
    }
    if (b[0] === 0x7f && startsWith(b, 'CNT', 1)) {
      var contentId = ascii(b, 0x40, 36);
      var m = contentId.match(/([A-Z]{4}\d{5})/);
      return result('PKG de PS4', null, m ? m[1] : null, [
        ['Content ID', contentId || '?'],
        ['Arquitectura del juego', 'x86-64 (como un PC)']
      ], { scoreAdjust: 12,
           notes: ['La PS4 es x86-64: es la candidata a relinker tipo AnyPS5. Hoy el paquete va para shadPS4.'],
           blockers: ['El PKG va cifrado: shadPS4 necesita el juego descifrado (carpeta con eboot.bin) de tu propia consola.'] });
    }
    if (u32be(b, 0) === 0x53434500) {
      return result('SELF de PS4 (eboot.bin)', null, null, [['Formato', 'SELF de PS4, codigo x86-64']],
        { scoreAdjust: 15, notes: ['Ejecutable x86-64 de PS4. shadPS4 lo arranca dentro de la carpeta del juego.'] });
    }
    var elf = parseElf(b);
    if (elf && elf.machine === 'x86-64') {
      return result('ELF x86-64 (eboot descifrado)', null, null, [['Arquitectura', 'x86-64']],
        { scoreAdjust: 18, notes: ['Codigo nativo de PC: el mismo tipo de ejecutable que AnyPS5 reenlaza en PS5.'] });
    }
    return noResult('No reconozco este archivo como juego de PS4. Formatos: PKG, eboot.bin/SELF o param.sfo.');
  }

  /* ---------- Parsers Nintendo ---------- */
  function parseNES(b, name, size) {
    if (startsWith(b, 'FDS\x1a')) {
      return result('Disco Famicom (FDS)', null, null, [['Lados', b[4] || 1]],
        { notes: ['Mesen lee FDS si le das la BIOS de tu Famicom Disk System.'],
          blockers: ['FDS necesita la BIOS original del Disk System, que no va incluida.'] });
    }
    if (!startsWith(b, 'NES\x1a')) return noResult('No es una ROM iNES (.nes). Si es de otra consola, elige su Any en la lista.');
    var prg = b[4] * 16, chr = b[5] * 8;
    var mapper = (b[6] >> 4) | (b[7] & 0xf0);
    var nes2 = (b[7] & 0x0c) === 0x08;
    if (nes2) mapper |= (b[8] & 0x0f) << 8;
    var mirroring = (b[6] & 8) ? '4 pantallas' : (b[6] & 1) ? 'Vertical' : 'Horizontal';
    var facts = [['Mapper', mapper], ['PRG-ROM', prg + ' KB'], ['CHR-ROM', chr ? chr + ' KB' : 'CHR-RAM'],
      ['Espejado', mirroring], ['Formato', nes2 ? 'NES 2.0' : 'iNES']];
    if (b[6] & 2) facts.push(['Bateria (guardado)', 'Si']);
    var garbage = false;
    for (var i = 7; i < 16 && !nes2; i++) if (b[i] && i !== 7) garbage = true;
    var r = result('ROM NES (iNES)', null, null, facts, {});
    if (garbage && !nes2) {
      var fixed = new Uint8Array(b);
      for (var j = 8; j < 16; j++) fixed[j] = 0;
      r.fix = { name: name.replace(/\.nes$/i, '') + '-cabecera-limpia.nes', bytes: fixed,
        desc: 'Cabecera iNES limpia (quita la basura tipo DiskDude que confunde a los emuladores)' };
      r.notes.push('La cabecera trae basura antigua (tipo DiskDude): te dejo la ROM con la cabecera limpia para descargar.');
      r.scoreAdjust = 6;
    }
    return r;
  }

  function snesHeaderAt(b, off) {
    if (off + 64 > b.length) return null;
    var title = ascii(b, off, 21);
    var mapMode = b[off + 0x15];
    var checksum = u16le(b, off + 0x1e), complement = u16le(b, off + 0x1c);
    var valid = (checksum ^ complement) === 0xffff && title.length >= 3;
    return { off: off, title: title, mapMode: mapMode, checksum: checksum, complement: complement, valid: valid };
  }
  function parseSNES(b, name, size) {
    var smc = (size % 1024) === 512;
    var base = smc ? 512 : 0;
    var candidates = [base + 0x7fc0, base + 0xffc0, base + 0x40ffc0];
    var head = null;
    for (var i = 0; i < candidates.length; i++) {
      var h = snesHeaderAt(b, candidates[i]);
      if (h && h.valid) { head = h; break; }
      if (h && !head && h.title) head = h;
    }
    if (!head) return noResult('No encuentro la cabecera interna de SNES. Formatos: .sfc o .smc.');
    var mode = (head.mapMode & 1) ? 'HiROM' : 'LoROM';
    if (head.mapMode >= 0x30) mode += ' + FastROM';
    var facts = [['Titulo interno', head.title], ['Mapa', mode],
      ['Checksum', '0x' + hex(head.checksum, 4) + (head.valid ? ' (correcto)' : ' (no cuadra)')]];
    if (smc) facts.push(['Cabecera de copiadora', 'Si (512 bytes SMC)']);
    var r = result('ROM SNES', head.title, null, facts, {});
    if (smc) {
      r.fix = { name: name.replace(/\.(smc|sfc|fig|swc)$/i, '') + '.sfc', bytes: b.subarray(512),
        desc: 'ROM sin la cabecera de copiadora SMC, en formato .sfc limpio' };
      r.notes.push('Trae cabecera de copiadora SMC: te dejo la ROM limpia en .sfc para descargar.');
      r.scoreAdjust = 8;
    } else if (!head.valid && (size & (size - 1)) === 0) {
      var fixed = new Uint8Array(b);
      var sum = 510;
      for (var j = 0; j < fixed.length; j++) {
        if (j >= head.off + 0x1c && j < head.off + 0x20) continue;
        sum = (sum + fixed[j]) & 0xffff;
      }
      fixed[head.off + 0x1c] = (~sum) & 255; fixed[head.off + 0x1d] = ((~sum) >> 8) & 255;
      fixed[head.off + 0x1e] = sum & 255; fixed[head.off + 0x1f] = (sum >> 8) & 255;
      r.fix = { name: name.replace(/\.(smc|sfc|fig|swc)$/i, '') + '-checksum-ok.sfc', bytes: fixed,
        desc: 'ROM con el checksum interno reparado' };
      r.notes.push('El checksum interno no cuadraba: te dejo la ROM reparada para descargar.');
      r.scoreAdjust = 6;
    }
    return r;
  }

  function parseN64(b, name, size) {
    var magic = u32be(b, 0);
    var order = null;
    if (magic === 0x80371240) order = 'z64';
    else if (magic === 0x37804012) order = 'v64';
    else if (magic === 0x40123780) order = 'n64';
    if (!order) return noResult('No es una ROM de Nintendo 64 (.z64/.n64/.v64).');
    function byteAt(i) {
      if (order === 'z64') return b[i];
      if (order === 'v64') return b[i ^ 1];
      return b[(i & ~3) + (3 - (i & 3))];
    }
    function textAt(off, len) {
      var s = '';
      for (var i = 0; i < len; i++) { var c = byteAt(off + i); if (!c) break; s += (c >= 32 && c < 127) ? String.fromCharCode(c) : ' '; }
      return s.replace(/\s+/g, ' ').trim();
    }
    var title = textAt(0x20, 20);
    var code = textAt(0x3b, 4);
    var country = { E: 'USA', P: 'Europa', J: 'Japon', D: 'Alemania', F: 'Francia', S: 'Espana', I: 'Italia', U: 'Australia' }[code.charAt(3)] || code.charAt(3);
    var r = result('ROM Nintendo 64 (' + order.toUpperCase() + ')', title, code, [
      ['Titulo interno', title || '?'], ['Codigo', code || '?'], ['Region', country || '?'],
      ['Orden de bytes', order === 'z64' ? 'Big-endian (original)' : order === 'v64' ? 'Bytes intercambiados (V64)' : 'Little-endian (N64)']
    ], {});
    if (order !== 'z64') {
      var fixed = new Uint8Array(b.length);
      for (var i = 0; i < b.length; i++) fixed[i] = byteAt(i);
      r.fix = { name: name.replace(/\.(z64|n64|v64|rom)$/i, '') + '.z64', bytes: fixed,
        desc: 'ROM convertida a .z64 big-endian, el formato original del cartucho' };
      r.notes.push('Tu ROM venia en formato ' + order.toUpperCase() + ': te la convierto a .z64 de verdad, byte a byte.');
      r.scoreAdjust = 12;
    }
    return r;
  }

  function discHeader(b) {
    var code = ascii(b, 0, 6);
    var maker = ascii(b, 6, 2);
    var title = ascii(b, 0x20, 96);
    return { code: code, maker: maker, title: title };
  }
  function parseGameCube(b, name, size) {
    if (startsWith(b, 'RVZ\x01')) {
      return result('Disco RVZ (Dolphin)', null, null, [['Formato', 'RVZ comprimido de Dolphin']],
        { notes: ['Dolphin lee RVZ directamente.'] });
    }
    if (u32be(b, 0x1c) !== 0xc2339f3d) {
      if (u32be(b, 0x18) === 0x5d1c9ea3) return noResult('Esto es un disco de Wii, no de GameCube. Prueba AnyWii.');
      return noResult('No reconozco la cabecera de disco GameCube. Formatos: ISO/GCM, GCZ o RVZ.');
    }
    var h = discHeader(b);
    var makers = { '01': 'Nintendo', '08': 'Capcom', '41': 'Ubisoft', '52': 'Activision', '5d': 'Midway', '69': 'Electronic Arts', '7d': 'Namco', '8p': 'Sega' };
    return result('Disco GameCube', h.title, h.code, [
      ['Titulo del disco', h.title || '?'], ['Codigo de juego', h.code],
      ['Editor', makers[h.maker.toLowerCase()] || h.maker],
      ['Revision', b[7]]
    ], { notes: ['Dolphin reconoce el codigo ' + h.code + ' y aplica su configuracion por juego.'] });
  }
  function parseWii(b, name, size) {
    if (startsWith(b, 'WBFS')) {
      var h = discHeader(b.subarray(0x100));
      return result('Disco Wii (WBFS)', h.title, h.code, [
        ['Titulo del disco', h.title || '?'], ['Codigo de juego', h.code]
      ], { notes: ['Dolphin lee WBFS directamente.'] });
    }
    if (startsWith(b, 'RVZ\x01')) {
      return result('Disco RVZ (Dolphin)', null, null, [['Formato', 'RVZ comprimido de Dolphin']],
        { notes: ['Dolphin lee RVZ directamente.'] });
    }
    if (startsWith(b, 'WAD') || u32be(b, 0) === 0x20) {
      return result('Canal Wii (WAD)', null, null, [['Formato', 'WAD instalable de Wii']],
        { notes: ['Dolphin puede instalar WAD en su NAND emulada.'] });
    }
    if (u32be(b, 0x18) !== 0x5d1c9ea3) {
      if (u32be(b, 0x1c) === 0xc2339f3d) return noResult('Esto es un disco de GameCube, no de Wii. Prueba AnyGameCube.');
      return noResult('No reconozco la cabecera de disco Wii. Formatos: ISO, WBFS, RVZ o WAD.');
    }
    var d = discHeader(b);
    return result('Disco Wii', d.title, d.code, [
      ['Titulo del disco', d.title || '?'], ['Codigo de juego', d.code], ['Revision', b[7]]
    ], { notes: ['Dolphin reconoce el codigo ' + d.code + '. El mando de Wii puede ser real por Bluetooth o emulado.'] });
  }
  function parseWiiU(b, name, size) {
    var elf = parseElf(b);
    if (elf && elf.machine === 'PowerPC') {
      return result('RPX de Wii U', null, null, [['Arquitectura', 'PowerPC ' + elf.bits + ' bits ' + elf.endian]],
        { notes: ['Ejecutable RPX de Wii U. Cemu lo arranca si va en su carpeta code/ con content/ y meta/.'] });
    }
    if (startsWith(b, 'WUP') || /\.app$/i.test(name)) {
      return result('Contenido WUP de Wii U', null, null, [['Formato', 'Paquete instalable WUP (.app/.h3)']],
        { notes: ['Cemu instala contenido WUP desde su menu. Necesita tu title key, que no va incluida.'],
          blockers: ['El contenido WUP necesita tu title key para descifrarse.'] });
    }
    if (/\.(wud|wux)$/i.test(name)) {
      return result('Disco Wii U (WUD/WUX)', null, null, [['Formato', 'Imagen de disco Wii U']],
        { notes: ['Cemu lee WUD/WUX con tu clave de disco, que no va incluida.'],
          blockers: ['WUD/WUX necesita tu clave de disco de Wii U.'] });
    }
    return noResult('No reconozco este archivo como juego de Wii U. Formatos: RPX, WUD/WUX o WUP (.app).');
  }
  function parseSwitch(b, name, size) {
    if (startsWith(b, 'PFS0')) {
      var count = u32le(b, 4), strSize = u32le(b, 8);
      var headerSize = 16 + count * 24 + strSize;
      var names = [];
      for (var i = 0; i < Math.min(count, 50); i++) {
        var p = 16 + i * 24;
        var nameOff = u32le(b, p + 16);
        names.push(ascii(b, 16 + count * 24 + nameOff, 64));
      }
      var mainNca = names.filter(function (n) { return /\.nca$/i.test(n); })
        .sort(function (x, y) { return y.length - x.length; })[0];
      return result('NSP de Switch (PFS0)', null, null, [
        ['Archivos dentro', count],
        ['Contenido', names.slice(0, 6).join(', ') + (count > 6 ? '…' : '')],
        ['Cabecera', humanBytes(headerSize)]
      ], { notes: ['Contenido real del NSP listado sin descifrar nada. El emulador necesita tus claves de tu Switch, que no van incluidas.'],
           blockers: ['Switch exige tus propias claves (prod.keys) de tu consola: sin ellas ningun emulador arranca el juego.'] });
    }
    if (startsWith(b, 'HEAD', 0x100)) {
      return result('XCI de Switch (cartucho)', null, null, [['Formato', 'XCI, imagen de cartucho']],
        { blockers: ['Switch exige tus propias claves (prod.keys) de tu consola.'] });
    }
    if (startsWith(b, 'NCA3', 0x200) || startsWith(b, 'NCA2', 0x200)) {
      return result('NCA de Switch', null, null, [['Formato', 'NCA cifrado']],
        { blockers: ['Switch exige tus propias claves (prod.keys) de tu consola.'] });
    }
    if (startsWith(b, 'NRO0', 0x10)) {
      return result('NRO homebrew de Switch', null, null, [['Formato', 'NRO, ejecutable homebrew ARM64']],
        { scoreAdjust: 14, notes: ['Homebrew sin cifrar: el emulador lo arranca sin claves de juegos comerciales.'] });
    }
    return noResult('No reconozco este archivo como juego de Switch. Formatos: NSP, XCI, NCA o NRO.');
  }

  var GB_MBC = { 0: 'Solo ROM', 1: 'MBC1', 2: 'MBC1+RAM', 3: 'MBC1+RAM+Bateria', 5: 'MBC2', 6: 'MBC2+Bateria',
    0x0f: 'MBC3+Timer+Bateria', 0x10: 'MBC3+Timer+RAM+Bateria', 0x11: 'MBC3', 0x12: 'MBC3+RAM', 0x13: 'MBC3+RAM+Bateria',
    0x19: 'MBC5', 0x1a: 'MBC5+RAM', 0x1b: 'MBC5+RAM+Bateria', 0x1c: 'MBC5+Rumble', 0x1d: 'MBC5+Rumble+RAM', 0x1e: 'MBC5+Rumble+RAM+Bateria',
    0x20: 'MBC6', 0x22: 'MBC7+Sensor+Bateria', 0xfc: 'Pocket Camera', 0xfd: 'Bandai TAMA5', 0xfe: 'HuC3', 0xff: 'HuC1+RAM+Bateria' };
  function parseGameBoy(b, name, size) {
    var logo = [0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b, 0x03, 0x73, 0x00, 0x83, 0x00, 0x0c, 0x00, 0x0d];
    for (var i = 0; i < logo.length; i++) {
      if (b[0x104 + i] !== logo[i]) return noResult('No es una ROM de Game Boy: falta el logo de Nintendo en la cabecera.');
    }
    var title = ascii(b, 0x134, 16);
    var cgb = b[0x143];
    var type = b[0x147];
    var romSize = 32 << b[0x148];
    var ramSizes = ['Sin RAM', '2 KB', '8 KB', '32 KB', '128 KB', '64 KB'];
    var chk = 0;
    for (var j = 0x134; j <= 0x14c; j++) chk = (chk - b[j] - 1) & 255;
    var chkOk = chk === b[0x14d];
    var r = result(cgb === 0xc0 ? 'ROM Game Boy Color' : cgb === 0x80 ? 'ROM Game Boy (compatible Color)' : 'ROM Game Boy',
      title, null, [
        ['Titulo interno', title || '?'],
        ['Cartucho', GB_MBC[type] || ('Tipo 0x' + hex(type))],
        ['ROM', romSize + ' KB'], ['RAM', ramSizes[b[0x149]] || '?'],
        ['Checksum de cabecera', chkOk ? 'Correcto' : 'MAL (la consola real no arrancaria)']
      ], {});
    if (!chkOk) {
      var fixed = new Uint8Array(b);
      fixed[0x14d] = chk;
      var global = 0;
      for (var k = 0; k < fixed.length; k++) {
        if (k === 0x14e || k === 0x14f) continue;
        global = (global + fixed[k]) & 0xffff;
      }
      fixed[0x14e] = (global >> 8) & 255; fixed[0x14f] = global & 255;
      r.fix = { name: name.replace(/\.(gb|gbc|sgb)$/i, '') + '-reparada' + (cgb ? '.gbc' : '.gb'), bytes: fixed,
        desc: 'ROM con los checksums de cabecera y global reparados' };
      r.notes.push('El checksum de cabecera estaba mal: te dejo la ROM reparada para descargar.');
      r.scoreAdjust = 10;
    }
    return r;
  }
  function parseGBA(b, name, size) {
    var title = ascii(b, 0xa0, 12);
    var code = ascii(b, 0xac, 4);
    var maker = ascii(b, 0xb0, 2);
    if (b[0xb2] !== 0x96) return noResult('No es una ROM de Game Boy Advance: falta el byte fijo 0x96 de la cabecera.');
    var chk = 0;
    for (var i = 0xa0; i <= 0xbc; i++) chk = (chk - b[i]) & 255;
    chk = (chk - 0x19) & 255;
    var chkOk = chk === b[0xbd];
    var r = result('ROM Game Boy Advance', title, code, [
      ['Titulo interno', title || '?'], ['Codigo de juego', code || '?'],
      ['Editor (codigo)', maker || '?'],
      ['Checksum de cabecera', chkOk ? 'Correcto' : 'MAL']
    ], {});
    if (!chkOk) {
      var fixed = new Uint8Array(b);
      fixed[0xbd] = chk;
      r.fix = { name: name.replace(/\.(gba|agb|bin)$/i, '') + '-reparada.gba', bytes: fixed,
        desc: 'ROM con el checksum de cabecera reparado' };
      r.notes.push('El checksum de cabecera estaba mal: te dejo la ROM reparada para descargar.');
      r.scoreAdjust = 10;
    }
    return r;
  }
  function parseDS(b, name, size) {
    var title = ascii(b, 0, 12);
    var code = ascii(b, 0x0c, 4);
    var maker = ascii(b, 0x10, 2);
    var unit = b[0x12];
    if (!title || !/^[A-Z0-9]{4}$/.test(code)) {
      return noResult('No reconozco la cabecera de Nintendo DS (.nds).');
    }
    var capacity = 128 << b[0x14];
    var storedCrc = u16le(b, 0x15e);
    var realCrc = crc16(b, 0, 0x15e);
    var r = result(unit === 3 ? 'ROM Nintendo DSi' : unit === 2 ? 'ROM DS (con mejoras DSi)' : 'ROM Nintendo DS',
      title, code, [
        ['Titulo interno', title], ['Codigo de juego', code], ['Editor (codigo)', maker],
        ['Capacidad del cartucho', humanBytes(capacity * 1024)],
        ['CRC de cabecera', storedCrc === realCrc ? 'Correcto' : 'MAL']
      ], {});
    if (storedCrc !== realCrc) {
      var fixed = new Uint8Array(b);
      fixed[0x15e] = realCrc & 255; fixed[0x15f] = (realCrc >> 8) & 255;
      r.fix = { name: name.replace(/\.(nds|srl|dsi)$/i, '') + '-reparada.nds', bytes: fixed,
        desc: 'ROM con el CRC de cabecera reparado' };
      r.notes.push('El CRC de cabecera estaba mal: te dejo la ROM reparada para descargar.');
      r.scoreAdjust = 10;
    }
    return r;
  }
  function parse3DS(b, name, size) {
    function ncchAt(off) {
      if (off + 0x200 > b.length || !startsWith(b, 'NCCH', off + 0x100)) return null;
      var titleId = '';
      for (var i = 7; i >= 0; i--) titleId += hex(b[off + 0x108 + i]);
      return { titleId: titleId, productCode: ascii(b, off + 0x150, 16) };
    }
    var direct = ncchAt(0) || ncchAt(0x4000);
    if (direct) {
      return result('ROM 3DS (NCCH/CCI)', null, direct.titleId, [
        ['Title ID', direct.titleId], ['Codigo de producto', direct.productCode || '?']
      ], { notes: ['Azahar arranca CCI/CXI descifrados o con tus claves de tu 3DS.'],
           blockers: ['Si va cifrada, necesita tus claves (aes_keys.txt) de tu 3DS.'] });
    }
    /* CIA: cabecera + certificado + ticket + TMD + contenido */
    if (u32le(b, 0) === 0x2020 && b.length > 0x20) {
      return result('CIA de 3DS (instalable)', null, null, [['Formato', 'CIA instalable']],
        { notes: ['Azahar instala CIA desde su menu.'],
          blockers: ['Si va cifrada, necesita tus claves (aes_keys.txt) de tu 3DS.'] });
    }
    return noResult('No reconozco este archivo como juego de 3DS. Formatos: .3ds/.cci, .cia o .cxi.');
  }
  function parseVirtualBoy(b, name, size) {
    if (size < 1024 || (size & (size - 1)) !== 0) {
      return noResult('Una ROM de Virtual Boy mide una potencia de dos (512 KB, 1 MB, 2 MB…). Este archivo no cuadra.');
    }
    var headerOff = size - 544;
    var title = headerOff > 0 && headerOff < b.length ? ascii(b, Math.min(headerOff, b.length - 32), 20) : '';
    return result('ROM Virtual Boy', title || null, null, [
      ['Tamano', humanBytes(size)],
      ['Titulo interno', title || '(no legible en el trozo analizado)']
    ], { notes: ['Mednafen emula Virtual Boy en rojo y negro, con gafas 3D opcionales.'] });
  }

  var PARSERS = {
    ps1: parsePS1, ps2: parsePS2, ps3: parsePS3, ps4: parsePS4,
    nes: parseNES, snes: parseSNES, n64: parseN64, gamecube: parseGameCube,
    wii: parseWii, wiiu: parseWiiU, switch: parseSwitch, gameboy: parseGameBoy,
    gba: parseGBA, ds: parseDS, '3ds': parse3DS, virtualboy: parseVirtualBoy
  };

  /* ---------- Analisis y paquetes ---------- */
  function detectOther(b, name, size, exceptId) {
    var ids = Object.keys(PARSERS);
    for (var i = 0; i < ids.length; i++) {
      if (ids[i] === exceptId) continue;
      try {
        var r = PARSERS[ids[i]](b, name, size);
        if (r.recognized && r.format) return profileById(ids[i]);
      } catch (e) { /* sigue probando */ }
    }
    return null;
  }

  function analyze(bytes, fileName, fileSize, profileId, log) {
    log = log || function () {};
    var profile = profileById(profileId);
    if (!profile) throw new Error('Consola desconocida: ' + profileId);
    var ext = (fileName.split('.').pop() || '').toLowerCase();
    log('Archivo leido: ' + humanBytes(fileSize) + '. Todo ocurre en tu navegador.');
    var r = PARSERS[profileId](bytes, fileName, fileSize);
    var notes = r.notes.slice(), blockers = r.blockers.slice();
    if (!r.recognized) {
      var other = detectOther(bytes, fileName, fileSize, profileId);
      if (other) {
        blockers.push('Esto parece de ' + other.console + ': prueba ' + other.name + ' en la lista de consolas.');
        log('Detectado como posible ' + other.console + '.');
      }
    }
    if (profile.exts.indexOf(ext) < 0) {
      notes.push('La extension .' + ext + ' no es la habitual de ' + profile.console +
        ' (' + profile.formats + '), pero manda el contenido, no el nombre.');
    }
    if (r.fix && bytes.length < fileSize) {
      notes.push('La conversion de formato necesita el archivo entero y este es enorme: se omite para no generar un archivo truncado.');
      r.fix = null;
    }
    var score = Math.max(3, Math.min(96, profile.score + (r.recognized ? 34 : 0) + r.scoreAdjust - blockers.length * 5));
    var verdict;
    if (!r.recognized) {
      verdict = { level: 'runtime', title: 'No reconocido como ' + profile.console,
        detail: blockers[0] || 'El archivo no cuadra con los formatos de esta consola.' };
    } else if (profileId === 'ps4') {
      verdict = { level: 'parcial', title: 'x86-64: el mas cercano a conversion nativa',
        detail: profile.note };
    } else if (r.fix) {
      verdict = { level: 'convertible', title: 'Reconocido y con conversion real lista',
        detail: r.fix.desc + '. Ademas te dejo el paquete de escritorio para jugarlo en Windows y Linux.' };
    } else {
      verdict = { level: 'parcial', title: 'Reconocido: paquete de escritorio listo',
        detail: profile.note };
    }
    log(r.recognized ? ('Reconocido: ' + r.format + (r.title ? ' — ' + r.title : '') + '.')
                     : 'No reconocido como ' + profile.console + '.');
    return {
      profile: profile, fileName: fileName, fileSize: fileSize, headBytes: bytes,
      recognized: r.recognized, format: r.format, title: r.title, code: r.code,
      facts: r.facts, blockers: blockers, notes: notes, fix: r.fix,
      score: score, verdict: verdict,
      appName: r.title || fileName.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '),
      slug: slugify((r.title || fileName) + '-' + profile.id)
    };
  }

  function reportObject(a) {
    return {
      herramienta: a.profile.name, consola: a.profile.console, cpu: a.profile.cpu,
      archivo: a.fileName, tamanoBytes: a.fileSize, reconocido: a.recognized,
      formato: a.format, titulo: a.title, codigo: a.code,
      datos: a.facts.map(function (f) { return { campo: f[0], valor: String(f[1]) }; }),
      veredicto: a.verdict, puntuacionCompatibilidad: a.score,
      bloqueos: a.blockers, notas: a.notes,
      conversionReal: a.fix ? a.fix.desc : null,
      emuladorRecomendado: a.profile.emulator.name + ' (' + a.profile.emulator.url + ')'
    };
  }

  /* gamePart: {data, size, crc} con el juego COMPLETO, sea cual sea su tamano.
     data puede ser el Blob del archivo original: el ZIP se monta por partes
     y el juego nunca se copia entero en memoria. Solo va sin juego si el
     usuario cancela el aviso de juego grande. */
  function buildBundleParts(a, platform, gamePart) {
    var p = a.profile, emu = p.emulator;
    var w = new ZipWriter();
    var gameName = sanitizePath(a.fileName) || ('juego.' + p.exts[0]);
    if (gamePart) w.addPart(gameName, gamePart.data, gamePart.size, gamePart.crc);
    else w.add('PON-TU-JUEGO-AQUI.txt',
      'Has cancelado el aviso de juego grande, asi que tu juego (' + humanBytes(a.fileSize) + ') no va dentro de este ZIP.\n' +
      'Copia tu archivo "' + gameName + '" en esta misma carpeta y ejecuta el lanzador.\n');
    w.add(p.id + '-informe.json', JSON.stringify(reportObject(a), null, 2));
    if (a.fix) w.add(a.fix.name, a.fix.bytes);
    var readme = [
      a.appName + ' en ' + (platform === 'windows' ? 'Windows' : 'Linux') + ' — paquete ' + p.name,
      '========================================================',
      '',
      'Consola: ' + p.console + ' (' + p.cpu + ')',
      'Formato detectado: ' + (a.format || 'no reconocido'),
      a.code ? 'Codigo: ' + a.code : '',
      '',
      'Veredicto: ' + a.verdict.title,
      a.verdict.detail,
      '',
      'Como jugar:',
      '  1. Instala ' + emu.name + ' (gratis y de codigo abierto): ' + emu.url,
      platform === 'windows'
        ? '  2. Deja ' + emu.win + ' en esta carpeta o en tu PATH.'
        : '  2. Asegurate de que el comando ' + emu.linux + ' esta en tu PATH.',
      '  3. Ejecuta el lanzador ' + (platform === 'windows' ? 'jugar.bat' : 'jugar.sh') + '.',
      '',
      a.fix ? 'Conversion incluida: ' + a.fix.name + ' — ' + a.fix.desc + '.' : '',
      'Este paquete no incluye el juego de nadie ni BIOS/firmware/claves:',
      'el archivo del juego es tu copia, tal cual la soltaste en la web.',
      ''
    ].filter(function (l) { return l !== ''; }).join(platform === 'windows' ? '\r\n' : '\n');
    w.add('LEEME-' + p.name.toUpperCase() + '.txt', readme);
    if (platform === 'windows') {
      w.add('jugar.bat', [
        '@echo off', 'cd /d %~dp0',
        'set JUEGO=' + (a.fix ? a.fix.name : gameName),
        'if not exist "%JUEGO%" (',
        '  echo Falta %JUEGO% en esta carpeta. Copia tu juego aqui y vuelve a ejecutar.',
        '  pause', '  exit /b 1', ')',
        'where ' + emu.win + ' >nul 2>nul',
        'if exist "' + emu.win + '" (',
        '  start "" "' + emu.win + '" "%JUEGO%"',
        ') else if not errorlevel 1 (',
        '  start "" ' + emu.win + ' "%JUEGO%"',
        ') else (',
        '  echo Falta ' + emu.name + '. Descargalo gratis de ' + emu.url,
        '  echo y deja ' + emu.win + ' en esta carpeta.',
        '  pause', ')', ''
      ].join('\r\n'));
    } else {
      w.add('jugar.sh', [
        '#!/usr/bin/env bash', 'cd "$(dirname "$0")"',
        'JUEGO="' + (a.fix ? a.fix.name : gameName) + '"',
        'if [ ! -f "$JUEGO" ]; then',
        '  echo "Falta $JUEGO en esta carpeta. Copia tu juego aqui y vuelve a ejecutar."',
        '  exit 1', 'fi',
        'if command -v ' + emu.linux + ' >/dev/null 2>&1; then',
        '  exec ' + emu.linux + ' "$JUEGO"',
        'elif [ -x "./' + emu.linux + '" ]; then',
        '  exec "./' + emu.linux + '" "$JUEGO"',
        'else',
        '  echo "Falta ' + emu.name + '. Descargalo gratis de ' + emu.url + '"',
        '  exit 1', 'fi', ''
      ].join('\n'));
    }
    var built = w.buildParts();
    return { name: a.slug + '-' + platform + '-' + p.id + '.zip', parts: built.parts, size: built.size };
  }
  function buildBundle(a, platform, originalBytes) {
    var gamePart = originalBytes
      ? { data: originalBytes, size: originalBytes.length, crc: crc32(originalBytes) }
      : null;
    var built = buildBundleParts(a, platform, gamePart);
    return { name: built.name, bytes: concat(built.parts) };
  }

  /* ---------- Archivos de ejemplo (cabeceras sinteticas, sin juego) ---------- */
  function demoBytes(profileId) {
    var b, i;
    switch (profileId) {
      case 'ps1': case 'ps2': return makeIsoDemo(profileId);
      case 'ps3': {
        b = new Uint8Array(512);
        b[0] = 0x7f; b.set(enc('PKG'), 1);
        b.set(enc('UP0001-BLES00001_00-ANYPS3DEMO000000'), 0x30);
        return { name: 'demo-ps3.pkg', bytes: b };
      }
      case 'ps4': {
        b = new Uint8Array(512);
        b[0] = 0x7f; b.set(enc('CNT'), 1);
        b.set(enc('EP0001-CUSA00001_00-ANYPS4DEMO000000'), 0x40);
        return { name: 'demo-ps4.pkg', bytes: b };
      }
      case 'nes': {
        b = new Uint8Array(16 + 16384 + 8192);
        b.set(enc('NES\x1a'), 0); b[4] = 1; b[5] = 1; b[6] = 0x01;
        return { name: 'demo-nes.nes', bytes: b };
      }
      case 'snes': {
        b = new Uint8Array(32768);
        var off = 0x7fc0;
        b.set(enc('ANY SNES DEMO        '), off);
        b[off + 0x15] = 0x20; b[off + 0x17] = 0x08;
        var sum = 510;
        for (i = 0; i < b.length; i++) {
          if (i >= off + 0x1c && i < off + 0x20) continue;
          sum = (sum + b[i]) & 0xffff;
        }
        b[off + 0x1c] = (~sum) & 255; b[off + 0x1d] = ((~sum) >> 8) & 255;
        b[off + 0x1e] = sum & 255; b[off + 0x1f] = (sum >> 8) & 255;
        return { name: 'demo-snes.sfc', bytes: b };
      }
      case 'n64': {
        b = new Uint8Array(1024 * 1024);
        b[0] = 0x80; b[1] = 0x37; b[2] = 0x12; b[3] = 0x40;
        b.set(enc('ANY N64 DEMO        '), 0x20);
        b.set(enc('NADE'), 0x3b);
        return { name: 'demo-n64.z64', bytes: b };
      }
      case 'gamecube': {
        b = new Uint8Array(32768);
        b.set(enc('GADE01'), 0); b.set(enc('01'), 6);
        b[0x1c] = 0xc2; b[0x1d] = 0x33; b[0x1e] = 0x9f; b[0x1f] = 0x3d;
        b.set(enc('Any GameCube Demo'), 0x20);
        return { name: 'demo-gamecube.iso', bytes: b };
      }
      case 'wii': {
        b = new Uint8Array(32768);
        b.set(enc('RADE01'), 0); b.set(enc('01'), 6);
        b[0x18] = 0x5d; b[0x19] = 0x1c; b[0x1a] = 0x9e; b[0x1b] = 0xa3;
        b.set(enc('Any Wii Demo'), 0x20);
        return { name: 'demo-wii.iso', bytes: b };
      }
      case 'wiiu': {
        b = new Uint8Array(4096);
        b.set(enc('\x7fELF'), 0); b[4] = 1; b[5] = 2; b[6] = 1;
        b[18] = 0; b[19] = 20;
        return { name: 'demo-wiiu.rpx', bytes: b };
      }
      case 'switch': {
        var names = ['demo.nca', 'demo.cnmt.nca'];
        var strTab = concat(names.map(function (n) { return concat([enc(n), new Uint8Array([0])]); }));
        b = new Uint8Array(16 + names.length * 24 + strTab.length + 256);
        b.set(enc('PFS0'), 0);
        var v = new DataView(b.buffer);
        v.setUint32(4, names.length, true);
        v.setUint32(8, strTab.length, true);
        var nameOff = 0;
        names.forEach(function (n, idx) {
          v.setUint32(16 + idx * 24 + 16, nameOff, true);
          nameOff += n.length + 1;
        });
        b.set(strTab, 16 + names.length * 24);
        return { name: 'demo-switch.nsp', bytes: b };
      }
      case 'gameboy': {
        b = new Uint8Array(32768);
        var logo = [0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b, 0x03, 0x73, 0x00, 0x83, 0x00, 0x0c, 0x00, 0x0d,
          0x00, 0x08, 0x11, 0x1f, 0x88, 0x89, 0x00, 0x0e, 0xdc, 0xcc, 0x6e, 0xe6, 0xdd, 0xdd, 0xd9, 0x99,
          0xbb, 0xbb, 0x67, 0x63, 0x6e, 0x0e, 0xec, 0xcc, 0xdd, 0xdc, 0x99, 0x9f, 0xbb, 0xb9, 0x33, 0x3e];
        b.set(logo, 0x104);
        b.set(enc('ANY GB DEMO'), 0x134);
        b[0x143] = 0x80; b[0x147] = 0x03; b[0x148] = 0; b[0x149] = 2;
        var chk = 0;
        for (i = 0x134; i <= 0x14c; i++) chk = (chk - b[i] - 1) & 255;
        b[0x14d] = chk;
        return { name: 'demo-gameboy.gbc', bytes: b };
      }
      case 'gba': {
        b = new Uint8Array(32768);
        b.set(enc('ANY GBA DEMO'), 0xa0);
        b.set(enc('AADE'), 0xac); b.set(enc('01'), 0xb0); b[0xb2] = 0x96;
        var c2 = 0;
        for (i = 0xa0; i <= 0xbc; i++) c2 = (c2 - b[i]) & 255;
        b[0xbd] = (c2 - 0x19) & 255;
        return { name: 'demo-gba.gba', bytes: b };
      }
      case 'ds': {
        b = new Uint8Array(131072);
        b.set(enc('ANY DS DEMO'), 0);
        b.set(enc('ANDE'), 0x0c); b.set(enc('01'), 0x10);
        b[0x14] = 0;
        var crc = crc16(b, 0, 0x15e);
        b[0x15e] = crc & 255; b[0x15f] = (crc >> 8) & 255;
        return { name: 'demo-ds.nds', bytes: b };
      }
      case '3ds': {
        b = new Uint8Array(16384);
        b.set(enc('NCCH'), 0x100);
        var tid = [0x00, 0x04, 0x00, 0x00, 0x0d, 0xde, 0x00, 0x00];
        for (i = 0; i < 8; i++) b[0x108 + i] = tid[7 - i];
        b.set(enc('CTR-P-ANDE'), 0x150);
        return { name: 'demo-3ds.3ds', bytes: b };
      }
      case 'virtualboy': {
        b = new Uint8Array(524288);
        b.set(enc('ANY VB DEMO'), b.length - 544);
        return { name: 'demo-virtualboy.vb', bytes: b };
      }
      default: throw new Error('Sin demo para ' + profileId);
    }
  }
  function makeIsoDemo(profileId) {
    var ss = 2048;
    var b = new Uint8Array(ss * 24);
    var pvd = 16 * ss;
    b[pvd] = 1; b.set(enc('CD001'), pvd + 1); b[pvd + 6] = 1;
    b.set(enc(profileId === 'ps1' ? 'ANY_PS1_DEMO' : 'ANY_PS2_DEMO'), pvd + 40);
    var rootLba = 20, cnfLba = 21;
    var rootRec = pvd + 156;
    b[rootRec] = 34;
    var v = new DataView(b.buffer);
    v.setUint32(rootRec + 2, rootLba, true);
    v.setUint32(rootRec + 10, ss, true);
    b[rootRec + 25] = 2; b[rootRec + 32] = 1;
    var bootName = profileId === 'ps1' ? 'SCES_000.01' : 'SLES_000.01';
    var cnf = (profileId === 'ps1' ? 'BOOT = cdrom:\\' : 'BOOT2 = cdrom0:\\') + bootName + ';1\n';
    b.set(enc(cnf), cnfLba * ss);
    var p = rootLba * ss;
    function dirEntry(name, lba, size, isDir) {
      var nameB = enc(name);
      var len = 33 + nameB.length + (nameB.length % 2 === 0 ? 1 : 0);
      b[p] = len;
      v.setUint32(p + 2, lba, true);
      v.setUint32(p + 10, size, true);
      b[p + 25] = isDir ? 2 : 0;
      b[p + 32] = nameB.length;
      b.set(nameB, p + 33);
      p += len;
    }
    dirEntry('\x00', rootLba, ss, true);
    dirEntry('\x01', rootLba, ss, true);
    dirEntry('SYSTEM.CNF;1', cnfLba, cnf.length, false);
    dirEntry(bootName + ';1', 22, 1024, false);
    return { name: 'demo-' + profileId + '.iso', bytes: b };
  }

  var api = {
    PROFILES: PROFILES, profileById: profileById, analyze: analyze,
    buildBundle: buildBundle, buildBundleParts: buildBundleParts,
    reportObject: reportObject, demoBytes: demoBytes,
    ZipWriter: ZipWriter, zipParts: zipParts, crc32: crc32, crc32Update: crc32Update,
    humanBytes: humanBytes, slugify: slugify,
    parseSfo: parseSfo, parseIso: parseIso, parseElf: parseElf,
    utf8Encode: enc, utf8Decode: dec
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.AnyConsolasCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
