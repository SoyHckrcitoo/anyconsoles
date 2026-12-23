# AnyConsolas

**Como AnyPS5 y AnyDroid, para cada consola.** AnyPS1, AnyPS2, AnyPS3,
AnyPS4 y los Any de todas las consolas de Nintendo: analiza tu copia en
el navegador (el archivo nunca sale de tu dispositivo), convierte lo que
se puede convertir de verdad y te deja el paquete listo para jugar en
Windows y Linux.

Hecho por [SoyHckrcitoo](https://youtube.com/@soyhckrcitoo) ·
[Discord](https://discord.gg/N5BPNCdPkS) · MoontopiaSMP `MoontopiaSMP.aternos.me:43691`
· Hermano de [AnyDroid](https://soyhckrcitoo.github.io/anydroid/)

## Las 16 consolas

**PlayStation:** AnyPS1 · AnyPS2 · AnyPS3 · AnyPS4
(la PS5 ya tiene su [AnyPS5 oficial](https://github.com/boykopovar/AnyPS5), de otro equipo)

**Nintendo:** AnyNES · AnySNES · AnyN64 · AnyGameCube · AnyWii ·
AnyWiiU · AnySwitch · AnyGameBoy · AnyGBA · AnyDS · Any3DS · AnyVirtualBoy

Cada una con su enlace propio: `?c=ps1`, `?c=ps2`, …, `?c=switch`, etc.

## Qué hace de verdad

- **Analiza la cabecera real** de cada formato: código de disco PS1/PS2
  desde SYSTEM.CNF, Title ID de PKG/PARAM.SFO de PS3/PS4, mapper de NES,
  LoROM/HiROM de SNES, código y región de N64/GameCube/Wii, contenido de
  un NSP, MBC de Game Boy, Title ID de 3DS… Y si el archivo es de otra
  consola, te dice de cuál y te manda a su Any.
- **Conversiones reales descargables:** ROM de N64 V64/N64 → .z64 byte a
  byte, cabecera de copiadora SMC fuera, checksums de Game Boy, GBA,
  SNES y DS reparados, cabecera iNES limpia.
- **Paquete Windows y Linux** con lanzador para el mejor emulador abierto
  de cada consola (DuckStation, PCSX2, RPCS3, shadPS4, Mesen, Snes9x,
  simple64, Dolphin, Cemu, Eden, mGBA, melonDS, Azahar, Mednafen) e
  informe de compatibilidad honesto.
- **Juego completo siempre, aunque pese GB:** si pasa de 128 MB avisa de
  que puede crashear el navegador y, si aceptas, lo procesa por partes
  (lectura trozo a trozo con progreso, CRC incremental y ZIP/ZIP64 montado
  por partes sin copiar el juego entero en memoria). Solo si cancelas el
  aviso va el paquete ligero sin el juego.

## La verdad técnica

AnyPS5 reenlaza juegos de PS5 porque la consola es x86-64 como un PC.
La PS4 también, y por eso AnyPS4 es la candidata a ese camino. Pero una
PS2 es un Emotion Engine MIPS, una GameCube es PowerPC y una NES lleva
hardware en cada cartucho: ningún botón web convierte eso en un .exe
nativo de forma general. Aquí cada Any hace lo máximo real hoy y te dice
el bloqueo exacto de cada juego, sin disfrazar un emulador de conversión.

## Desarrollo

```bash
node tests/test.js   # 76 tests: 16 consolas, conversiones, paquetes, SFO, ISO9660
python3 -m http.server 8000
```

- `core.js` — perfiles, parsers de cada formato, conversiones y paquetes.
- `app.js` — interfaz con ruta por consola (`?c=`).
- `index.html` / `style.css` — la web. Sin dependencias.

## Legal

Proyecto independiente, sin afiliación con Sony, Nintendo ni AnyPS5.
PlayStation es marca de Sony Interactive Entertainment; Nintendo es
marca de Nintendo Co., Ltd. No incluye juegos, BIOS, firmware ni claves:
usa solo tus copias.

Licencia MIT.
