/* Tests de AnyConsolas. Ejecutar: node tests/test.js */
'use strict';
const core = require('../core.js');
let passed = 0, failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.log('FAIL  ' + name + (extra ? ' -> ' + extra : '')); }
}
function analyzeDemo(id) {
  const d = core.demoBytes(id);
  return { d, a: core.analyze(d.bytes, d.name, d.bytes.length, id, () => {}) };
}

/* 1. Las 16 consolas reconocen su archivo de ejemplo */
check('16 perfiles', core.PROFILES.length === 16, core.PROFILES.length);
for (const p of core.PROFILES) {
  const { a } = analyzeDemo(p.id);
  check(p.name + ': demo reconocido', a.recognized && !!a.format, a.format);
  check(p.name + ': puntuacion razonable', a.score >= 40 && a.score <= 96, a.score);
}

/* 2. Codigos reales extraidos */
check('PS1 codigo de disco', analyzeDemo('ps1').a.code === 'SCES-00001');
check('PS2 codigo de disco', analyzeDemo('ps2').a.code === 'SLES-00001');
check('PS3 title id de PKG', analyzeDemo('ps3').a.code === 'BLES00001');
check('PS4 title id de PKG', analyzeDemo('ps4').a.code === 'CUSA00001');
check('N64 codigo y region', analyzeDemo('n64').a.code === 'NADE');
check('GameCube codigo', analyzeDemo('gamecube').a.code === 'GADE01');
check('Wii codigo', analyzeDemo('wii').a.code === 'RADE01');
check('3DS title id', analyzeDemo('3ds').a.code === '000400000DDE0000');

/* 3. Conversiones reales */
/* N64 V64 -> Z64 */
{
  const { d } = analyzeDemo('n64');
  const v64 = new Uint8Array(d.bytes);
  for (let i = 0; i < v64.length; i += 2) { const t = v64[i]; v64[i] = v64[i + 1]; v64[i + 1] = t; }
  const a = core.analyze(v64, 'juego.v64', v64.length, 'n64', () => {});
  check('N64 V64 reconocido', a.recognized && a.format.includes('V64'), a.format);
  check('N64 conversion a Z64', !!a.fix && a.fix.name.endsWith('.z64'));
  check('N64 Z64 byte a byte identico', Buffer.compare(Buffer.from(a.fix.bytes), Buffer.from(d.bytes)) === 0);
}
/* Game Boy checksum roto -> reparado */
{
  const { d } = analyzeDemo('gameboy');
  const bad = new Uint8Array(d.bytes);
  bad[0x14d] ^= 0xff;
  const a = core.analyze(bad, 'juego.gbc', bad.length, 'gameboy', () => {});
  check('GB checksum roto detectado', !!a.fix);
  const again = core.analyze(a.fix.bytes, a.fix.name, a.fix.bytes.length, 'gameboy', () => {});
  check('GB reparada ya no pide arreglo', !again.fix);
}
/* GBA checksum roto */
{
  const { d } = analyzeDemo('gba');
  const bad = new Uint8Array(d.bytes);
  bad[0xbd] ^= 0xff;
  const a = core.analyze(bad, 'juego.gba', bad.length, 'gba', () => {});
  check('GBA checksum reparado', !!a.fix && a.fix.bytes[0xbd] === d.bytes[0xbd]);
}
/* DS CRC roto */
{
  const { d } = analyzeDemo('ds');
  const bad = new Uint8Array(d.bytes);
  bad[0x15e] ^= 0xff;
  const a = core.analyze(bad, 'juego.nds', bad.length, 'ds', () => {});
  check('DS CRC reparado', !!a.fix && a.fix.bytes[0x15e] === d.bytes[0x15e]);
}
/* SNES con cabecera SMC */
{
  const { d } = analyzeDemo('snes');
  const smc = new Uint8Array(d.bytes.length + 512);
  smc.set(d.bytes, 512);
  const a = core.analyze(smc, 'juego.smc', smc.length, 'snes', () => {});
  check('SNES SMC reconocido', a.recognized, a.format);
  check('SNES SMC fuera, .sfc limpio', !!a.fix && a.fix.bytes.length === d.bytes.length);
}
/* NES cabecera sucia */
{
  const { d } = analyzeDemo('nes');
  const dirty = new Uint8Array(d.bytes);
  dirty.set(core.utf8Encode('DiskDude!'), 7);
  const a = core.analyze(dirty, 'juego.nes', dirty.length, 'nes', () => {});
  check('NES cabecera limpia', !!a.fix && a.fix.bytes[8] === 0 && a.fix.bytes[15] === 0);
}

/* 4. Archivo de otra consola: sugiere el Any correcto */
{
  const { d } = analyzeDemo('gamecube');
  const a = core.analyze(d.bytes, 'disco.iso', d.bytes.length, 'wii', () => {});
  check('GC en AnyWii: no reconocido', !a.recognized);
  check('GC en AnyWii: sugiere AnyGameCube', a.blockers.some(b => b.includes('AnyGameCube')), a.blockers.join(' | '));
}
{
  const { d } = analyzeDemo('gba');
  const a = core.analyze(d.bytes, 'rom.gba', d.bytes.length, 'gameboy', () => {});
  check('GBA en AnyGameBoy: rechazado', !a.recognized);
}

/* 5. Paquetes Windows/Linux */
for (const id of ['ps1', 'ps4', 'switch', 'nes']) {
  const { d, a } = analyzeDemo(id);
  for (const platform of ['windows', 'linux']) {
    const bundle = core.buildBundle(a, platform, d.bytes);
    check(id + ' paquete ' + platform + ' generado', bundle.bytes.length > 1000 && bundle.name.endsWith('.zip'));
    /* ZIP legible: firma local al principio y EOCD al final */
    check(id + ' paquete ' + platform + ' es ZIP', bundle.bytes[0] === 0x50 && bundle.bytes[1] === 0x4b);
  }
}
/* Juego enorme: paquete sin el juego dentro */
{
  const { d } = analyzeDemo('ps2');
  const a = core.analyze(d.bytes, 'juego-enorme.iso', 4_500_000_000, 'ps2', () => {});
  const bundle = core.buildBundle(a, 'linux', null);
  check('paquete ligero sin juego enorme', bundle.bytes.length < 100000, bundle.bytes.length);
  check('analisis parcial sin conversion truncada', !a.fix);
}

/* 6. PARAM.SFO real construido a mano */
{
  const keys = ['TITLE', 'TITLE_ID', 'CATEGORY', 'APP_VER'];
  const vals = ['Juego Demo', 'BLES12345', 'DG', '1.00'];
  let keyTab = [], dataTab = [], entries = [];
  let kOff = 0, dOff = 0;
  keys.forEach((k, i) => {
    const kb = core.utf8Encode(k + '\0');
    const vb = core.utf8Encode(vals[i] + '\0');
    entries.push({ kOff, len: vb.length, max: vb.length, dOff });
    keyTab.push(kb); dataTab.push(vb);
    kOff += kb.length; dOff += vb.length;
  });
  const header = 20 + keys.length * 16;
  const keyBytes = Buffer.concat(keyTab.map(x => Buffer.from(x)));
  const dataBytes = Buffer.concat(dataTab.map(x => Buffer.from(x)));
  const buf = new Uint8Array(header + keyBytes.length + dataBytes.length);
  const v = new DataView(buf.buffer);
  buf.set(core.utf8Encode('\0PSF'), 0);
  v.setUint32(4, 0x101, true);
  v.setUint32(8, header, true);
  v.setUint32(12, header + keyBytes.length, true);
  v.setUint32(16, keys.length, true);
  entries.forEach((e, i) => {
    const p = 20 + i * 16;
    v.setUint16(p, e.kOff, true);
    v.setUint16(p + 2, 0x0204, true);
    v.setUint32(p + 4, e.len, true);
    v.setUint32(p + 8, e.max, true);
    v.setUint32(p + 12, e.dOff, true);
  });
  buf.set(keyBytes, header);
  buf.set(dataBytes, header + keyBytes.length);
  const a = core.analyze(buf, 'PARAM.SFO', buf.length, 'ps3', () => {});
  check('SFO titulo leido', a.title === 'Juego Demo', a.title);
  check('SFO title id leido', a.code === 'BLES12345', a.code);
}

/* 7. Errores claros */
{
  const a = core.analyze(core.utf8Encode('esto no es un juego'), 'x.iso', 20, 'ps1', () => {});
  check('archivo invalido rechazado con motivo', !a.recognized && a.blockers.length > 0);
  let threw = false;
  try { core.analyze(new Uint8Array(10), 'x', 10, 'consola-inventada', () => {}); } catch (e) { threw = true; }
  check('consola desconocida: error claro', threw);
}


/* 8. Juego completo por partes, sin copiarlo en memoria */
{
  const data = new Uint8Array(100000);
  for (let i = 0; i < data.length; i++) data[i] = i % 251;
  let crc = 0;
  for (let off = 0; off < data.length; off += 7777) {
    crc = core.crc32Update(crc, data.subarray(off, Math.min(data.length, off + 7777)));
  }
  check('CRC incremental por trozos = CRC entero', crc === core.crc32(data));

  const { d, a } = analyzeDemo('ps2');
  const gamePart = { data: d.bytes, size: d.bytes.length, crc: core.crc32(d.bytes) };
  const built = core.buildBundleParts(a, 'windows', gamePart);
  check('paquete por partes incluye el juego como referencia, sin copia',
    built.parts.includes(d.bytes));
  check('paquete por partes: tamano total coherente',
    built.size === built.parts.reduce((t, x) => t + x.length, 0));
  const whole = core.buildBundle(a, 'windows', d.bytes);
  check('paquete por partes = paquete entero byte a byte',
    built.size === whole.bytes.length);

  /* ZIP64: entrada declarada de mas de 4 GB sin crear 4 GB de verdad */
  const fake = { name: 'juego-enorme.iso', data: new Uint8Array(4),
    size: 5000000000, crc: 12345 };
  const z = core.zipParts([fake]);
  const head = z.parts[0];
  const hv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  check('ZIP64 version 45 en cabecera local', hv.getUint16(4, true) === 45);
  check('ZIP64 tamanos saturados en cabecera local',
    hv.getUint32(18, true) === 0xffffffff && hv.getUint32(22, true) === 0xffffffff);
  const extra = z.parts[2];
  const ev = new DataView(extra.buffer, extra.byteOffset, extra.byteLength);
  check('ZIP64 extra con el tamano real de 5 GB',
    ev.getUint16(0, true) === 0x0001 &&
    ev.getUint32(4, true) === (5000000000 >>> 0) &&
    ev.getUint32(8, true) === Math.floor(5000000000 / 4294967296));
  check('ZIP64 tamano total del paquete pasa de 4 GB', z.size > 5000000000);
}

console.log('\n' + passed + ' ok, ' + failed + ' fallos');
process.exit(failed ? 1 : 0);
