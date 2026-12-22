/**
 * High-detail spatial canvas visuals matching the real ITACHI Windows cockpit:
 *  1. Oculus — concentric mechanical iris eye + cyan/gold Deep Focus 12-spoke lattice + orbital arcs
 *  2. CpuMatrix3D — glowing 3D isometric per-core load history matrix
 *  3. StoragePillars3D — glowing 3D isometric drive capacity pillars
 */
(function () {
  function setupDpr(canvas, w, h) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }

  class Oculus {
    constructor(canvas) {
      this.canvas = canvas;
      this.mode = 'idle'; // idle | listen | deep | warn | halted
      this.deepFocus = false;
      this.reducedMotion = false;
      this.spin = 0;
      this.t = 0;
      this.goldMix = 0;
      this.lastTs = performance.now();
      this.loop = this.loop.bind(this);
      requestAnimationFrame(this.loop);
    }

    setState(mode) { this.mode = mode; }
    setDeepFocus(val) { this.deepFocus = Boolean(val); }
    setReducedMotion(val) { this.reducedMotion = Boolean(val); }

    loop(now) {
      const dt = Math.min(0.05, (now - this.lastTs) / 1000);
      this.lastTs = now;
      this.t += dt;
      const targetGold = this.deepFocus || this.mode === 'deep' ? 1 : 0;
      this.goldMix += (targetGold - this.goldMix) * Math.min(1, dt * 4.5);
      if (!this.reducedMotion) {
        const speed = this.mode === 'deep' || this.deepFocus ? 0.52 : this.mode === 'listen' ? 0.45 : 0.16;
        this.spin += dt * speed;
      }
      this.draw();
      requestAnimationFrame(this.loop);
    }

    _mix(a, b, t) { return Math.round(a + (b - a) * t); }

    draw() {
      const rect = this.canvas.getBoundingClientRect();
      const size = Math.max(240, Math.round(Math.min(rect.width || 420, rect.height || 420)));
      const ctx = setupDpr(this.canvas, size, size);
      const cx = size / 2;
      const cy = size / 2;
      const R = size * 0.40;
      const g = this.goldMix;

      ctx.clearRect(0, 0, size, size);

      // Color blend: cyan #38c9ff <-> gold #ffb53a (or halted red)
      const isHalted = this.mode === 'halted';
      const ar = isHalted ? 240 : this._mix(56, 255, g);
      const ag = isHalted ? 101 : this._mix(201, 181, g);
      const ab = isHalted ? 101 : this._mix(255, 58, g);
      const br = isHalted ? 255 : this._mix(182, 255, g);
      const bg = isHalted ? 200 : this._mix(239, 232, g);
      const bb = isHalted ? 200 : this._mix(255, 160, g);

      const accent = (a) => `rgba(${ar},${ag},${ab},${a})`;
      const bright = (a) => `rgba(${br},${bg},${bb},${a})`;

      // Soft ambient halo
      const halo = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, R * 1.18);
      halo.addColorStop(0, accent(0.24 + g * 0.12));
      halo.addColorStop(0.55, accent(0.07));
      halo.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.18, 0, Math.PI * 2);
      ctx.fill();

      // 1. Outermost degree tick ring (120 crisp ticks)
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.spin * 0.08);
      for (let i = 0; i < 120; i++) {
        const ang = (i * Math.PI * 2) / 120;
        const major = i % 10 === 0;
        const r0 = R * 0.94;
        const r1 = major ? R * 1.03 : R * 0.985;
        ctx.strokeStyle = major ? bright(0.85) : accent(0.36);
        ctx.lineWidth = major ? 2 : 1;
        ctx.beginPath();
        ctx.moveTo(Math.cos(ang) * r0, Math.sin(ang) * r0);
        ctx.lineTo(Math.cos(ang) * r1, Math.sin(ang) * r1);
        ctx.stroke();
      }
      ctx.restore();

      // 2. Thin outer ring + 4 cardinal glowing nodes
      ctx.strokeStyle = accent(0.45);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.055, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        ctx.fillStyle = bright(0.95);
        ctx.beginPath();
        ctx.arc(cx + Math.cos(a) * R * 1.14, cy + Math.sin(a) * R * 1.14, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. Sweeping segmented orbital arcs (multi-speed!)
      const arcs = [
        { r: 0.84, w: 3.5, speed: 0.55, segs: [[0.1, 1.3], [2.2, 3.3], [4.1, 5.2]], alpha: 0.85 },
        { r: 0.77, w: 1.8, speed: -0.75, segs: [[0.0, 2.1], [3.0, 4.5]], alpha: 0.65 },
        { r: 0.68, w: 6.0, speed: 0.35, segs: [[0.4, 1.2], [2.6, 3.8], [4.6, 5.4]], alpha: 0.55 },
        { r: 0.59, w: 2.2, speed: -0.9, segs: [[0.2, 1.9], [2.9, 4.1], [4.8, 5.7]], alpha: 0.78 },
      ];
      for (const a of arcs) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(this.spin * a.speed);
        ctx.strokeStyle = accent(a.alpha);
        ctx.shadowColor = accent(0.7);
        ctx.shadowBlur = 10;
        ctx.lineWidth = a.w;
        for (const [s0, s1] of a.segs) {
          ctx.beginPath();
          ctx.arc(0, 0, R * a.r, s0, s1);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 4. Deep Focus overlapping orbital ellipses (matches deep-focus.jpg!)
      if (g > 0.04) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.globalAlpha = g * 0.75;
        ctx.strokeStyle = bright(0.8);
        ctx.shadowColor = accent(0.9);
        ctx.shadowBlur = 12;
        ctx.lineWidth = 1.4;
        for (let i = 0; i < 3; i++) {
          ctx.save();
          ctx.rotate(this.spin * (0.4 + i * 0.25) + i * 1.05);
          ctx.beginPath();
          ctx.ellipse(0, 0, R * 0.76, R * 0.34, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
        ctx.restore();
      }

      // 5. Inner mechanical iris housing
      ctx.save();
      ctx.translate(cx, cy);
      ctx.fillStyle = '#03080e';
      ctx.beginPath();
      ctx.arc(0, 0, R * 0.44, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = bright(0.82);
      ctx.lineWidth = 2;
      ctx.stroke();

      // Inner gear ticks
      ctx.rotate(-this.spin * 0.3);
      for (let i = 0; i < 48; i++) {
        const ang = (i * Math.PI * 2) / 48;
        ctx.strokeStyle = accent(i % 4 === 0 ? 0.85 : 0.35);
        ctx.lineWidth = i % 4 === 0 ? 1.8 : 1;
        ctx.beginPath();
        ctx.moveTo(Math.cos(ang) * R * 0.38, Math.sin(ang) * R * 0.38);
        ctx.lineTo(Math.cos(ang) * R * 0.43, Math.sin(ang) * R * 0.43);
        ctx.stroke();
      }
      ctx.restore();

      // 6. Iris core: Cyan radial eye fibers <-> MIT-licensed golden 12-spoke mechanical lattice
      const pulse = this.reducedMotion ? 0 : Math.sin(this.t * (this.mode === 'listen' ? 6.5 : 2.1)) * (this.mode === 'listen' ? 0.03 : 0.01);
      const irisR = R * (0.33 + pulse);
      const irisGrad = ctx.createRadialGradient(cx, cy, irisR * 0.1, cx, cy, irisR);
      if (g > 0.5) {
        irisGrad.addColorStop(0, 'rgba(255, 224, 128, 0.92)');
        irisGrad.addColorStop(0.55, 'rgba(218, 146, 22, 0.85)');
        irisGrad.addColorStop(1, 'rgba(84, 42, 4, 0.95)');
      } else {
        irisGrad.addColorStop(0, accent(0.75));
        irisGrad.addColorStop(0.55, isHalted ? 'rgba(130,22,22,0.7)' : 'rgba(14, 72, 134, 0.85)');
        irisGrad.addColorStop(1, '#020812');
      }
      ctx.fillStyle = irisGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, irisR, 0, Math.PI * 2);
      ctx.fill();

      // Radial iris fibers (normal mode)
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.spin * 0.12);
      if (g < 0.95) {
        ctx.globalAlpha = 1 - g * 0.7;
        for (let i = 0; i < 64; i++) {
          const ang = (i * Math.PI * 2) / 64;
          const len = i % 3 === 0 ? 0.96 : 0.78;
          ctx.strokeStyle = i % 5 === 0 ? bright(0.75) : accent(0.32);
          ctx.lineWidth = i % 5 === 0 ? 1.2 : 0.7;
          ctx.beginPath();
          ctx.moveTo(Math.cos(ang) * irisR * 0.32, Math.sin(ang) * irisR * 0.32);
          ctx.lineTo(Math.cos(ang) * irisR * len, Math.sin(ang) * irisR * len);
          ctx.stroke();
        }
      }

      // Golden 12-spoke lattice (MIT-licensed Deep Focus design from NOTICE.md)
      if (g > 0.05) {
        ctx.globalAlpha = g;
        ctx.strokeStyle = '#3b2100';
        ctx.lineWidth = 2.6;
        for (let i = 0; i < 12; i++) {
          const a = (i * Math.PI * 2) / 12;
          const aNext = ((i + 1) * Math.PI * 2) / 12;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * irisR * 0.25, Math.sin(a) * irisR * 0.25);
          ctx.lineTo(Math.cos(a) * irisR * 0.94, Math.sin(a) * irisR * 0.94);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * irisR * 0.56, Math.sin(a) * irisR * 0.56);
          ctx.lineTo(Math.cos(aNext) * irisR * 0.90, Math.sin(aNext) * irisR * 0.90);
          ctx.stroke();
        }
        ctx.strokeStyle = '#ffe599';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(0, 0, irisR * 0.56, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();

      // 7. Central pupil + glowing white specular lens reflection
      ctx.fillStyle = g > 0.5 ? '#261400' : '#01040a';
      ctx.beginPath();
      ctx.arc(cx, cy, irisR * 0.30, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = bright(0.8);
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Specular glass highlight
      ctx.save();
      ctx.translate(cx - irisR * 0.22, cy - irisR * 0.34);
      ctx.rotate(-0.55);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.beginPath();
      ctx.ellipse(0, 0, irisR * 0.28, irisR * 0.14, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Tiny inner pinpoint glint
      ctx.fillStyle = bright(0.95);
      ctx.beginPath();
      ctx.arc(cx + irisR * 0.09, cy + irisR * 0.08, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /**
   * 3D isometric per-core CPU history matrix (matches PROCESSOR CORES panel in cockpit.jpg!)
   */
  class CpuMatrix3D {
    constructor(canvas) {
      this.canvas = canvas;
      this.history = []; // array of snapshots [core0..coreN]
      this.maxDepth = 7;
      this.deepFocus = false;
    }

    push(cores = []) {
      const vals = (cores.length ? cores : [0, 0, 0, 0, 0, 0, 0, 0]).slice(0, 12);
      this.history.unshift(vals);
      if (this.history.length > this.maxDepth) this.history.pop();
      this.draw();
    }

    setDeepFocus(val) {
      this.deepFocus = Boolean(val);
      this.draw();
    }

    draw() {
      const rect = this.canvas.getBoundingClientRect();
      const w = Math.max(220, Math.round(rect.width || 272));
      const h = Math.max(110, Math.round(rect.height || 142));
      const ctx = setupDpr(this.canvas, w, h);
      ctx.clearRect(0, 0, w, h);

      const cols = this.history[0]?.length || 8;
      const rows = this.maxDepth;
      const originX = w * 0.14;
      const originY = h * 0.72;
      const dx = (w * 0.56) / cols;
      const dy = -(w * 0.20) / cols;
      const dzx = (w * 0.20) / rows;
      const dzy = (h * 0.22) / rows;
      const maxH = h * 0.50;

      const gold = this.deepFocus;

      // Isometric base grid
      ctx.strokeStyle = gold ? 'rgba(255,181,58,0.18)' : 'rgba(56,201,255,0.18)';
      ctx.lineWidth = 1;
      for (let c = 0; c <= cols; c++) {
        const x0 = originX + c * dx;
        const y0 = originY + c * dy;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0 + rows * dzx, y0 + rows * dzy);
        ctx.stroke();
      }
      for (let r = 0; r <= rows; r++) {
        const x0 = originX + r * dzx;
        const y0 = originY + r * dzy;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0 + cols * dx, y0 + cols * dy);
        ctx.stroke();
      }

      // Draw columns back-to-front
      for (let r = rows - 1; r >= 0; r--) {
        const snap = this.history[r] || [];
        const fade = 1 - r * 0.11;
        for (let c = 0; c < cols; c++) {
          const load = Math.max(0.06, (snap[c] ?? 0) / 100);
          const bh = Math.max(4, load * maxH);
          const bw = dx * 0.62;
          const bd = dzx * 0.62;
          const bx = originX + c * dx + r * dzx + dx * 0.15;
          const by = originY + c * dy + r * dzy;

          // Front face
          ctx.fillStyle = gold
            ? `rgba(255, 168, 42, ${0.32 * fade + load * 0.35})`
            : `rgba(38, 185, 255, ${0.32 * fade + load * 0.35})`;
          ctx.fillRect(bx, by - bh, bw, bh);

          // Side face
          ctx.fillStyle = gold
            ? `rgba(190, 108, 14, ${0.36 * fade})`
            : `rgba(18, 118, 190, ${0.36 * fade})`;
          ctx.beginPath();
          ctx.moveTo(bx + bw, by - bh);
          ctx.lineTo(bx + bw + bd, by - bh + dzy * 0.62);
          ctx.lineTo(bx + bw + bd, by + dzy * 0.62);
          ctx.lineTo(bx + bw, by);
          ctx.closePath();
          ctx.fill();

          // Glowing top cap
          ctx.fillStyle = gold
            ? `rgba(255, 234, 164, ${0.88 * fade})`
            : `rgba(186, 240, 255, ${0.88 * fade})`;
          ctx.beginPath();
          ctx.moveTo(bx, by - bh);
          ctx.lineTo(bx + bd, by - bh + dzy * 0.62);
          ctx.lineTo(bx + bw + bd, by - bh + dzy * 0.62);
          ctx.lineTo(bx + bw, by - bh);
          ctx.closePath();
          ctx.fill();
        }
      }
    }
  }

  /**
   * 3D isometric glowing Storage pillars (matches STORAGE panel in cockpit.jpg!)
   */
  class StoragePillars3D {
    constructor(canvas) {
      this.canvas = canvas;
      this.drives = [];
      this.deepFocus = false;
    }

    update(drives = []) {
      this.drives = drives.slice(0, 6);
      this.draw();
    }

    setDeepFocus(val) {
      this.deepFocus = Boolean(val);
      this.draw();
    }

    draw() {
      const rect = this.canvas.getBoundingClientRect();
      const w = Math.max(220, Math.round(rect.width || 272));
      const h = Math.max(110, Math.round(rect.height || 142));
      const ctx = setupDpr(this.canvas, w, h);
      ctx.clearRect(0, 0, w, h);

      const list = this.drives.length
        ? this.drives
        : [{ label: 'HD', freeGb: 0, usedPct: 0, low: false }];
      const count = list.length;
      const slot = w / count;
      const pw = Math.min(28, slot * 0.48);
      const maxH = h * 0.58;
      const baseY = h * 0.72;

      for (let i = 0; i < count; i++) {
        const d = list[i];
        const x = slot * i + (slot - pw) / 2;
        const pct = Math.max(0.08, (d.usedPct || 0) / 100);
        const fh = maxH * pct;
        const isWarn = d.low || this.deepFocus;

        // Wireframe container pillar
        ctx.strokeStyle = isWarn ? 'rgba(255,181,58,0.45)' : 'rgba(56,201,255,0.4)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, baseY - maxH, pw, maxH);
        ctx.beginPath();
        ctx.moveTo(x, baseY - maxH);
        ctx.lineTo(x + 7, baseY - maxH - 6);
        ctx.lineTo(x + pw + 7, baseY - maxH - 6);
        ctx.lineTo(x + pw + 7, baseY - 6);
        ctx.lineTo(x + pw, baseY);
        ctx.stroke();

        // Glowing fill column
        const grad = ctx.createLinearGradient(0, baseY - fh, 0, baseY);
        if (isWarn) {
          grad.addColorStop(0, '#ffe394');
          grad.addColorStop(1, 'rgba(255, 162, 32, 0.75)');
        } else {
          grad.addColorStop(0, '#c2f2ff');
          grad.addColorStop(1, 'rgba(32, 178, 255, 0.75)');
        }
        ctx.fillStyle = grad;
        ctx.shadowColor = isWarn ? 'rgba(255,181,58,0.65)' : 'rgba(56,201,255,0.65)';
        ctx.shadowBlur = 10;
        ctx.fillRect(x + 2, baseY - fh + 2, pw - 4, fh - 4);
        ctx.shadowBlur = 0;

        // Side depth strip
        ctx.fillStyle = isWarn ? 'rgba(205, 128, 22, 0.55)' : 'rgba(24, 128, 200, 0.55)';
        ctx.beginPath();
        ctx.moveTo(x + pw, baseY - fh);
        ctx.lineTo(x + pw + 6, baseY - fh - 5);
        ctx.lineTo(x + pw + 6, baseY - 5);
        ctx.lineTo(x + pw, baseY);
        ctx.closePath();
        ctx.fill();

        // Labels below
        ctx.textAlign = 'center';
        ctx.font = '600 11px Oxanium, Anek, sans-serif';
        ctx.fillStyle = isWarn ? '#ffd980' : '#eef6fc';
        ctx.fillText(d.label, x + pw / 2 + 2, baseY + 17);
        ctx.font = '400 10px Anek, sans-serif';
        ctx.fillStyle = isWarn ? '#ffb53a' : '#93acc2';
        ctx.fillText(`${Math.round(d.freeGb)} GB`, x + pw / 2 + 2, baseY + 30);
      }
    }
  }

  window.ItachiVisuals = { Oculus, CpuMatrix3D, StoragePillars3D };
})();
