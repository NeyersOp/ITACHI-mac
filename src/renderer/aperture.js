/**
 * Real-time mechanical Aperture renderer (9 curved graphite leaves + luminous core).
 * Deep-focus mode draws the MIT-licensed original golden 12-line pattern described in NOTICE.md.
 */
(function () {
  class Aperture {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.mode = 'idle'; // idle | listen | deep | ok | warn | halted
      this.reducedMotion = false;
      this.eyeStyle = 'original';
      this.t = 0;
      this.open = 0.38;
      this.targetOpen = 0.38;
      this.spin = 0;
      this.deepMix = 0;
      this.raf = null;
      this.lastTs = performance.now();
      this._resize();
      this.start();
    }

    _resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const size = 156;
      this.size = size;
      this.canvas.width = size * dpr;
      this.canvas.height = size * dpr;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    setState(mode) {
      this.mode = mode;
      if (mode === 'idle') this.targetOpen = 0.36;
      else if (mode === 'listen') this.targetOpen = 0.62;
      else if (mode === 'deep') this.targetOpen = 0.54;
      else if (mode === 'ok') this.targetOpen = 0.48;
      else if (mode === 'warn' || mode === 'halted') this.targetOpen = 0.24;
    }

    setPrefs({ reducedMotion, eyeStyle }) {
      if (typeof reducedMotion === 'boolean') this.reducedMotion = reducedMotion;
      if (eyeStyle) this.eyeStyle = eyeStyle;
    }

    start() {
      if (this.raf) return;
      const tick = (now) => {
        const dt = Math.min(0.05, (now - this.lastTs) / 1000);
        this.lastTs = now;
        this.t += dt;
        const speed = this.mode === 'deep' ? 1.15 : this.mode === 'listen' ? 0.55 : 0.14;
        if (!this.reducedMotion) this.spin += dt * speed;
        this.open += (this.targetOpen - this.open) * Math.min(1, dt * 6);
        const wantDeep = this.mode === 'deep' && this.eyeStyle === 'original' ? 1 : 0;
        this.deepMix += (wantDeep - this.deepMix) * Math.min(1, dt * 4);
        this.draw();
        this.raf = requestAnimationFrame(tick);
      };
      this.raf = requestAnimationFrame(tick);
    }

    draw() {
      const ctx = this.ctx;
      const s = this.size;
      const cx = s / 2;
      const cy = s / 2;
      const R = s * 0.42;

      ctx.clearRect(0, 0, s, s);

      const accent = this.mode === 'halted'
        ? '#f07b7b'
        : this.mode === 'warn'
        ? '#f5b85c'
        : this.mode === 'ok'
        ? '#79e0a6'
        : this.deepMix > 0.3
        ? '#f5b85c'
        : '#80dbed';

      // Soft ambient halo
      const glow = ctx.createRadialGradient(cx, cy, R * 0.05, cx, cy, R * 1.18);
      glow.addColorStop(0, this.mode === 'halted' ? 'rgba(240,123,123,0.22)' : this.deepMix > 0.3 ? 'rgba(245,184,92,0.20)' : 'rgba(128,219,237,0.18)');
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.18, 0, Math.PI * 2);
      ctx.fill();

      // Outer five-segment mount ring
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-this.spin * 0.25);
      ctx.strokeStyle = 'rgba(169, 176, 181, 0.22)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 5; i++) {
        const a0 = (i * Math.PI * 2) / 5 + 0.08;
        const a1 = ((i + 1) * Math.PI * 2) / 5 - 0.14;
        ctx.beginPath();
        ctx.arc(0, 0, R + 6, a0, a1);
        ctx.stroke();
      }
      ctx.restore();

      // Fine signal ring
      ctx.strokeStyle = accent;
      ctx.globalAlpha = this.mode === 'idle' ? 0.52 : 0.9;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;

      // Dark backing circle
      ctx.fillStyle = '#090d11';
      ctx.beginPath();
      ctx.arc(cx, cy, R - 1, 0, Math.PI * 2);
      ctx.fill();

      // Original MIT-covered gold 12-line deep focus pattern (visible when reasoning)
      if (this.deepMix > 0.02) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-this.spin * 0.9);
        ctx.globalAlpha = this.deepMix * 0.9;
        ctx.strokeStyle = '#f5b85c';
        ctx.lineWidth = 1.6;
        for (let i = 0; i < 12; i++) {
          const a = (i * Math.PI * 2) / 12;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * R * 0.24, Math.sin(a) * R * 0.24);
          ctx.lineTo(Math.cos(a) * R * 0.86, Math.sin(a) * R * 0.86);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 9 curved graphite leaves clipped inside mount
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R - 2, 0, Math.PI * 2);
      ctx.clip();

      ctx.translate(cx, cy);
      ctx.rotate(this.spin * 0.35);

      const pulse = this.reducedMotion ? 0 : Math.sin(this.t * (this.mode === 'listen' ? 6 : 2.1)) * (this.mode === 'listen' ? 0.05 : 0.015);
      const innerR = R * Math.max(0.18, Math.min(0.66, this.open + pulse));

      const blades = 9;
      for (let i = 0; i < blades; i++) {
        const a = (i * Math.PI * 2) / blades;
        const nextA = a + (Math.PI * 2) / blades;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * innerR, Math.sin(a) * innerR);
        ctx.quadraticCurveTo(
          Math.cos(a + 0.52) * R * 0.78,
          Math.sin(a + 0.52) * R * 0.78,
          Math.cos(a + 0.92) * R * 1.08,
          Math.sin(a + 0.92) * R * 1.08,
        );
        ctx.lineTo(Math.cos(nextA + 0.92) * R * 1.08, Math.sin(nextA + 0.92) * R * 1.08);
        ctx.quadraticCurveTo(
          Math.cos(nextA + 0.38) * R * 0.72,
          Math.sin(nextA + 0.38) * R * 0.72,
          Math.cos(nextA) * innerR,
          Math.sin(nextA) * innerR,
        );
        ctx.closePath();

        const shade = 22 + (i % 3) * 8;
        ctx.fillStyle = `rgba(${shade}, ${shade + 14}, ${shade + 24}, ${this.deepMix > 0.2 ? 0.76 : 0.94})`;
        ctx.fill();
        ctx.strokeStyle = this.deepMix > 0.3 ? 'rgba(245, 184, 92, 0.5)' : 'rgba(128, 219, 237, 0.42)';
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }
      ctx.restore();

      // Center luminous core
      const coreR = Math.max(8, R * (0.20 + pulse * 0.4));
      const coreGrad = ctx.createRadialGradient(cx, cy, 1, cx, cy, coreR * 1.7);
      coreGrad.addColorStop(0, '#f1f6f9');
      coreGrad.addColorStop(0.45, accent);
      coreGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR * 1.7, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  window.ItachiAperture = Aperture;
})();
