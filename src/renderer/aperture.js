/**
 * High-detail spatial canvas visuals matching the real ITACHI Windows cockpit (Hud.cs + Oculus.cs):
 *  1. Oculus — skippable boot assembly (cues.json timings), real 12-hour/60-minute clock dial
 *              with live hands, multi-layer rotating arcs, specular iris eye, MIT golden 12-spoke
 *              Deep Focus lattice, mouse parallax lean, and live audio reactivity.
 *  2. CpuMatrix3D — glowing 3D isometric per-core load history matrix.
 *  3. StoragePillars3D — glowing 3D isometric drive capacity pillars.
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

  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function easeOut(t) { t = clamp01(t); return 1 - Math.pow(1 - t, 3); }

  class Oculus {
    constructor(canvas) {
      this.canvas = canvas;
      this.mode = 'idle'; // idle | listen | deep | warn | halted
      this.deepFocus = false;
      this.reducedMotion = false;
      this.spin = 0;
      this.t = 0;
      this.bootT = 0; // <0 means booted
      this.goldMix = 0;
      this.micLevel = 0;
      this.leanX = 0;
      this.leanY = 0;
      this.targetLeanX = 0;
      this.targetLeanY = 0;
      this.lastTs = performance.now();
      this.loop = this.loop.bind(this);
      requestAnimationFrame(this.loop);
    }

    setState(mode) { this.mode = mode; }
    setDeepFocus(val) { this.deepFocus = Boolean(val); }
    setReducedMotion(val) {
      this.reducedMotion = Boolean(val);
      if (this.reducedMotion) this.bootT = -1;
    }
    setMicLevel(lvl) { this.micLevel = clamp01(lvl); }
    setLean(nx, ny) {
      this.targetLeanX = Math.max(-1, Math.min(1, nx));
      this.targetLeanY = Math.max(-1, Math.min(1, ny));
    }
    skipBoot() { this.bootT = -1; }

    loop(now) {
      const dt = Math.min(0.05, (now - this.lastTs) / 1000);
      this.lastTs = now;
      this.t += dt;
      if (this.bootT >= 0) {
        this.bootT += dt;
        if (this.bootT >= 2.95) this.bootT = -1;
      }
      const targetGold = this.deepFocus || this.mode === 'deep' ? 1 : 0;
      this.goldMix += (targetGold - this.goldMix) * Math.min(1, dt * 4.5);
      this.leanX += (this.targetLeanX - this.leanX) * Math.min(1, dt * 6);
      this.leanY += (this.targetLeanY - this.leanY) * Math.min(1, dt * 6);
      this.micLevel *= Math.pow(0.08, dt);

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
      const size = Math.max(240, Math.round(Math.min(rect.width || 440, rect.height || 440)));
      const ctx = setupDpr(this.canvas, size, size);
      const cx = size / 2 + this.leanX * 7;
      const cy = size / 2 + this.leanY * 5;
      const R = size * 0.40;
      const g = this.goldMix;
      const bt = this.bootT;
      const booting = bt >= 0;

      // cues.json boot stage eases
      const cageQ = booting ? easeOut((bt - 0.35) / 0.55) : 1;
      const gimbalQ = booting ? easeOut((bt - 0.92) / 0.45) : 1;
      const lensQ = booting ? easeOut((bt - 1.32) / 0.40) : 1;
      const igniteQ = booting ? easeOut((bt - 1.68) / 0.38) : 1;
      const flash = booting && bt >= 1.68 ? Math.exp(-(bt - 1.68) / 0.22) : 0;

      ctx.clearRect(0, 0, size, size);

      const isHalted = this.mode === 'halted';
      const ar = isHalted ? 240 : this._mix(56, 255, g);
      const ag = isHalted ? 101 : this._mix(201, 181, g);
      const ab = isHalted ? 101 : this._mix(255, 58, g);
      const br = isHalted ? 255 : this._mix(182, 255, g);
      const bg = isHalted ? 200 : this._mix(239, 232, g);
      const bb = isHalted ? 200 : this._mix(255, 160, g);

      const accent = (a) => `rgba(${ar},${ag},${ab},${a})`;
      const bright = (a) => `rgba(${br},${bg},${bb},${a})`;

      // Soft ambient halo + ignition flash
      const halo = ctx.createRadialGradient(cx, cy, R * 0.08, cx, cy, R * (1.2 + flash * 0.35));
      halo.addColorStop(0, accent((0.24 + g * 0.12) * igniteQ + flash * 0.5));
      halo.addColorStop(0.55, accent(0.07 * cageQ));
      halo.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, R * (1.2 + flash * 0.35), 0, Math.PI * 2);
      ctx.fill();

      // Real time for clock dial (Hud.cs lines 83-87!)
      const now = new Date();
      const minFrac = (now.getMinutes() + now.getSeconds() / 60) / 60;
      const hrFrac = ((now.getHours() % 12) + minFrac) / 12;

      // 1. Outermost 12-hour dial (144 fine ticks + 12 bold hour marks)
      if (gimbalQ > 0.01) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.globalAlpha = gimbalQ;
        const rScale = 1 + (1 - gimbalQ) * 0.18;
        ctx.scale(rScale, rScale);

        for (let i = 0; i < 144; i++) {
          const ang = (i * Math.PI * 2) / 144 - Math.PI / 2;
          const major = i % 12 === 0;
          const r0 = R * 0.96;
          const r1 = major ? R * 1.045 : R * 1.005;
          ctx.strokeStyle = major ? bright(0.9) : accent(0.38);
          ctx.lineWidth = major ? 2.2 : 1;
          ctx.beginPath();
          ctx.moveTo(Math.cos(ang) * r0, Math.sin(ang) * r0);
          ctx.lineTo(Math.cos(ang) * r1, Math.sin(ang) * r1);
          ctx.stroke();
        }

        // Hour hand marker on outer ring
        const hrAng = hrFrac * Math.PI * 2 - Math.PI / 2;
        ctx.strokeStyle = bright(0.98);
        ctx.shadowColor = accent(0.8);
        ctx.shadowBlur = 8;
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(hrAng) * R * 0.94, Math.sin(hrAng) * R * 0.94);
        ctx.lineTo(Math.cos(hrAng) * R * 1.075, Math.sin(hrAng) * R * 1.075);
        ctx.stroke();
        ctx.shadowBlur = 0;

        // Inner 60-minute ring + live minute progress arc!
        ctx.strokeStyle = accent(0.28);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(0, 0, R * 0.88, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = bright(0.82);
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(0, 0, R * 0.88, -Math.PI / 2, -Math.PI / 2 + minFrac * Math.PI * 2);
        ctx.stroke();

        for (let m = 0; m < 60; m++) {
          const ang = (m * Math.PI * 2) / 60 - Math.PI / 2;
          ctx.strokeStyle = m % 5 === 0 ? accent(0.75) : accent(0.32);
          ctx.lineWidth = m % 5 === 0 ? 1.5 : 1;
          ctx.beginPath();
          ctx.moveTo(Math.cos(ang) * R * 0.83, Math.sin(ang) * R * 0.83);
          ctx.lineTo(Math.cos(ang) * R * 0.865, Math.sin(ang) * R * 0.865);
          ctx.stroke();
        }

        // Minute hand tick
        const minAng = minFrac * Math.PI * 2 - Math.PI / 2;
        ctx.strokeStyle = '#f1f6f9';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(Math.cos(minAng) * R * 0.80, Math.sin(minAng) * R * 0.80);
        ctx.lineTo(Math.cos(minAng) * R * 0.895, Math.sin(minAng) * R * 0.895);
        ctx.stroke();

        ctx.restore();
      }

      // 2. Thin outer ring + 4 cardinal glowing nodes
      ctx.strokeStyle = accent(0.42 * gimbalQ);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.09, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        ctx.fillStyle = bright(0.95 * gimbalQ);
        ctx.beginPath();
        ctx.arc(cx + Math.cos(a) * R * 1.15, cy + Math.sin(a) * R * 1.15, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. Sweeping 3-part cage arcs (animated assembly!)
      if (cageQ > 0.01) {
        const arcs = [
          { r: 0.75, w: 3.4, speed: 0.55, segs: [[0.1, 1.3], [2.2, 3.3], [4.1, 5.2]], alpha: 0.88 },
          { r: 0.67, w: 6.2, speed: -0.35, segs: [[0.4, 1.25], [2.6, 3.7], [4.55, 5.45]], alpha: 0.52 },
          { r: 0.57, w: 2.2, speed: 0.85, segs: [[0.2, 1.9], [2.9, 4.1], [4.8, 5.7]], alpha: 0.78 },
        ];
        for (const a of arcs) {
          ctx.save();
          ctx.translate(cx, cy);
          ctx.globalAlpha = cageQ;
          ctx.scale(1 + (1 - cageQ) * 0.25, 1 + (1 - cageQ) * 0.25);
          ctx.rotate(this.spin * a.speed + (1 - cageQ) * 1.8);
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
      }

      // 4. Deep Focus overlapping orbital ellipses (deep-focus.jpg)
      if (g > 0.04) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.globalAlpha = g * 0.78;
        ctx.strokeStyle = bright(0.84);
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

      // 5. Voice level halo ring when speaking/listening
      if (this.mode === 'listen' || this.micLevel > 0.03) {
        const vr = R * (0.48 + this.micLevel * 0.26);
        ctx.strokeStyle = bright(0.25 + this.micLevel * 0.65);
        ctx.lineWidth = 2 + this.micLevel * 5;
        ctx.beginPath();
        ctx.arc(cx, cy, vr, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 6. Inner mechanical iris housing + lens
      if (lensQ > 0.01) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.globalAlpha = lensQ;
        ctx.fillStyle = '#03080e';
        ctx.beginPath();
        ctx.arc(0, 0, R * 0.44, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = bright(0.82);
        ctx.lineWidth = 2;
        ctx.stroke();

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

        const pulse = (this.reducedMotion ? 0 : Math.sin(this.t * (this.mode === 'listen' ? 6.5 : 2.1)) * 0.012) + this.micLevel * 0.06;
        const irisR = R * (0.33 + pulse) * (0.85 + 0.15 * igniteQ);
        const irisGrad = ctx.createRadialGradient(cx, cy, irisR * 0.1, cx, cy, irisR);
        if (g > 0.5) {
          irisGrad.addColorStop(0, 'rgba(255, 224, 128, 0.94)');
          irisGrad.addColorStop(0.55, 'rgba(218, 146, 22, 0.86)');
          irisGrad.addColorStop(1, 'rgba(84, 42, 4, 0.95)');
        } else {
          irisGrad.addColorStop(0, accent(0.78 * igniteQ));
          irisGrad.addColorStop(0.55, isHalted ? 'rgba(130,22,22,0.72)' : 'rgba(14, 72, 134, 0.86)');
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
          ctx.globalAlpha = (1 - g * 0.7) * igniteQ;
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
          ctx.globalAlpha = g * igniteQ;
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

        // Central pupil + glossy specular lens reflection
        ctx.fillStyle = g > 0.5 ? '#261400' : '#01040a';
        ctx.beginPath();
        ctx.arc(cx, cy, irisR * 0.30, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = bright(0.8 * igniteQ);
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.save();
        ctx.translate(cx - irisR * 0.22, cy - irisR * 0.34);
        ctx.rotate(-0.55);
        ctx.fillStyle = `rgba(255, 255, 255, ${0.86 * igniteQ})`;
        ctx.beginPath();
        ctx.ellipse(0, 0, irisR * 0.28, irisR * 0.14, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        ctx.fillStyle = bright(0.95 * igniteQ);
        ctx.beginPath();
        ctx.arc(cx + irisR * 0.09, cy + irisR * 0.08, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  class CpuMatrix3D {
    constructor(canvas) {
      this.canvas = canvas;
      this.history = [];
      this.maxDepth = 7;
      this.deepFocus = false;
    }
    push(cores = []) {
      const vals = (cores.length ? cores : [0, 0, 0, 0, 0, 0, 0, 0]).slice(0, 12);
      this.history.unshift(vals);
      if (this.history.length > this.maxDepth) this.history.pop();
      this.draw();
    }
    setDeepFocus(val) { this.deepFocus = Boolean(val); this.draw(); }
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

      ctx.strokeStyle = gold ? 'rgba(255,181,58,0.18)' : 'rgba(56,201,255,0.18)';
      ctx.lineWidth = 1;
      for (let c = 0; c <= cols; c++) {
        ctx.beginPath();
        ctx.moveTo(originX + c * dx, originY + c * dy);
        ctx.lineTo(originX + c * dx + rows * dzx, originY + c * dy + rows * dzy);
        ctx.stroke();
      }
      for (let r = 0; r <= rows; r++) {
        ctx.beginPath();
        ctx.moveTo(originX + r * dzx, originY + r * dzy);
        ctx.lineTo(originX + r * dzx + cols * dx, originY + r * dzy + cols * dy);
        ctx.stroke();
      }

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

          ctx.fillStyle = gold ? `rgba(255, 168, 42, ${0.32 * fade + load * 0.35})` : `rgba(38, 185, 255, ${0.32 * fade + load * 0.35})`;
          ctx.fillRect(bx, by - bh, bw, bh);

          ctx.fillStyle = gold ? `rgba(190, 108, 14, ${0.36 * fade})` : `rgba(18, 118, 190, ${0.36 * fade})`;
          ctx.beginPath();
          ctx.moveTo(bx + bw, by - bh);
          ctx.lineTo(bx + bw + bd, by - bh + dzy * 0.62);
          ctx.lineTo(bx + bw + bd, by + dzy * 0.62);
          ctx.lineTo(bx + bw, by);
          ctx.closePath();
          ctx.fill();

          ctx.fillStyle = gold ? `rgba(255, 234, 164, ${0.88 * fade})` : `rgba(186, 240, 255, ${0.88 * fade})`;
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

  class StoragePillars3D {
    constructor(canvas) {
      this.canvas = canvas;
      this.drives = [];
      this.deepFocus = false;
    }
    update(drives = []) { this.drives = drives.slice(0, 6); this.draw(); }
    setDeepFocus(val) { this.deepFocus = Boolean(val); this.draw(); }
    draw() {
      const rect = this.canvas.getBoundingClientRect();
      const w = Math.max(220, Math.round(rect.width || 272));
      const h = Math.max(110, Math.round(rect.height || 142));
      const ctx = setupDpr(this.canvas, w, h);
      ctx.clearRect(0, 0, w, h);

      const list = this.drives.length ? this.drives : [{ label: 'HD', freeGb: 0, usedPct: 0, low: false }];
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

        const grad = ctx.createLinearGradient(0, baseY - fh, 0, baseY);
        if (isWarn) { grad.addColorStop(0, '#ffe394'); grad.addColorStop(1, 'rgba(255, 162, 32, 0.75)'); }
        else { grad.addColorStop(0, '#c2f2ff'); grad.addColorStop(1, 'rgba(32, 178, 255, 0.75)'); }
        ctx.fillStyle = grad;
        ctx.shadowColor = isWarn ? 'rgba(255,181,58,0.65)' : 'rgba(56,201,255,0.65)';
        ctx.shadowBlur = 10;
        ctx.fillRect(x + 2, baseY - fh + 2, pw - 4, fh - 4);
        ctx.shadowBlur = 0;

        ctx.fillStyle = isWarn ? 'rgba(205, 128, 22, 0.55)' : 'rgba(24, 128, 200, 0.55)';
        ctx.beginPath();
        ctx.moveTo(x + pw, baseY - fh);
        ctx.lineTo(x + pw + 6, baseY - fh - 5);
        ctx.lineTo(x + pw + 6, baseY - 5);
        ctx.lineTo(x + pw, baseY);
        ctx.closePath();
        ctx.fill();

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
