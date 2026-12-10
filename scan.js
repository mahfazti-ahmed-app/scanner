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

  /* ---------- auto detect ---------- */
  function otsu(g, n) {
    var hist = new Array(256), i;
    for (i = 0; i < 256; i++) hist[i] = 0;
    for (i = 0; i < n; i++) hist[g[i]]++;
    var sum = 0;
    for (i = 0; i < 256; i++) sum += i * hist[i];
    var sumB = 0, wB = 0, best = -1, thr = 127;
    for (i = 0; i < 256; i++) {
      wB += hist[i];
      if (!wB) continue;
      var wF = n - wB;
      if (!wF) break;
      sumB += i * hist[i];
      var mB = sumB / wB, mF = (sum - sumB) / wF;
      var between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; thr = i; }
    }
    return thr;
  }

  function grayOf(canvas, w) {
    var h = Math.max(1, Math.round(canvas.height / canvas.width * w));
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    ctx.drawImage(canvas, 0, 0, w, h);
    var d = ctx.getImageData(0, 0, w, h).data;
    var g = new Uint8Array(w * h);
    for (var i = 0; i < w * h; i++) g[i] = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) | 0;
    return { g: g, w: w, h: h };
  }

  /* أكبر كتلة متصلة من البكسل الساطع (الورقة) + زواياها الأربع */
  function paperMask(gr) {
    var w = gr.w, h = gr.h, g = gr.g, n = w * h;
    var thr = otsu(g, n);
    var mask = new Uint8Array(n);
    for (var i = 0; i < n; i++) mask[i] = g[i] > thr ? 1 : 0;
    var seen = new Uint8Array(n);
    var stack = new Int32Array(n);
    var best = null, bestCount = 0;
    for (var s0 = 0; s0 < n; s0++) {
      if (!mask[s0] || seen[s0]) continue;
      var sp = 0, count = 0;
      stack[sp++] = s0; seen[s0] = 1;
      var minX = w, maxX = -1, minY = h, maxY = -1, border = 0;
      var tl = Infinity, tr = -Infinity, br = -Infinity, bl = Infinity;
      var pTL = null, pTR = null, pBR = null, pBL = null;
      while (sp > 0) {
        var p = stack[--sp], x = p % w, y = (p - x) / w;
        count++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border++;
        var s = x + y; if (s < tl) { tl = s; pTL = [x, y]; }
        if (s > br) { br = s; pBR = [x, y]; }
        var df = x - y; if (df > tr) { tr = df; pTR = [x, y]; }
        if (df < bl) { bl = df; pBL = [x, y]; }
        if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[sp++] = p - 1; }
        if (x < w - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[sp++] = p + 1; }
        if (y > 0 && mask[p - w] && !seen[p - w]) { seen[p - w] = 1; stack[sp++] = p - w; }
        if (y < h - 1 && mask[p + w] && !seen[p + w]) { seen[p + w] = 1; stack[sp++] = p + w; }
      }
      if (count > bestCount) {
        bestCount = count;
        best = { count: count, border: border, corners: [pTL, pTR, pBR, pBL] };
      }
    }
    return best;
  }

  function autoQuad(canvas) {
    var gr = grayOf(canvas, 220);
    var comp = paperMask(gr);
    if (!comp) return null;
    var n = gr.w * gr.h;
    var areaRatio = comp.count / n;
    var borderLen = 2 * (gr.w + gr.h);
    // لو الكتلة مالية الصورة وملمسة الحدود، مفيش حواف ورقة نعتمد عليها
    if (areaRatio < 0.18 || areaRatio > 0.94) return null;
    if (comp.border / borderLen > 0.35) return null;
    var cs = comp.corners;
    for (var i = 0; i < 4; i++) if (!cs[i]) return null;
    var sx = canvas.width / gr.w, sy = canvas.height / gr.h;
    return cs.map(function (p) { return [p[0] * sx, p[1] * sy]; });
  }

  /* ---------- deskew + margin trim ---------- */
  function inkMask(canvas, w) {
    var gr = grayOf(canvas, w);
    var g = gr.g, n = gr.w * gr.h;
    var hist = new Array(256), i;
    for (i = 0; i < 256; i++) hist[i] = 0;
    for (i = 0; i < n; i++) hist[g[i]]++;
    // خلفية الصفحة = السطوع الشائع (أعلى ذروة)
    var bg = 255, acc = 0;
    for (i = 255; i >= 0; i--) { acc += hist[i]; if (acc > n * 0.25) { bg = i; break; } }
    var lim = Math.max(30, bg * 0.82);
    var ink = new Uint8Array(n);
    for (i = 0; i < n; i++) ink[i] = g[i] < lim ? 1 : 0;
    return { ink: ink, w: gr.w, h: gr.h };
  }

  function deskewAngle(canvas) {
    var m = inkMask(canvas, 420), w = m.w, h = m.h, ink = m.ink;
    if (w < 60 || h < 60) return 0;
    var bestA = 0, bestScore = -1;
    for (var a = -8; a <= 8; a += 0.5) {
      var t = Math.tan(a * Math.PI / 180);
      var prof = new Float32Array(h);
      for (var y = 0; y < h; y++) {
        var row = 0;
        for (var x = 0; x < w; x += 2) {
          var yy = Math.round(y + (x - w / 2) * t);
          if (yy >= 0 && yy < h && ink[yy * w + x]) row++;
        }
        prof[y] = row;
      }
      var mean = 0, i;
      for (i = 0; i < h; i++) mean += prof[i];
      mean /= h;
      var v = 0;
      for (i = 0; i < h; i++) { var dv = prof[i] - mean; v += dv * dv; }
      if (v > bestScore) { bestScore = v; bestA = a; }
    }
    return Math.abs(bestA) >= 0.5 ? bestA : 0;
  }

  function rotateBy(canvas, deg) {
    var r = deg * Math.PI / 180;
    var w = canvas.width, h = canvas.height;
    var nw = Math.round(Math.abs(w * Math.cos(r)) + Math.abs(h * Math.sin(r)));
    var nh = Math.round(Math.abs(w * Math.sin(r)) + Math.abs(h * Math.cos(r)));
    var c = document.createElement('canvas'); c.width = nw; c.height = nh;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, nw, nh);
    ctx.translate(nw / 2, nh / 2); ctx.rotate(r);
    ctx.drawImage(canvas, -w / 2, -h / 2);
    return c;
  }

  function trimMargins(canvas) {
    var m = inkMask(canvas, 480), w = m.w, h = m.h, ink = m.ink;
    var colThr = Math.max(1, Math.round(h * 0.004)), rowThr = Math.max(1, Math.round(w * 0.004));
    var minX = w, maxX = -1, minY = h, maxY = -1, x, y;
    for (x = 0; x < w; x++) {
      var c = 0;
      for (y = 0; y < h; y++) if (ink[y * w + x]) c++;
      if (c >= colThr) { if (x < minX) minX = x; if (x > maxX) maxX = x; }
    }
    for (y = 0; y < h; y++) {
      var rr = 0;
      for (x = 0; x < w; x++) if (ink[y * w + x]) rr++;
      if (rr >= rowThr) { if (y < minY) minY = y; if (y > maxY) maxY = y; }
    }
    if (maxX < 0 || maxY < 0) return canvas;
    var bw = maxX - minX + 1, bh = maxY - minY + 1;
    if (bw < w * 0.25 || bh < h * 0.25) return canvas;
    if (bw > w * 0.985 && bh > h * 0.985) return canvas;
    var padX = Math.round(bw * 0.015) + 2, padY = Math.round(bh * 0.015) + 2;
    minX = Math.max(0, minX - padX); maxX = Math.min(w - 1, maxX + padX);
    minY = Math.max(0, minY - padY); maxY = Math.min(h - 1, maxY + padY);
    var sx = canvas.width / w, sy = canvas.height / h;
    var cw = Math.round((maxX - minX + 1) * sx), ch = Math.round((maxY - minY + 1) * sy);
    if (cw < 40 || ch < 40) return canvas;
    var out = document.createElement('canvas'); out.width = cw; out.height = ch;
    out.getContext('2d').drawImage(canvas, Math.round(minX * sx), Math.round(minY * sy), cw, ch, 0, 0, cw, ch);
    return out;
  }

  /* يعدّل الميل ويشيل الهوامش بعد القص المنظوري */
  function autoFix(canvas) {
    var out = canvas;
    try {
      var a = deskewAngle(out);
      if (a) out = rotateBy(out, a);
      out = trimMargins(out);
    } catch (e) {}
    return out;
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
    autoFix: autoFix, trimMargins: trimMargins, deskewAngle: deskewAngle,
    toJpeg: toJpeg, thumbDataURL: thumbDataURL, buildPDF: buildPDF, orderQuad: orderQuad
  };
})();
