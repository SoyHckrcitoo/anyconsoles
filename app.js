/* AnyConsolas UI */
(function () {
  'use strict';
  var core = window.AnyConsolasCore;
  var $ = function (id) { return document.getElementById(id); };
  var currentProfile = null;
  var current = null;
  var currentFile = null; /* {name,size,bytes,blob,crc,includeGame} */
  var HEAD = 32 * 1024 * 1024;
  /* Hasta 128 MB se lee entero (por trozos) para poder convertir el formato.
     Por encima: aviso, analisis de cabecera y el juego COMPLETO en el paquete
     sin copiarlo en memoria: se procesa por trozos y el ZIP se monta por partes. */
  var FULL_READ_MAX = 128 * 1024 * 1024;
  var CHUNK = 8 * 1024 * 1024;
  var BIG_CHUNK = 16 * 1024 * 1024;

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* Tarjetas de consola */
  function card(p) {
    var a = document.createElement('a');
    a.className = 'console-card';
    a.href = '?c=' + p.id;
    a.style.setProperty('--card-accent', p.accent);
    a.innerHTML = '<div class="any">Any<span>' + escapeHtml(p.name.slice(3)) + '</span></div>' +
      '<div class="console">' + escapeHtml(p.console) + '</div>' +
      '<div class="cpu">' + escapeHtml(p.cpu) + '</div>' +
      '<div class="fmts">' + escapeHtml(p.formats) + '</div>';
    return a;
  }
  core.PROFILES.forEach(function (p) {
    $(p.family === 'PlayStation' ? 'cardsPlay' : 'cardsNintendo').appendChild(card(p));
  });

  function selectProfile(id, push) {
    var p = core.profileById(id);
    currentProfile = p;
    reset();
    if (!p) {
      $('conversor').hidden = true;
      $('heroKicker').textContent = 'Como AnyPS5, para cada consola';
      $('heroTitle').innerHTML = 'Todas las PlayStation.<br>Todas las Nintendo.';
      document.documentElement.style.setProperty('--accent', '#4db2ff');
      document.title = 'AnyConsolas — AnyPS1 a AnyPS4 y todos los Any de Nintendo';
      return;
    }
    document.documentElement.style.setProperty('--accent', p.accent);
    document.title = p.name + ' — Convierte juegos de ' + p.console + ' a Windows y Linux';
    $('heroKicker').textContent = p.name + ' · ' + p.console;
    $('heroTitle').textContent = 'Juega a tus juegos de ' + p.console + ' en Windows y Linux.';
    $('heroSub').innerHTML = escapeHtml(p.note);
    $('conversor').hidden = false;
    $('dzTitle').textContent = 'Suelta tu juego de ' + p.console + ' aquí';
    $('dzSub').textContent = 'o haz clic para elegirlo · ' + p.formats + ' · se analiza en tu navegador';
    $('fileInput').accept = p.exts.map(function (e) { return '.' + e; }).join(',');
    $('convNav').innerHTML = core.PROFILES.map(function (q) {
      return '<a href="?c=' + q.id + '"' + (q.id === p.id ? ' class="active"' : '') + '>' + q.name + '</a>';
    }).join('');
    if (push) history.pushState(null, '', '?c=' + p.id);
    $('conversor').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  $('backBtn').addEventListener('click', function () {
    history.pushState(null, '', './');
    selectProfile(null, false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  window.addEventListener('popstate', function () {
    selectProfile(new URLSearchParams(location.search).get('c'), false);
  });

  var dropzone = $('dropzone'), fileInput = $('fileInput');
  function log(msg) {
    var li = document.createElement('li');
    li.textContent = msg;
    $('log').appendChild(li);
  }
  function showError(msg) {
    $('errorBox').hidden = false;
    $('errorBox').textContent = msg;
    $('workTitle').textContent = 'Algo ha fallado';
  }
  function setProgress(done, total, label) {
    var wrap = $('progressWrap');
    if (!wrap) return;
    wrap.hidden = false;
    var pct = total ? Math.min(100, Math.round(done / total * 100)) : 100;
    $('progressBar').style.width = pct + '%';
    $('progressText').textContent = label + ' ' + pct + '% (' +
      core.humanBytes(done) + ' de ' + core.humanBytes(total) + ')';
  }
  function hideProgress() { if ($('progressWrap')) $('progressWrap').hidden = true; }
  function yieldToUi() {
    return new Promise(function (resolve) { setTimeout(resolve, 0); });
  }
  /* Lee el archivo por trozos, cediendo el turno al navegador entre trozo y
     trozo para que la pagina no se congele. onChunk(bytes, offset) por trozo. */
  function readInChunks(file, chunkSize, label, onChunk) {
    var offset = 0;
    function next() {
      if (offset >= file.size) return Promise.resolve();
      var end = Math.min(file.size, offset + chunkSize);
      return file.slice(offset, end).arrayBuffer().then(function (buf) {
        var bytes = new Uint8Array(buf);
        onChunk(bytes, offset);
        offset = end;
        setProgress(offset, file.size, label);
        return yieldToUi().then(next);
      });
    }
    setProgress(0, file.size, label);
    return next();
  }
  function reset() {
    current = null; currentFile = null;
    hideProgress();
    $('work').hidden = true;
    $('result').hidden = true;
    $('log').innerHTML = '';
    $('errorBox').hidden = true;
    $('downloads').innerHTML = '';
    fileInput.value = '';
  }
  $('resetBtn').addEventListener('click', reset);
  dropzone.addEventListener('click', function () { fileInput.click(); });
  dropzone.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
  });
  ['dragenter', 'dragover'].forEach(function (ev) {
    dropzone.addEventListener(ev, function (e) { e.preventDefault(); dropzone.classList.add('drag'); });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    dropzone.addEventListener(ev, function (e) { e.preventDefault(); dropzone.classList.remove('drag'); });
  });
  dropzone.addEventListener('drop', function (e) {
    var f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) handleFile(f);
  });
  fileInput.addEventListener('change', function () {
    if (fileInput.files[0]) handleFile(fileInput.files[0]);
  });
  $('demoBtn').addEventListener('click', function () {
    if (!currentProfile) return;
    var demo = core.demoBytes(currentProfile.id);
    handleBytes(demo.bytes, demo.name, demo.bytes.length);
  });

  function handleFile(file) {
    if (!currentProfile) return;
    reset();
    $('work').hidden = false;
    $('workTitle').textContent = 'Analizando ' + file.name + '…';
    var big = file.size > FULL_READ_MAX;
    var includeGame = true;
    if (big) {
      includeGame = window.confirm(
        '⚠️ Juego grande: ' + file.name + ' pesa ' + core.humanBytes(file.size) + '.\n\n' +
        'El paquete llevara el juego COMPLETO, pero procesar y descargar un archivo asi ' +
        'puede crashear el navegador, sobre todo en moviles o con poca RAM.\n\n' +
        'Para evitarlo se hara por partes: se lee trozo a trozo y el ZIP se monta sin ' +
        'copiar el juego entero en memoria. Aun asi, el riesgo no desaparece del todo.\n\n' +
        'Aceptar: seguir con el juego completo.\n' +
        'Cancelar: solo analizar y paquete ligero sin el juego dentro.');
      if (!includeGame) log('Aviso cancelado: paquete ligero, sin el juego dentro.');
    }
    currentFile = { name: file.name, size: file.size, bytes: null, blob: file,
      crc: null, includeGame: includeGame };
    var headPromise = file.slice(0, Math.min(file.size, HEAD)).arrayBuffer();
    if (!big) {
      /* Lectura completa por trozos + CRC al vuelo, sin pasadas extra. */
      var bytes = new Uint8Array(file.size);
      var crc = 0;
      readInChunks(file, CHUNK, 'Leyendo el juego por partes…', function (chunk, offset) {
        bytes.set(chunk, offset);
        crc = core.crc32Update(crc, chunk);
      }).then(function () {
        hideProgress();
        currentFile.bytes = bytes;
        currentFile.crc = crc;
        analyze(bytes, file.name, file.size);
      }).catch(readError);
      return;
    }
    headPromise.then(function (buf) {
      analyze(new Uint8Array(buf), file.name, file.size);
      if (!includeGame) return;
      /* CRC del juego entero por trozos: es lo unico que el ZIP necesita
         antes de montar el paquete con el archivo original por partes. */
      var crc = 0;
      log('Juego grande: lo proceso por partes para que el paquete lo lleve completo sin crashear.');
      return readInChunks(file, BIG_CHUNK, 'Procesando el juego completo por partes…', function (chunk) {
        crc = core.crc32Update(crc, chunk);
      }).then(function () {
        hideProgress();
        currentFile.crc = crc;
        log('Juego completo listo: el paquete lo llevara entero (' + core.humanBytes(file.size) + ').');
      });
    }).catch(readError);
  }
  function readError(err) {
    hideProgress();
    showError('No se pudo leer el archivo: ' + err.message);
  }

  function analyze(bytes, name, size) {
    if (bytes.length < size) {
      log('Analizo la cabecera sin cargar el archivo entero en memoria.');
    }
    try {
      current = core.analyze(bytes, name, size, currentProfile.id, log);
    } catch (err) {
      showError(err.message || String(err));
      return;
    }
    $('workTitle').textContent = 'Analisis completo';
    render(current);
    $('result').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function handleBytes(bytes, name, size) {
    reset();
    currentFile = { name: name, size: size, bytes: bytes, blob: null,
      crc: core.crc32(bytes), includeGame: true };
    $('work').hidden = false;
    $('workTitle').textContent = 'Analizando ' + name + '…';
    analyze(bytes, name, size);
  }

  function fact(label, value) {
    if (value === null || value === undefined || value === '') return '';
    return '<div><dt>' + escapeHtml(label) + '</dt><dd>' + escapeHtml(String(value)) + '</dd></div>';
  }
  function fillList(wrapId, listId, items) {
    $(wrapId).hidden = !items.length;
    $(listId).innerHTML = items.map(function (t) { return '<li>' + escapeHtml(t) + '</li>'; }).join('');
  }

  function render(a) {
    $('result').hidden = false;
    $('appName').textContent = a.appName;
    $('appIcon').textContent = a.profile.name.slice(3, 5).toUpperCase();
    var meta = [a.profile.console];
    if (a.format) meta.push(a.format);
    if (a.code) meta.push(a.code);
    meta.push(core.humanBytes(a.fileSize));
    $('appMeta').textContent = meta.join(' · ');
    $('scoreNum').textContent = a.score;
    var v = $('verdict');
    v.className = 'verdict ' + a.verdict.level;
    $('verdictTitle').textContent = a.verdict.title;
    $('verdictDetail').textContent = a.verdict.detail;
    $('facts').innerHTML =
      fact('Consola', a.profile.console) +
      fact('CPU', a.profile.cpu) +
      fact('Formato', a.format) +
      fact('Codigo', a.code) +
      a.facts.map(function (f) { return fact(f[0], f[1]); }).join('') +
      fact('Emulador recomendado', a.profile.emulator.name);
    fillList('blockersWrap', 'blockers', a.blockers);
    fillList('notesWrap', 'notes', a.notes);
    buildDownloads(a);
  }

  function download(name, blobOrBytes) {
    var blob = (blobOrBytes instanceof Blob) ? blobOrBytes
      : new Blob([blobOrBytes], { type: 'application/zip' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }
  function addButton(label, primary, make) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn' + (primary ? '' : ' ghost');
    btn.textContent = label;
    btn.addEventListener('click', function () {
      btn.disabled = true;
      var old = btn.textContent;
      btn.textContent = 'Generando…';
      Promise.resolve().then(make).then(function (out) {
        download(out.name, out.blob || out.bytes);
        log('Descargado: ' + out.name + ' (' + core.humanBytes(out.size || out.bytes.length) + ').');
      }).catch(function (err) {
        showError('No se pudo generar la descarga: ' + err.message);
      }).then(function () {
        btn.disabled = false;
        btn.textContent = old;
      });
    });
    $('downloads').appendChild(btn);
  }
  function buildDownloads(a) {
    $('downloads').innerHTML = '';
    if (a.fix) {
      addButton('Conversion real: ' + a.fix.name, true, function () {
        return { name: a.fix.name, bytes: a.fix.bytes };
      });
    }
    function bundle(platform) {
      return function () {
        if (currentFile && currentFile.includeGame && currentFile.crc === null) {
          throw new Error('Espera a que termine de procesarse el juego por partes (mira la barra de progreso) y vuelve a pulsar.');
        }
        var gamePart = (currentFile && currentFile.includeGame)
          ? { data: currentFile.blob || currentFile.bytes, size: currentFile.size, crc: currentFile.crc }
          : null;
        var built = core.buildBundleParts(a, platform, gamePart);
        return { name: built.name, size: built.size,
          blob: new Blob(built.parts, { type: 'application/zip' }) };
      };
    }
    addButton('Paquete Windows con el juego completo (' + a.profile.emulator.name + ')', !a.fix, bundle('windows'));
    addButton('Paquete Linux con el juego completo (' + a.profile.emulator.name + ')', false, bundle('linux'));
    addButton('Informe de compatibilidad (JSON)', false, function () {
      return {
        name: a.slug + '-informe.json',
        bytes: core.utf8Encode(JSON.stringify(core.reportObject(a), null, 2))
      };
    });
  }

  selectProfile(new URLSearchParams(location.search).get('c'), false);
})();
