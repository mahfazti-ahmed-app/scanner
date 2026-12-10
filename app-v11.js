/* سكانر — الواجهة والتخزين */
(function () {
  'use strict';
  var S = window.Scanner;
  var $ = function (id) { return document.getElementById(id); };

  /* ================= storage ================= */
  var DB = null;
  function openDB() {
    return new Promise(function (res, rej) {
      var r = indexedDB.open('scanner-db', 1);
      r.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains('docs')) db.createObjectStore('docs', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('pages')) {
          var p = db.createObjectStore('pages', { keyPath: 'id' });
          p.createIndex('docId', 'docId');
        }
      };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function tx(store, mode) { return DB.transaction(store, mode).objectStore(store); }
  function req(r) { return new Promise(function (res, rej) { r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; }); }
  function put(store, val) { return req(tx(store, 'readwrite').put(val)); }
  function del(store, key) { return req(tx(store, 'readwrite').delete(key)); }
  function getAll(store) { return req(tx(store, 'readonly').getAll()); }
  function getPages(docId) {
    return req(tx('pages', 'readonly').index('docId').getAll(docId)).then(function (arr) {
      return arr.sort(function (a, b) { return a.idx - b.idx; });
    });
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  /* ================= ui helpers ================= */
  var toastT;
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, 2400);
  }
  function busy(on, text) {
    var b = $('busy');
    if (text) $('busy-text').textContent = text;
    b.hidden = !on;
  }
  function show(view) {
    var vs = document.querySelectorAll('.view');
    for (var i = 0; i < vs.length; i++) vs[i].classList.remove('active');
    $(view).classList.add('active');
    if (view !== 'view-camera') stopCam();
  }
  function sheet(items) {
    var card = $('sheet-card');
    card.innerHTML = '';
    items.forEach(function (it) {
      var b = document.createElement('button');
      b.className = 'sheet-item' + (it.danger ? ' danger' : '');
      b.innerHTML = (it.icon || '') + '<span>' + it.label + '</span>';
      b.onclick = function () { closeSheet(); it.onClick(); };
      card.appendChild(b);
    });
    $('sheet').hidden = false;
  }
  function closeSheet() { $('sheet').hidden = true; }
  $('sheet').addEventListener('click', function (e) { if (e.target.id === 'sheet') closeSheet(); });

  function fmtDate(ts) {
    var d = new Date(ts);
    try {
      return d.toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'long' });
    } catch (e) { return d.toLocaleDateString(); }
  }

  /* ================= home ================= */
  var docsCache = [];
  function loadDocs() {
    return getAll('docs').then(function (docs) {
      docs.sort(function (a, b) { return b.updatedAt - a.updatedAt; });
      docsCache = docs;
      renderDocs();
    });
  }
  function docMeta(d) {
    if (d.kind === 'pdf') {
      var kb = d.size ? Math.max(1, Math.round(d.size / 1024)) : 0;
      return 'ملف PDF' + (kb ? ' · ' + kb + ' كيلوبايت' : '') + ' · ' + fmtDate(d.updatedAt);
    }
    return d.count + ' صفحة · ' + fmtDate(d.updatedAt);
  }
  function renderDocs() {
    var q = ($('q').value || '').trim();
    var list = q ? docsCache.filter(function (d) { return d.name.indexOf(q) > -1; }) : docsCache;
    $('searchrow').hidden = docsCache.length < 4;
    var box = $('docs');
    box.innerHTML = '';
    $('empty').hidden = docsCache.length > 0;
    list.forEach(function (d) {
      var b = document.createElement('button');
      b.className = 'doc-card';
      var thumb = d.kind === 'pdf'
        ? '<span class="pdfmark">PDF</span>'
        : d.thumb
          ? '<img src="' + d.thumb + '" alt="">'
          : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>';
      b.innerHTML =
        '<div class="thumb">' + thumb + '</div>' +
        '<div class="doc-info"><h3></h3><p>' + docMeta(d) + '</p></div>' +
        '<span class="doc-chev"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg></span>';
      b.querySelector('h3').textContent = d.name;
      b.onclick = function () { openDoc(d.id); };
      box.appendChild(b);
    });
  }
  $('q').addEventListener('input', renderDocs);

  /* ================= camera ================= */
  var stream = null, camFacing = 'environment';
  function startCam() {
    stopCam();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast('المتصفح مش بيدعم الكاميرا، استخدم زر المعرض');
      return;
    }
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: camFacing }, width: { ideal: 2560 }, height: { ideal: 1440 } },
      audio: false
    }).then(function (s) {
      stream = s;
      var v = $('video');
      v.srcObject = s;
      v.play().catch(function () {});
      var track = s.getVideoTracks()[0];
      var cap = track.getCapabilities ? track.getCapabilities() : {};
      $('cam-torch').hidden = !cap.torch;
      $('cam-hint').textContent = 'وجّه الكاميرا على الورقة وخليها جوه الإطار';
    }).catch(function (err) {
      $('cam-hint').textContent = 'مش قادر أفتح الكاميرا (' + (err && err.name) + '). اسمح بالكاميرا للموقع، أو اختار صورة من المعرض.';
    });
  }
  function stopCam() {
    if (stream) {
      stream.getTracks().forEach(function (t) { t.stop(); });
      stream = null;
      $('video').srcObject = null;
    }
  }
  $('cam-torch').onclick = function () {
    if (!stream) return;
    var t = stream.getVideoTracks()[0];
    var on = !t.__torch;
    t.applyConstraints({ advanced: [{ torch: on }] }).then(function () { t.__torch = on; }).catch(function () {});
  };

  /* ================= session ================= */
  var session = { docId: null, count: 0 };

  function startSession(docId) {
    session = { docId: docId || null, count: 0 };
    if (docId) {
      getPages(docId).then(function (p) { session.count = p.length; updateCamCount(); });
    }
    show('view-camera');
    updateCamCount();
    startCam();
  }
  function updateCamCount() {
    var n = session.count + (session.docId ? 0 : 0);
    $('cam-count').textContent = 'صفحة ' + (n + 1);
  }

  $('btn-new').onclick = function () { startSession(null); };
  $('doc-add').onclick = function () { startSession(currentDoc && currentDoc.id); };
  $('cam-close').onclick = function () {
    if (session.count > 0) { openDoc(session.docId); } else { show('view-home'); loadDocs(); }
  };
  $('cam-done').onclick = function () {
    if (!session.docId) { show('view-home'); loadDocs(); return; }
    openDoc(session.docId);
  };
  var importQueue = [];
  function queueCanvases(list) {
    if (!list || !list.length) return;
    importQueue = importQueue.concat(list);
    if (!$('view-crop').classList.contains('active')) nextFromQueue();
  }
  function nextFromQueue() {
    if (!importQueue.length) return;
    openCrop(importQueue.shift(), true);
  }
  var pdfLib = null;
  function loadPdf() {
    if (!pdfLib) {
      pdfLib = import('./1-pdf.min.mjs').then(function (m) {
        m.GlobalWorkerOptions.workerSrc = './2-pdf.worker.min.mjs';
        return m;
      });
    }
    return pdfLib;
  }
  function pdfToCanvases(blob, scale) {
    return blob.arrayBuffer().then(function (buf) {
      return loadPdf().then(function (pdfjs) {
        return pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
      }).then(function (doc) {
        var n = Math.min(doc.numPages, 40), chain = Promise.resolve(), out = [];
        for (var i = 1; i <= n; i++) {
          (function (idx) {
            chain = chain.then(function () {
              return doc.getPage(idx).then(function (page) {
                var vp = page.getViewport({ scale: scale || 2 });
                var c = document.createElement('canvas');
                c.width = Math.round(vp.width); c.height = Math.round(vp.height);
                return page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise.then(function () {
                  out.push(c);
                });
              });
            });
          })(i);
        }
        return chain.then(function () { return out; });
      });
    });
  }
  function filesToCanvases(files) {
    var chain = Promise.resolve(), out = [];
    files.forEach(function (f) {
      chain = chain.then(function () {
        if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '')) {
          return pdfToCanvases(f).then(function (cs) { out = out.concat(cs); });
        }
        return blobToCanvas(f).then(function (c) { if (c) out.push(c); });
      });
    });
    return chain.then(function () { return out; });
  }
  function handleFiles(files) {
    if (!files || !files.length) return;
    session = { docId: null, count: 0 };
    busy(true, 'جاري فتح الملف…');
    filesToCanvases(files).then(function (list) {
      busy(false);
      if (!list.length) { toast('مفيش صفحات في الملف'); return; }
      queueCanvases(list);
    }).catch(function () {
      busy(false);
      toast('مش قادر أفتح الملف');
    });
  }
  $('cam-gallery').onclick = function () { $('file-input').click(); };
  $('file-input').onchange = function (e) {
    var files = Array.prototype.slice.call(e.target.files || []);
    e.target.value = '';
    handleFiles(files);
  };
  $('btn-import').onclick = function () { $('file-import').click(); };
  $('file-import').onchange = function (e) {
    var files = Array.prototype.slice.call(e.target.files || []);
    e.target.value = '';
    handleFiles(files);
  };

  $('cam-shutter').onclick = function () {
    var v = $('video');
    if (!stream || !v.videoWidth) { toast('الكاميرا لسه مش جاهزة'); return; }
    var c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    stopCam();
    openCrop(c);
  };

  /* ================= crop ================= */
  var crop = { src: null, norm: null, disp: null, dragging: -1 };
  function openCrop(canvas, fromImport) {
    crop.src = canvas;
    crop.fromImport = !!fromImport;
    var q = S.autoQuad(canvas);
    crop.norm = q
      ? q.map(function (p) { return [p[0] / canvas.width, p[1] / canvas.height]; })
      : [[0.03, 0.03], [0.97, 0.03], [0.97, 0.97], [0.03, 0.97]];
    show('view-crop');
    drawCrop();
  }
  function drawCrop() {
    var stage = $('crop-stage');
    var availW = stage.clientWidth - 16, availH = stage.clientHeight - 16;
    var sc = Math.min(availW / crop.src.width, availH / crop.src.height);
    var w = Math.round(crop.src.width * sc), h = Math.round(crop.src.height * sc);
    var dc = $('crop-canvas');
    dc.width = w; dc.height = h;
    dc.getContext('2d').drawImage(crop.src, 0, 0, w, h);
    var quad = $('quad');
    var sr = stage.getBoundingClientRect(), cr = dc.getBoundingClientRect();
    quad.style.width = w + 'px'; quad.style.height = h + 'px';
    quad.style.left = (cr.left - sr.left) + 'px';
    quad.style.top = (cr.top - sr.top) + 'px';
    quad.style.inset = 'auto';
    var pts = crop.norm.map(function (p) { return [p[0] * w, p[1] * h]; });
    $('quad-poly').setAttribute('points', pts.map(function (p) { return p[0] + ',' + p[1]; }).join(' '));
    var hs = quad.querySelectorAll('.h');
    for (var i = 0; i < 4; i++) {
      hs[i].style.left = pts[i][0] + 'px';
      hs[i].style.top = pts[i][1] + 'px';
    }
  }
  function quadFromNorm() {
    return crop.norm.map(function (p) { return [p[0] * crop.src.width, p[1] * crop.src.height]; });
  }
  (function bindHandles() {
    var quad = $('quad');
    var hs = quad.querySelectorAll('.h');
    for (var i = 0; i < hs.length; i++) {
      (function (idx) {
        hs[idx].addEventListener('pointerdown', function (e) {
          crop.dragging = idx;
          hs[idx].setPointerCapture(e.pointerId);
          e.preventDefault();
        });
      })(i);
    }
    quad.addEventListener('pointermove', function (e) {
      if (crop.dragging < 0) return;
      var r = quad.getBoundingClientRect();
      var x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      crop.norm[crop.dragging] = [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))];
      drawCrop();
    });
    quad.addEventListener('pointerup', function () { crop.dragging = -1; });
    quad.addEventListener('pointercancel', function () { crop.dragging = -1; });
  })();
  $('crop-auto').onclick = function () {
    var q = S.autoQuad(crop.src);
    if (!q) { toast('مش لاقي حدود الورقة، ظبّطها بإيدك'); return; }
    crop.norm = q.map(function (p) { return [p[0] / crop.src.width, p[1] / crop.src.height]; });
    drawCrop();
  };
  $('crop-rotate').onclick = function () {
    crop.src = S.rotate(crop.src, 90);
    drawCrop();
  };
  $('crop-cancel').onclick = function () {
    if (importQueue.length) { nextFromQueue(); return; }
    if (crop.fromImport) {
      if (session.docId) { openDoc(session.docId); } else { show('view-home'); loadDocs(); }
      return;
    }
    show('view-camera'); startCam();
  };
  $('crop-next').onclick = function () {
    busy(true, 'بنعدّل الميل ونشيل الهوامش…');
    setTimeout(function () {
      try {
        var out = S.warp(crop.src, quadFromNorm(), 2000);
        out = S.autoFix(out);
        busy(false);
        openFilter(out);
      } catch (err) {
        busy(false);
        toast('حصلت مشكلة في القص، جرّب تاني');
      }
    }, 60);
  };

  /* ================= filter ================= */
  var filt = { base: null, mode: 'bw', preview: null };
  var MODES = [
    { id: 'bw', label: 'أبيض وأسود' },
    { id: 'enhance', label: 'محسّن' },
    { id: 'gray', label: 'رمادي' },
    { id: 'original', label: 'أصلي' }
  ];
  function openFilter(canvas) {
    filt.base = canvas;
    filt.mode = 'bw';
    // نسخة معاينة سريعة
    var maxP = 820;
    var sc = Math.min(1, maxP / Math.max(canvas.width, canvas.height));
    var pv = document.createElement('canvas');
    pv.width = Math.round(canvas.width * sc); pv.height = Math.round(canvas.height * sc);
    pv.getContext('2d').drawImage(canvas, 0, 0, pv.width, pv.height);
    filt.preview = pv;
    show('view-filter');
    renderFilterBar();
    paintFilter();
  }
  function renderFilterBar() {
    var box = $('filters');
    box.innerHTML = '';
    MODES.forEach(function (m) {
      var b = document.createElement('button');
      if (m.id === filt.mode) b.className = 'on';
      var thumb = S.applyFilter(filt.preview, m.id);
      var tc = document.createElement('canvas');
      tc.width = 52; tc.height = 66;
      var ctx = tc.getContext('2d');
      var sc = Math.max(52 / thumb.width, 66 / thumb.height);
      ctx.drawImage(thumb, (52 - thumb.width * sc) / 2, (66 - thumb.height * sc) / 2, thumb.width * sc, thumb.height * sc);
      b.appendChild(tc);
      var sp = document.createElement('span');
      sp.textContent = m.label;
      b.appendChild(sp);
      b.onclick = function () { filt.mode = m.id; renderFilterBar(); paintFilter(); };
      box.appendChild(b);
    });
  }
  function paintFilter() {
    var out = S.applyFilter(filt.preview, filt.mode);
    var c = $('filter-canvas');
    c.width = out.width; c.height = out.height;
    c.getContext('2d').drawImage(out, 0, 0);
  }
  $('filt-back').onclick = function () { openCrop(crop.src); };
  $('filt-add').onclick = function () { savePage(true); };
  $('filt-save').onclick = function () { savePage(false); };

  function savePage(andAnother) {
    busy(true, 'جاري الحفظ…');
    setTimeout(function () {
      var full = S.applyFilter(filt.base, filt.mode);
      var thumb = S.thumbDataURL(full, 220);
      S.toJpeg(full, 0.85).then(function (bytes) {
        var blob = new Blob([bytes], { type: 'image/jpeg' });
        var page = { id: uid(), docId: null, idx: 0, w: full.width, h: full.height, data: blob, thumb: thumb, createdAt: Date.now() };
        return ensureDoc().then(function (docId) {
          page.docId = docId;
          return getPages(docId).then(function (pages) {
            page.idx = pages.length;
            return put('pages', page).then(function () {
              session.docId = docId;
              session.count = pages.length + 1;
              return touchDoc(docId, pages.length + 1, pages.length === 0 ? thumb : null);
            });
          });
        });
      }).then(function () {
        busy(false);
        if (importQueue.length) { nextFromQueue(); return; }
        if (andAnother) { updateCamCount(); show('view-camera'); startCam(); }
        else { openDoc(session.docId); }
      }).catch(function () { busy(false); toast('فشل الحفظ، جرّب تاني'); });
    }, 50);
  }

  function ensureDoc() {
    if (session.docId) return Promise.resolve(session.docId);
    var d = { id: uid(), name: 'مستند ' + fmtShort(new Date()), createdAt: Date.now(), updatedAt: Date.now(), count: 0, thumb: null };
    return put('docs', d).then(function () { session.docId = d.id; return d.id; });
  }
  function fmtShort(d) {
    try { return d.toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'long' }); }
    catch (e) { return d.toISOString().slice(0, 10); }
  }
  function touchDoc(docId, count, thumb) {
    return req(tx('docs', 'readonly').get(docId)).then(function (d) {
      if (!d) return;
      d.updatedAt = Date.now();
      if (count != null) d.count = count;
      if (thumb) d.thumb = thumb;
      return put('docs', d);
    });
  }

  /* ================= document ================= */
  var currentDoc = null;
  function openDoc(docId) {
    req(tx('docs', 'readonly').get(docId)).then(function (d) {
      if (!d) { show('view-home'); loadDocs(); return; }
      currentDoc = d;
      $('doc-title').textContent = d.name;
      $('doc-meta').textContent = docMeta(d);
      show('view-doc');
      if (d.kind === 'pdf') { renderPdfDoc(d); return; }
      $('doc-add').hidden = false;
      $('doc-edit').hidden = true;
      $('doc-pdf').textContent = 'حفظ PDF';
      return getPages(docId).then(function (pages) {
        var box = $('pages');
        box.innerHTML = '';
        if (!pages.length) {
          box.innerHTML = '<p style="grid-column:1/-1;text-align:center;color:var(--ink-3);padding:40px 10px">مفيش صفحات. اضغط «إضافة صفحة».</p>';
        }
        pages.forEach(function (p, i) {
          var el = document.createElement('button');
          el.className = 'pg';
          el.innerHTML = '<img src="' + p.thumb + '" alt=""><span class="n">' + (i + 1) + '</span>';
          el.onclick = function () { openPage(p, i); };
          box.appendChild(el);
        });
      });
    });
  }
  function renderPdfDoc(d) {
    var box = $('pages');
    box.innerHTML = '<p style="grid-column:1/-1;text-align:center;color:var(--ink-3);padding:40px 10px">جاري تجهيز معاينة الصفحات…</p>';
    $('doc-add').hidden = true;
    $('doc-edit').hidden = false;
    $('doc-pdf').textContent = 'مشاركة الملف';
    function fallback() {
      box.innerHTML = '';
      var el = document.createElement('button');
      el.className = 'pg pdf';
      el.innerHTML = '<span class="pdfmark big">PDF</span>';
      el.onclick = function () { openPdf(d); };
      box.appendChild(el);
    }
    pdfToCanvases(d.data, 0.6).then(function (list) {
      if (!list.length) { fallback(); return; }
      box.innerHTML = '';
      $('doc-meta').textContent = docMeta(d) + ' · ' + list.length + ' صفحة';
      list.forEach(function (c, i) {
        var el = document.createElement('button');
        el.className = 'pg';
        el.innerHTML = '<img src="' + S.thumbDataURL(c, 220) + '" alt=""><span class="n">' + (i + 1) + '</span>';
        el.onclick = function () { openPdf(d); };
        box.appendChild(el);
      });
    }).catch(fallback);
  }
  $('doc-edit').onclick = function () {
    var d = currentDoc;
    if (!d || d.kind !== 'pdf' || !d.data) return;
    busy(true, 'جاري فتح الصفحات…');
    pdfToCanvases(d.data).then(function (list) {
      busy(false);
      if (!list.length) { toast('مفيش صفحات في الملف'); return; }
      session = { docId: null, count: 0 };
      queueCanvases(list);
      toast('عدّل الصفحات واحفظها في مستند جديد');
    }).catch(function () { busy(false); toast('مش قادر أفتح الملف'); });
  };
  function openPdf(d) {
    if (!d.data) { toast('الملف مش موجود'); return; }
    var url = URL.createObjectURL(d.data);
    var w = window.open(url, '_blank');
    if (!w) download(d.data, d.name + '.pdf');
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }
  function sharePdfDoc(d) {
    var name = d.name.replace(/\.pdf$/i, '') + '.pdf';
    var file = null;
    try { file = new File([d.data], name, { type: 'application/pdf' }); } catch (e) {}
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: name }).catch(function () { download(d.data, name); });
      return;
    }
    download(d.data, name);
  }
  $('doc-back').onclick = function () { show('view-home'); loadDocs(); };
  $('doc-more').onclick = function () {
    if (!currentDoc) return;
    var input = document.createElement('input');
    input.value = currentDoc.name;
    sheet([
      { label: 'تغيير الاسم', icon: ic('edit'), onClick: function () { renameDoc(); } },
      { label: 'مشاركة الـPDF', icon: ic('share'), onClick: function () { exportPDF(true); } },
      { label: 'حذف المستند', icon: ic('trash'), danger: true, onClick: function () { deleteDoc(); } }
    ]);
  };
  function renameDoc() {
    var name = prompt('اسم المستند', currentDoc.name);
    if (name == null) return;
    name = name.trim();
    if (!name) return;
    currentDoc.name = name; currentDoc.updatedAt = Date.now();
    put('docs', currentDoc).then(function () {
      $('doc-title').textContent = name;
      toast('تم تغيير الاسم');
    });
  }
  function deleteDoc() {
    if (!currentDoc) return;
    var id = currentDoc.id;
    getPages(id).then(function (pages) {
      return Promise.all(pages.map(function (p) { return del('pages', p.id); }));
    }).then(function () { return del('docs', id); }).then(function () {
      currentDoc = null;
      show('view-home');
      loadDocs();
      toast('تم حذف المستند');
    });
  }
  function ic(kind) {
    var p = {
      edit: '<path d="M4 20h4l10-10-4-4L4 16v4z"/>',
      share: '<path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M5 20h14"/>',
      trash: '<path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/>'
    }[kind];
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + p + '</svg>';
  }

  /* ================= page viewer ================= */
  var viewPageRef = null;
  function openPage(p, i) {
    viewPageRef = p;
    $('page-title').textContent = 'صفحة ' + (i + 1);
    var box = $('page-view');
    box.innerHTML = '';
    var url = URL.createObjectURL(p.data);
    var img = new Image();
    img.src = url;
    img.onload = function () { URL.revokeObjectURL(url); };
    box.appendChild(img);
    show('view-page');
  }
  $('page-back').onclick = function () { openDoc(currentDoc.id); };
  $('page-del').onclick = function () {
    if (!viewPageRef) return;
    var p = viewPageRef;
    del('pages', p.id).then(function () { return getPages(p.docId); }).then(function (pages) {
      return Promise.all(pages.map(function (pg, i) { pg.idx = i; return put('pages', pg); })).then(function () {
        return touchDoc(p.docId, pages.length, pages.length ? pages[0].thumb : null);
      });
    }).then(function () {
      viewPageRef = null;
      openDoc(currentDoc.id);
      toast('تم حذف الصفحة');
    });
  };

  /* ================= PDF ================= */
  $('doc-pdf').onclick = function () {
    if (currentDoc && currentDoc.kind === 'pdf') { sharePdfDoc(currentDoc); return; }
    exportPDF(false);
  };
  function exportPDF(share) {
    if (!currentDoc) return;
    busy(true, 'جاري تجهيز الـPDF…');
    getPages(currentDoc.id).then(function (pages) {
      if (!pages.length) throw new Error('empty');
      return Promise.all(pages.map(function (p) {
        return p.data.arrayBuffer().then(function (buf) {
          return { data: new Uint8Array(buf), w: p.w, h: p.h };
        });
      }));
    }).then(function (list) {
      var blob = S.buildPDF(list);
      busy(false);
      deliverPDF(blob, share);
    }).catch(function (e) {
      busy(false);
      toast(e && e.message === 'empty' ? 'مفيش صفحات في المستند' : 'فشل تجهيز الـPDF');
    });
  }
  function deliverPDF(blob, share) {
    var name = (currentDoc ? currentDoc.name : 'مستند').replace(/[\\/:*?"<>|]/g, ' ').trim() + '.pdf';
    var file;
    try { file = new File([blob], name, { type: 'application/pdf' }); } catch (e) { file = null; }
    if (share && file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: name }).catch(function () { download(blob, name); });
      return;
    }
    download(blob, name);
  }
  function download(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
    toast('تم حفظ ' + name);
  }

  /* ================= shared files (Web Share Target) ================= */
  function blobToCanvas(blob) {
    return new Promise(function (res) {
      var img = new Image();
      img.onload = function () {
        var c = document.createElement('canvas');
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        c.getContext('2d').drawImage(img, 0, 0);
        URL.revokeObjectURL(img.src);
        res(c);
      };
      img.onerror = function () { URL.revokeObjectURL(img.src); res(null); };
      img.src = URL.createObjectURL(blob);
    });
  }
  function savePdfDoc(blob, name) {
    var d = {
      id: uid(),
      name: (name || '').replace(/\.pdf$/i, '').trim() || ('ملف ' + fmtShort(new Date())),
      createdAt: Date.now(), updatedAt: Date.now(), count: 1, thumb: null,
      kind: 'pdf', data: blob, size: blob.size
    };
    return put('docs', d).then(function () { return d; });
  }
  function importShared(id) {
    if (!window.caches) return;
    session = { docId: null, count: 0 };
    caches.open('inbox-v1').then(function (cache) {
      return cache.keys().then(function (keys) {
        var mine = keys.filter(function (r) { return r.url.indexOf('/__shared/' + id + '/') > -1; })
          .sort(function (a, b) { return a.url.localeCompare(b.url); });
        if (!mine.length) { toast('مفيش ملفات وصلت'); return; }
        var chain = Promise.resolve(), pdfs = [];
        mine.forEach(function (req) {
          chain = chain.then(function () {
            return cache.match(req).then(function (res) {
              if (!res) return;
              return res.blob().then(function (blob) {
                var nm = '';
                try { nm = decodeURIComponent(res.headers.get('X-Filename') || ''); } catch (e) {}
                if ((blob.type || '').indexOf('image/') === 0) {
                  return blobToCanvas(blob).then(function (c) { if (c) openCrop(c); });
                }
                if (blob.type === 'application/pdf' || /\.pdf$/i.test(nm)) {
                  return savePdfDoc(blob, nm).then(function (d) { pdfs.push(d); });
                }
                toast('نوع الملف مش مدعوم');
              }).then(function () { return cache.delete(req); });
            });
          });
        });
        return chain.then(function () {
          if (pdfs.length) { openDoc(pdfs[0].id); toast('تم استلام ملف PDF وحفظه'); }
        });
      });
    }).catch(function () { toast('مش قادر أقرأ الملف اللي اتبعت'); });
  }

  /* ================= boot ================= */
  openDB().then(function (db) {
    DB = db;
    return loadDocs();
  }).then(function () {
    if ('serviceWorker' in navigator) {
      var reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (reloaded) return;
        reloaded = true;
        location.reload();
      });
      navigator.serviceWorker.register('sw.js?v=10').then(function (reg) {
        reg.update().catch(function () {});
        setInterval(function () { reg.update().catch(function () {}); }, 60 * 60 * 1000);
      }).catch(function () {});
    }
    var shared = new URLSearchParams(location.search).get('shared');
    if (shared) {
      try { history.replaceState(null, '', location.pathname); } catch (e) {}
      importShared(shared);
    }
  }).catch(function () {
    toast('التخزين مش متاح في المتصفح ده');
  });
  window.addEventListener('resize', function () {
    if ($('view-crop').classList.contains('active') && crop.src) drawCrop();
  });
})();
