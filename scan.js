/* سكانر — معالجة الصور: قص منظوري، فلاتر، تصدير PDF */
(function () {
  'use strict';

  /* ---------- homography ---------- */
  // يحل مصفوفة 3x3 تحوّل النقاط from[i] إلى to[i]
  function homography(from, to) {
    var A = [], b = [], i;
    for (i = 0; i < 4; i++) {
      var x = from[i][0], y = from[i][1], u = to[i][0], v = to[i][1];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    // gaussian elimination
    for (var c = 0; c < 8; c++) {
      var piv = c;
      for (var r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
      if (Math.abs(A[piv][c]) < 1e-12) return null;
      var t = A[c]; A[c] = A[piv]; A[piv] = t;
      var tb = b[c]; b[c] = b[piv]; b[piv] = tb;
      for (r = 0; r < 8; r++) {
        if (r === c) continue;
        var f = A[r][c] / A[c][c];
        if (!f) continue;
        for (var k = c; k < 8; k++) A[r][k] -= f * A[c][k];
        b[r] -= f * b[c];
      }
    }
    var h = [];
    for (i = 0; i < 8; i++) h.push(b[i] / A[i][i]);
    h.push(1);
    return h;
  }

  function apply(h, x, y) {
    var d = h[6] * x + h[7] * y + 1;
    return [(h[0] * x + h[1] * y + h[2]) / d, (h[3] * x + h[4] * y + h[5]) / d];
  }

  function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }

  /* ---------- perspective crop ----------
     quad: أربع نقاط [[x,y]...] بإحداثيات الصورة الأصلية، مرتبة: فوق-يمين، فوق-يسار، تحت-يسار، تحت-يمين
     (بترتيب دائري). ترتيب فعلي يُصحَّح داخل الدالة. */
  function orderQuad(q) {
    var cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4;
    var cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
    var sorted = q.slice().sort(function (a, b) {
      return Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx);
    });
    // sorted: زوايا بترتيب دوران؛ نبدأ من أقرب زاوية لأعلى-يسار
    var best = 0, bestv = Infinity;
    for (var i = 0; i < 4; i++) {
      var s = sorted[i][0] + sorted[i][1];
      if (s < bestv) { bestv = s; best = i; }
    }
    return [sorted[best], sorted[(best + 1) % 4], sorted[(best + 2) % 4], sorted[(best + 3) % 4]];
  }

  function warp(srcCanvas, quad, maxEdge) {
    var q = orderQuad(quad);
    var wTop = dist(q[0], q[1]), wBot = dist(q[3], q[2]);
    var hR = dist(q[1], q[2]), hL = dist(q[0], q[3]);
    var W = Math.round(Math.max(wTop, wBot)), H = Math.round(Math.max(hR, hL));
    var cap = maxEdge || 2000;
    var sc = Math.min(1, cap / Math.max(W, H));
    W = Math.max(40, Math.round(W * sc)); H = Math.max(40, Math.round(H * sc));

    var dst = [[0, 0], [W, 0], [W, H], [0, H]];
    var h = homography(dst, q);
    var sctx = srcCanvas.getContext('2d');
    var sw = srcCanvas.width, sh = srcCanvas.height;
    var src = sctx.getImageData(0, 0, sw, sh).data;

    var out = document.createElement('canvas');
    out.width = W; out.height = H;
    var octx = out.getContext('2d');
    var img = octx.createImageData(W, H);
    var d = img.data;

    for (var y = 0; y < H; y++) {
      var row = y * W * 4;
      for (var x = 0; x < W; x++) {
        var p = apply(h, x, y);
        var sx = p[0], sy = p[1];
        if (sx < 0) sx = 0; else if (sx > sw - 1) sx = sw - 1;
        if (sy < 0) sy = 0; else if (sy > sh - 1) sy = sh - 1;
        var x0 = sx | 0, y0 = sy | 0;
        var x1 = x0 < sw - 1 ? x0 + 1 : x0, y1 = y0 < sh - 1 ? y0 + 1 : y0;
        var fx = sx - x0, fy = sy - y0;
        var i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4;
        var i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
        var o = row + x * 4;
        for (var ch = 0; ch < 3; ch++) {
          var top = src[i00 + ch] + (src[i10 + ch] - src[i00 + ch]) * fx;
          var bot = src[i01 + ch] + (src[i11 + ch] - src[i01 + ch]) * fx;
          d[o + ch] = top + (bot - top) * fy;
        }
        d[o + 3] = 255;
      }
    }
    octx.putImageData(img, 0, 0);
    return out;
  }

  /* ---------- auto detect ----------
     تقدير بسيط: عتبة سطوع على نسخة مصغّرة + أكبر مستطيل يحوي الكتلة الساطعة. */
  function autoQuad(canvas) {
    var w = 160, h = Math.max(1, Math.round(canvas.height / canvas.width * 160));
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    ctx.drawImage(canvas, 0, 0, w, h);
    var d = ctx.getImageData(0, 0, w, h).data;
    var gray = new Float32Array(w * h), sum = 0;
    for (var i = 0; i < w * h; i++) {
      var g = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
      gray[i] = g; sum += g;
    }
    var mean = sum / (w * h);
    var thr = mean * 1.06;
    var minX = w, minY = h, maxX = -1, maxY = -1, cnt = 0;
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        if (gray[y * w + x] > thr) {
          cnt++;
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    if (cnt < w * h * 0.12 || maxX - minX < w * 0.3 || maxY - minY < h * 0.3) return null;
    var sx = canvas.width / w, sy = canvas.height / h;
    return [
      [minX * sx, minY * sy], [maxX * sx, minY * sy],
      [maxX * sx, maxY * sy], [minX * sx, maxY * sy]
    ];
  }

  /* ---------- filters ---------- */
  function autoLevels(data, n) {
    var hist = new Uint32Array(256), i;
    for (i = 0; i < n; i++) {
      hist[data[i * 4] | 0]++;
      hist[data[i * 4 + 1] | 0]++;
      hist[data[i * 4 + 2] | 0]++;
    }
    var total = n * 3, lo = 0, hi = 255, acc = 0, lowCut = total * 0.01, hiCut = total * 0.99;
    for (i = 0; i < 256; i++) { acc += hist[i]; if (acc > lowCut) { lo = i; break; } }
    acc = 0;
    for (i = 255; i >= 0; i--) { acc += hist[i]; if (acc > total - hiCut) { hi = i; break; } }
    if (hi - lo < 8) { lo = 0; hi = 255; }
    var scale = 255 / (hi - lo);
    for (i = 0; i < n; i++) {
      for (var ch = 0; ch < 3; ch++) {
        var v = (data[i * 4 + ch] - lo) * scale;
        data[i * 4 + ch] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
  }

  function adaptiveBW(data, w, h) {
    // integral image on luminance
    var lum = new Uint8Array(w * h), integral = new Float64Array((w + 1) * (h + 1));
    var i, x, y;
    for (i = 0; i < w * h; i++) lum[i] = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) | 0;
    for (y = 1; y <= h; y++) {
      var rowSum = 0;
      for (x = 1; x <= w; x++) {
        rowSum += lum[(y - 1) * w + (x - 1)];
        integral[y * (w + 1) + x] = integral[(y - 1) * (w + 1) + x] + rowSum;
      }
    }
    var r = Math.max(8, Math.round(Math.min(w, h) / 22));
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        var x1 = Math.max(0, x - r), y1 = Math.max(0, y - r), x2 = Math.min(w - 1, x + r), y2 = Math.min(h - 1, y + r);
        var area = (x2 - x1 + 1) * (y2 - y1 + 1);
        var s = integral[(y2 + 1) * (w + 1) + (x2 + 1)] - integral[y1 * (w + 1) + (x2 + 1)]
              - integral[(y2 + 1) * (w + 1) + x1] + integral[y1 * (w + 1) + x1];
        var mean = s / area;
        var v = lum[y * w + x] > mean * 0.92 ? 255 : 0;
        var o = (y * w + x) * 4;
        data[o] = data[o + 1] = data[o + 2] = v;
      }
    }
  }

  function applyFilter(srcCanvas, mode) {
    var out = document.createElement('canvas');
    out.width = srcCanvas.width; out.height = srcCanvas.height;
    var ctx = out.getContext('2d');
    ctx.drawImage(srcCanvas, 0, 0);
    if (!mode || mode === 'original') return out;
    var img = ctx.getImageData(0, 0, out.width, out.height);
    var d = img.data, n = out.width * out.height, i;

    if (mode === 'gray') {
      autoLevels(d, n);
      for (i = 0; i < n; i++) {
        var g = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) | 0;
        d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = g;
      }
    } else if (mode === 'bw') {
      autoLevels(d, n);
      adaptiveBW(d, out.width, out.height);
    } else if (mode === 'enhance') {
      autoLevels(d, n);
      for (i = 0; i < n; i++) {
        for (var ch = 0; ch < 3; ch++) {
          var v = d[i * 4 + ch] / 255;
          v = v < 0.5 ? 0.5 * Math.pow(v * 2, 1.18) : 1 - 0.5 * Math.pow((1 - v) * 2, 1.18);
          d[i * 4 + ch] = Math.min(255, Math.max(0, v * 255));
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    return out;
  }

  /* ---------- rotate ---------- */
  function rotate(canvas, deg) {
    var rad = deg * Math.PI / 180;
    var swap = deg % 180 !== 0;
    var out = document.createElement('canvas');
    out.width = swap ? canvas.height : canvas.width;
    out.height = swap ? canvas.width : canvas.height;
    var ctx = out.getContext('2d');
    ctx.translate(out.width / 2, out.height / 2);
    ctx.rotate(rad);
    ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
    return out;
  }

  /* ---------- jpeg ---------- */
  function toJpeg(canvas, quality) {
    return new Promise(function (res) {
      canvas.toBlob(function (blob) {
        var fr = new FileReader();
        fr.onload = function () { res(new Uint8Array(fr.result)); };
        fr.readAsArrayBuffer(blob);
      }, 'image/jpeg', quality || 0.82);
    });
  }

  function thumbDataURL(canvas, w) {
    var c = document.createElement('canvas');
    var sc = Math.min(1, w / canvas.width);
    c.width = Math.max(1, Math.round(canvas.width * sc));
    c.height = Math.max(1, Math.round(canvas.height * sc));
    c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.7);
  }

  /* ---------- PDF ---------- */
  // PDF بسيط: كل صفحة صورة JPEG بحجم A4 مع الحفاظ على النسبة
  function buildPDF(pages) {
    var enc = new TextEncoder();
    var chunks = [], offsets = [], size = 0;
    function put(x) {
      var b = typeof x === 'string' ? enc.encode(x) : x;
      chunks.push(b); size += b.length;
    }
    function obj(n, body) { offsets[n] = size; put(n + ' 0 obj\n' + body + '\nendobj\n'); }

    var A4W = 595.28, A4H = 841.89;
    var n = pages.length;
    var kidIds = [], contentIds = [], imgIds = [];
    for (var i = 0; i < n; i++) { kidIds.push(3 + i * 3); contentIds.push(4 + i * 3); imgIds.push(5 + i * 3); }

    put('%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Kids [' + kidIds.map(function (k) { return k + ' 0 R'; }).join(' ') + '] /Count ' + n + ' >>');

    for (i = 0; i < n; i++) {
      var p = pages[i];
      var sc = Math.min(A4W / p.w, A4H / p.h);
      var dw = p.w * sc, dh = p.h * sc;
      var ox = (A4W - dw) / 2, oy = (A4H - dh) / 2;
      obj(kidIds[i], '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + A4W.toFixed(2) + ' ' + A4H.toFixed(2) +
        '] /Resources << /XObject << /Im0 ' + imgIds[i] + ' 0 R >> >> /Contents ' + contentIds[i] + ' 0 R >>');
      var stream = 'q\n' + dw.toFixed(2) + ' 0 0 ' + dh.toFixed(2) + ' ' + ox.toFixed(2) + ' ' + oy.toFixed(2) + ' cm\n/Im0 Do\nQ';
      obj(contentIds[i], '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream');
      // image object with binary stream
      offsets[imgIds[i]] = size;
      put(imgIds[i] + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + p.w + ' /Height ' + p.h +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + p.data.length + ' >>\nstream\n');
      put(p.data);
      put('\nendstream\nendobj\n');
    }

    var maxId = 2 + n * 3;
    var xrefPos = size;
    var xref = 'xref\n0 ' + (maxId + 1) + '\n0000000000 65535 f \n';
    for (i = 1; i <= maxId; i++) {
      var off = offsets[i] || 0;
      xref += ('0000000000' + off).slice(-10) + ' 00000 n \n';
    }
    put(xref);
    put('trailer\n<< /Size ' + (maxId + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF\n');

    return new Blob(chunks, { type: 'application/pdf' });
  }

  window.Scanner = {
    warp: warp, autoQuad: autoQuad, applyFilter: applyFilter, rotate: rotate,
    toJpeg: toJpeg, thumbDataURL: thumbDataURL, buildPDF: buildPDF, orderQuad: orderQuad
  };
})();
