/* Decorative virus particles for the public reporting panel on the sign-in screen.
 * Drawn on a canvas with simple 3D shading: a textured spherical body lit from the upper left
 * (diffuse, specular highlight, cyan rim light for a slightly translucent look) and spike proteins
 * spread evenly over the whole sphere, each a slender stalk with a rounded tip, sorted by depth so
 * those behind the body are hidden and those in front are foreshortened. One large particle at the
 * bottom right and two smaller, blurred ones behind it. Positions and sizes are chosen so that no
 * particle touches the heading, the text or the reporting button. Purely decorative.
 */
(function () {
  'use strict';
  var B = window.BDBV || (window.BDBV = {});

  /* ---------- noise for the surface texture ---------- */
  function hash(x, y, z, s) {
    var h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1440670441) + Math.imul(s, 2246822519)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  }
  function noise(x, y, z, s) {
    var xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi;
    var u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
    var l = function (a, b, t) { return a + (b - a) * t; };
    return l(
      l(l(hash(xi, yi, zi, s), hash(xi + 1, yi, zi, s), u), l(hash(xi, yi + 1, zi, s), hash(xi + 1, yi + 1, zi, s), u), v),
      l(l(hash(xi, yi, zi + 1, s), hash(xi + 1, yi, zi + 1, s), u), l(hash(xi, yi + 1, zi + 1, s), hash(xi + 1, yi + 1, zi + 1, s), u), v), w);
  }
  // rotated sample positions for each octave hide the lattice of the value noise
  function fbm(x, y, z, s) { return 0.5 * noise(x * 3, y * 3, z * 3, s) + 0.32 * noise((x + y) * 5.3, (y - z) * 5.3, (z + x) * 5.3, s + 1) + 0.18 * noise((x - z) * 11.7 + 3.1, (y + x) * 11.7, (z - y) * 11.7, s + 2); }

  var LX = -0.52, LY = -0.6, LZ = 0.61; // light from the upper left, towards the viewer (unit length)
  var HX = LX, HY = LY, HZ = LZ + 1, HL = Math.sqrt(HX * HX + HY * HY + HZ * HZ); HX /= HL; HY /= HL; HZ /= HL;

  function palette(dark) {
    return dark
      ? { deep: [10, 44, 86], light: [86, 150, 205], rim: [70, 190, 240], spec: 0.32, knobHi: [150, 205, 240], knobMid: [52, 118, 182], knobLo: [14, 50, 96] }
      : { deep: [34, 108, 172], light: [178, 228, 250], rim: [110, 232, 255], spec: 0.55, knobHi: [236, 250, 255], knobMid: [122, 196, 240], knobLo: [44, 120, 186] };
  }
  function rgb(c, a) { return 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + a + ')'; }
  function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

  /* ---------- one particle ---------- */
  function body(ctx, cx, cy, r, seed, P, dpr) {
    var R = Math.max(2, Math.round(r * dpr)), size = 2 * R + 2;
    var off = document.createElement('canvas'); off.width = off.height = size;
    var octx = off.getContext('2d'), img = octx.createImageData(size, size), d = img.data;
    for (var py = 0; py < size; py++) {
      for (var px = 0; px < size; px++) {
        var dx = (px - R - 0.5) / R, dy = (py - R - 0.5) / R, d2 = dx * dx + dy * dy;
        if (d2 >= 1) continue;
        var dist = Math.sqrt(d2), edge = Math.min(1, (1 - dist) * R), nz = Math.sqrt(1 - d2);
        var t = fbm(dx + seed, dy, nz, seed);
        // small bumps: tilt the normal with the texture so the light catches them
        var bx = dx + (noise((dx + dy) * 10, (dy - nz) * 10, (nz + dx) * 10, seed + 7) - 0.5) * 0.12, by = dy + (noise((dx - nz) * 10 + 9, (dy + dx) * 10, (nz - dy) * 10, seed + 8) - 0.5) * 0.12;
        var bl = Math.sqrt(bx * bx + by * by + nz * nz), nx = bx / bl, ny = by / bl, nzz = nz / bl;
        var diff = Math.max(0, nx * LX + ny * LY + nzz * LZ);
        var spec = Math.pow(Math.max(0, nx * HX + ny * HY + nzz * HZ), 36) * P.spec;
        var rim = Math.pow(1 - nz, 2.6);
        var c = mix(P.deep, P.light, Math.min(1, diff * 0.9 + 0.08));
        var k = 0.84 + 0.32 * t;
        var i = (py * size + px) * 4;
        d[i] = Math.min(255, c[0] * k + P.rim[0] * rim * 0.6 + 255 * spec + 18 * (1 - diff));
        d[i + 1] = Math.min(255, c[1] * k + P.rim[1] * rim * 0.6 + 255 * spec + 40 * (1 - diff) * 0.6);
        d[i + 2] = Math.min(255, c[2] * k + P.rim[2] * rim * 0.6 + 255 * spec + 60 * (1 - diff) * 0.5);
        d[i + 3] = 255 * edge * (0.86 + 0.12 * nz);
      }
    }
    octx.putImageData(img, 0, 0);
    ctx.save(); if ('filter' in ctx) ctx.filter = 'blur(' + (0.45 / dpr + 0.2) + 'px)';
    ctx.drawImage(off, cx - (R + 1) / dpr, cy - (R + 1) / dpr, size / dpr, size / dpr); ctx.restore();
  }
  function spikes(seed, n) {
    var out = [], ga = Math.PI * (3 - Math.sqrt(5)), ax = 0.55 + seed * 0.13, az = 0.3 + seed * 0.07;
    var ca = Math.cos(ax), sa = Math.sin(ax), cz = Math.cos(az), sz = Math.sin(az);
    for (var i = 0; i < n; i++) {
      var y = 1 - 2 * (i + 0.5) / n, rr = Math.sqrt(1 - y * y), th = i * ga, x = Math.cos(th) * rr, z = Math.sin(th) * rr;
      var y2 = y * ca - z * sa, z2 = y * sa + z * ca, x3 = x * cz - y2 * sz, y3 = x * sz + y2 * cz; // tilt the pattern
      out.push({ x: x3, y: y3, z: z2, len: 1.3 + (hash(i, seed, 3, 9) - 0.5) * 0.1 });
    }
    return out.sort(function (a, b) { return a.z - b.z; });
  }
  function spike(ctx, cx, cy, r, s, P, front) {
    var lit = Math.max(0, s.x * LX + s.y * LY + s.z * LZ), shade = (0.35 + 0.65 * lit) * (front ? 1 : 0.62);
    var bx = cx + s.x * r * 0.95, by = cy + s.y * r * 0.95, tx = cx + s.x * r * s.len, ty = cy + s.y * r * s.len;
    var kx = cx + s.x * r * (s.len + 0.07), ky = cy + s.y * r * (s.len + 0.07), kr = r * 0.085 * (0.92 + 0.16 * Math.max(0, s.z));
    if (front) { // soft shadow of the tip on the body, away from the light
      ctx.fillStyle = 'rgba(8, 40, 80, ' + (0.09 * s.z) + ')';
      ctx.beginPath(); ctx.ellipse(kx + kr * 0.6, ky + kr * 0.7, kr * 1.15, kr * 0.9, 0, 0, 7); ctx.fill();
    }
    var g = ctx.createLinearGradient(bx, by, tx, ty);
    g.addColorStop(0, rgb(mix(P.knobLo, P.deep, 0.4), front ? 0.9 : 0.75));
    g.addColorStop(1, rgb(mix(P.knobLo, P.knobMid, shade), front ? 0.95 : 0.8));
    // tapered stalk: a thin quad, wider at the base
    var lx = tx - bx, ly = ty - by, ll = Math.sqrt(lx * lx + ly * ly) || 1, nx = -ly / ll, ny = lx / ll, w0 = Math.max(0.9, r * 0.034), w1 = Math.max(0.6, r * 0.02);
    ctx.fillStyle = g; ctx.beginPath();
    ctx.moveTo(bx + nx * w0, by + ny * w0); ctx.lineTo(tx + nx * w1, ty + ny * w1); ctx.lineTo(tx - nx * w1, ty - ny * w1); ctx.lineTo(bx - nx * w0, by - ny * w0); ctx.closePath(); ctx.fill();
    var kg = ctx.createRadialGradient(kx - kr * 0.38, ky - kr * 0.42, kr * 0.08, kx, ky, kr);
    kg.addColorStop(0, rgb(mix(P.knobMid, P.knobHi, shade), front ? 1 : 0.85));
    kg.addColorStop(0.6, rgb(mix(P.knobLo, P.knobMid, 0.4 + 0.6 * shade), front ? 0.98 : 0.8));
    kg.addColorStop(1, rgb(mix(P.knobLo, P.deep, 0.3), front ? 0.9 : 0.7));
    ctx.fillStyle = kg; ctx.beginPath(); ctx.arc(kx, ky, kr, 0, 7); ctx.fill();
  }
  function particle(ctx, cx, cy, r, seed, P, dpr) {
    var glow = ctx.createRadialGradient(cx, cy, r * 0.9, cx, cy, r * 1.75);
    glow.addColorStop(0, rgb(P.rim, 0.16)); glow.addColorStop(1, rgb(P.rim, 0));
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(cx, cy, r * 1.75, 0, 7); ctx.fill();
    var S = spikes(seed, Math.max(30, Math.min(64, Math.round(r * 0.46))));
    S.forEach(function (s) { if (s.z < 0) spike(ctx, cx, cy, r, s, P, false); });
    body(ctx, cx, cy, r, seed, P, dpr);
    S.forEach(function (s) { if (s.z >= 0) spike(ctx, cx, cy, r, s, P, true); });
  }
  function blurred(ctx, cx, cy, r, seed, P, dpr, blur, alpha) {
    var pad = Math.ceil(r * 1.6 + blur * 3), size = 2 * pad;
    var off = document.createElement('canvas'); off.width = off.height = Math.ceil(size * dpr);
    var o = off.getContext('2d'); o.setTransform(dpr, 0, 0, dpr, 0, 0);
    particle(o, pad, pad, r, seed, P, dpr);
    ctx.save(); ctx.globalAlpha = alpha;
    if ('filter' in ctx) ctx.filter = 'blur(' + blur + 'px)';
    ctx.drawImage(off, cx - pad, cy - pad, size, size);
    ctx.restore();
  }

  /* ---------- layout: keep clear of the text and the button ---------- */
  function keepOut(panel) {
    var pr = panel.getBoundingClientRect(), out = [], k = panel.clientWidth ? pr.width / panel.clientWidth : 1; k = k || 1;
    Array.prototype.forEach.call(panel.querySelectorAll('.pub-body > *'), function (el) {
      var rects;
      if (/^(H2|P)$/.test(el.tagName)) { var rg = document.createRange(); rg.selectNodeContents(el); rects = Array.prototype.slice.call(rg.getClientRects()); }
      else rects = [el.getBoundingClientRect()];
      rects.forEach(function (b) { if (b.width && b.height) out.push({ x: (b.left - pr.left) / k - 14, y: (b.top - pr.top) / k - 14, w: b.width / k + 28, h: b.height / k + 28 }); });
    });
    return out;
  }
  function hits(cx, cy, rad, boxes) {
    return boxes.some(function (b) { var nx = Math.max(b.x, Math.min(cx, b.x + b.w)), ny = Math.max(b.y, Math.min(cy, b.y + b.h)); return (cx - nx) * (cx - nx) + (cy - ny) * (cy - ny) < rad * rad; });
  }
  function isDark() {
    var root = document.documentElement.getAttribute('data-theme');
    return root === 'dark' || (root !== 'light' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function draw(cv, panel) {
    if (!cv || !panel || !document.body.contains(cv)) return;
    var W = panel.clientWidth, H = panel.clientHeight; if (!W || !H) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2), ctx = cv.getContext('2d'), dark = isDark(), P = palette(dark);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.width = W + 'px'; cv.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    // soft waves at the foot of the panel
    var wave = function (y0, amp, a) {
      ctx.fillStyle = 'rgba(255,255,255,' + (dark ? a * 0.25 : a) + ')';
      ctx.beginPath(); ctx.moveTo(0, H * y0);
      ctx.bezierCurveTo(W * 0.25, H * (y0 - amp), W * 0.5, H * (y0 + amp), W * 0.72, H * (y0 - amp * 0.4));
      ctx.bezierCurveTo(W * 0.86, H * (y0 - amp), W * 0.95, H * (y0 - amp * 0.2), W, H * (y0 - amp * 0.3));
      ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fill();
    };
    wave(0.8, 0.05, 0.32); wave(0.88, 0.035, 0.42);

    var boxes = keepOut(panel), REACH = 1.48; // spike tips reach about 1.48 radius from the centre
    // large particle, bottom right: the largest size that fits without touching the text or the button
    var big = null;
    for (var r = Math.max(46, Math.min(122, W * 0.19, H * 0.2)); r >= 34 && !big; r -= 4) {
      [[W - 1.2 * r, H - 1.35 * r], [W - 1.05 * r, H - 1.15 * r], [W - 0.85 * r, H - 0.95 * r], [W - 0.7 * r, H - 0.75 * r]].some(function (c) {
        if (!hits(c[0], c[1], r * REACH, boxes)) { big = { x: c[0], y: c[1], r: r }; return true; }
        return false;
      });
    }
    if (!big) big = { x: W - 0.45 * 40, y: H - 0.45 * 40, r: 40 }; // narrow screens: mostly outside the panel
    var avoid = boxes.concat([{ x: big.x - big.r * REACH, y: big.y - big.r * REACH, w: 2 * big.r * REACH, h: 2 * big.r * REACH }]);
    var place = function (rad, cands) {
      for (var i = 0; i < cands.length; i++) { var c = cands[i]; if (!hits(c[0], c[1], rad * REACH, avoid)) { avoid.push({ x: c[0] - rad * REACH, y: c[1] - rad * REACH, w: 2 * rad * REACH, h: 2 * rad * REACH }); return { x: c[0], y: c[1], r: rad }; } }
      return null;
    };
    var m = place(big.r * 0.46, [[W * 0.42, H - big.r * 0.85], [W * 0.3, H - big.r * 0.7], [W * 0.55, H - big.r * 0.6], [W * 0.18, H - big.r * 1.1]]);
    var s = place(big.r * 0.32, [[W * 0.9, H * 0.12], [W * 0.88, H * 0.3], [W * 0.92, H * 0.48], [W * 0.1, H - big.r * 1.9]]);
    if (s) blurred(ctx, s.x, s.y, s.r, 3, P, dpr, 2.6, 0.5);
    if (m) blurred(ctx, m.x, m.y, m.r, 5, P, dpr, 1.8, 0.62);
    ctx.save(); ctx.globalAlpha = 0.97; particle(ctx, big.x, big.y, big.r, 1, P, dpr); ctx.restore();
  }

  // Draws now and again whenever the panel changes size (window resize, fonts loading, language).
  B.drawVirusScene = function (cv, panel) {
    if (!cv || !panel || !cv.getContext) return;
    var t = null, run = function () { clearTimeout(t); t = setTimeout(function () { draw(cv, panel); }, 60); };
    draw(cv, panel);
    if (window.ResizeObserver) { var ro = new ResizeObserver(function () { if (!document.body.contains(panel)) { ro.disconnect(); return; } run(); }); ro.observe(panel); }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(run);
  };
})();
