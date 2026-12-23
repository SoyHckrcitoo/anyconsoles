/* AnyConsolas UI */
(function () {
  'use strict';
  var core = window.AnyConsolasCore;
  var $ = function (id) { return document.getElementById(id); };
  var currentProfile = null;
  var current = null;
  var currentFile = null; /* {name,size,bytes|null} */
  var HEAD = 32 * 1024 * 1024;
  var BUNDLE_MAX = 600 * 1024 * 1024;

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
  function reset() {
    current = null; currentFile = null;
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
    handleBytes(demo.bytes, demo.name, demo.bytes.length, demo.bytes);
  });

  function handleFile(file) {
    if (!currentProfile) return;
    var headSize = Math.min(file.size, HEAD);
    var readFull = file.size <= BUNDLE_MAX;
    var toRead = readFull ? file : file.slice(0, headSize);
    toRead.arrayBuffer().then(function (buf) {
      var bytes = new Uint8Array(buf);
      handleBytes(bytes, file.name, file.size, readFull ? bytes : null);
    }).catch(function (err) {
      reset();
      $('work').hidden = false;
      showError('No se pudo leer el archivo: ' + err.message);
    });
  }

  function handleBytes(bytes, name, size, fullBytes) {
    reset();
    currentFile = { name: name, size: size, bytes: fullBytes };
    $('work').hidden = false;
    $('workTitle').textContent = 'Analizando ' + name + '…';
    if (bytes.length < size) {
      log('Juego enorme (' + core.humanBytes(size) + '): analizo la cabecera sin cargar el archivo entero.');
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

  function download(name, bytes) {
    var url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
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
        download(out.name, out.bytes);
        log('Descargado: ' + out.name + ' (' + core.humanBytes(out.bytes.length) + ').');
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
    addButton('Paquete Windows (' + a.profile.emulator.name + ')', !a.fix, function () {
      return core.buildBundle(a, 'windows', currentFile ? currentFile.bytes : null);
    });
    addButton('Paquete Linux (' + a.profile.emulator.name + ')', false, function () {
      return core.buildBundle(a, 'linux', currentFile ? currentFile.bytes : null);
    });
    addButton('Informe de compatibilidad (JSON)', false, function () {
      return {
        name: a.slug + '-informe.json',
        bytes: core.utf8Encode(JSON.stringify(core.reportObject(a), null, 2))
      };
    });
  }

  selectProfile(new URLSearchParams(location.search).get('c'), false);
})();
