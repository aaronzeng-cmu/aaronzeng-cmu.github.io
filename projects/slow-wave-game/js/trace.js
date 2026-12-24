// The EEG line itself, the light at "now", and the marks for each tap and the sound that follows it.
import { sampleAt } from './waves.js';
import { CATCH_MS, LAG_MS } from './scoring.js';

const TAU = 2 * Math.PI;

/** Where everything sits on the stage. Both drawing layers share this. `lowered` is 1 behind the opening text. */
export function layout(width, height, dpr, lowered) {
  const narrow = width < 640;
  const pxPerUv = Math.min(height * 0.0041, narrow ? 2.25 : 3.5) * (1 - 0.2 * lowered);
  const baseY = height * (narrow ? 0.6 : 0.61) + lowered * height * 0.1;
  return {
    width, height, dpr, narrow, pxPerUv, baseY,
    nowX: Math.round(width * (narrow ? 0.72 : 0.7)),
    pxPerS: Math.min(290, Math.max(132, width * 0.215)),
    horizonY: height * (narrow ? 0.35 : 0.3) + lowered * height * (narrow ? 0.15 : 0.17),
    crestY: baseY - 50 * pxPerUv, // the slow wave stays between these two
    troughY: baseY + 58 * pxPerUv,
  };
}

export class Trace {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
  }

  resize(view) {
    this.scale = Math.min(view.dpr, 2.5);
    this.canvas.width = Math.round(view.width * this.scale);
    this.canvas.height = Math.round(view.height * this.scale);
  }

  draw(view, { round, now, light, taps, turned, guided }) {
    const { ctx, scale } = this;
    const { width, height, nowX, pxPerS, baseY, pxPerUv } = view;
    const xAt = (t) => nowX + (t - now) * pxPerS;
    const yAt = (t) => baseY - sampleAt(round, round.trace, t) * pxPerUv;
    const slowAt = (t) => baseY - sampleAt(round, round.slow, t) * pxPerUv;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.lineJoin = ctx.lineCap = 'round';

    if (guided.length) this.guide(guided, view, now, light, xAt, slowAt);

    // The line, brightest where it is newest.
    const fade = ctx.createLinearGradient(0, 0, nowX, 0);
    const pink = (a) => `rgba(242, 160, 168, ${a * light})`;
    fade.addColorStop(0, pink(0.16));
    fade.addColorStop(0.55, pink(0.78));
    fade.addColorStop(1, pink(1));
    const path = new Path2D();
    const step = Math.min(1.5, pxPerS / 170); // fine enough for the fastest activity
    for (let x = nowX; x > -6; x -= step) path.lineTo(x, yAt(now + (x - nowX) / pxPerS));
    ctx.strokeStyle = fade;
    for (const [lineWidth, alpha] of [[7, 0.12], [4.4, 0.18], [2.2, 1]]) {
      ctx.globalAlpha = alpha;
      ctx.lineWidth = lineWidth;
      ctx.stroke(path);
    }
    ctx.globalAlpha = light;

    // Once a wave has visibly turned: a tick at its peak, on a bar as wide as a catch.
    const barY = (wave) => baseY - wave.topUv * pxPerUv - 14;
    ctx.lineWidth = 1.5;
    for (const wave of turned) {
      const x = xAt(wave.peak), y = barY(wave), half = (CATCH_MS / 1000) * pxPerS;
      if (x < -half) continue;
      ctx.strokeStyle = 'rgba(255, 226, 228, 0.42)';
      ctx.beginPath();
      ctx.moveTo(x - half, y);
      ctx.lineTo(x + half, y);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 236, 238, 0.95)';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y - 9);
      ctx.stroke();
    }

    for (const tap of taps) this.mark(tap, now, xAt, yAt, barY);

    // The light at "now".
    const y = yAt(now);
    const halo = ctx.createRadialGradient(nowX, y, 0, nowX, y, 40);
    halo.addColorStop(0, 'rgba(255, 220, 222, 0.62)');
    halo.addColorStop(0.28, 'rgba(242, 160, 168, 0.26)');
    halo.addColorStop(1, 'rgba(242, 160, 168, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(nowX, y, 40, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#fff3f1';
    ctx.beginPath();
    ctx.arc(nowX, y, 6.5, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  /** Practice only: the wave still to come, and the stretch of it where a tap catches the peak. */
  guide(waves, { width, nowX, pxPerS }, now, light, xAt, yAt) {
    const { ctx } = this;
    const along = (from, to) => {
      ctx.beginPath();
      for (let t = from; t < to; t += 0.02) ctx.lineTo(xAt(t), yAt(t));
      ctx.lineTo(xAt(to), yAt(to));
    };
    const from = Math.max(now, waves[0].start), to = Math.min(now + (width + 10 - nowX) / pxPerS, waves.at(-1).end);
    if (to > from) {
      along(from, to);
      ctx.strokeStyle = `rgba(242, 170, 178, ${0.62 * light})`;
      ctx.lineWidth = 2.4;
      ctx.setLineDash([0.1, 7]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    for (const wave of waves) {
      const last = wave.peak - (LAG_MS - CATCH_MS) / 1000, first = last - (2 * CATCH_MS) / 1000;
      if (xAt(last) < 0 || xAt(first) > width) continue;
      along(first, last);
      ctx.strokeStyle = '#ffd166';
      for (const [lineWidth, alpha] of [[26, 0.13], [16, 0.24]]) {
        ctx.globalAlpha = alpha * light;
        ctx.lineWidth = lineWidth;
        ctx.stroke();
      }
      ctx.globalAlpha = light * Math.min(1, Math.max(0, 1 - (now - first) / 0.12));
      ctx.fillStyle = '#ffd166';
      ctx.font = '600 16px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('tap', xAt((first + last) / 2) - 22, yAt((first + last) / 2) - 18);
    }
    ctx.globalAlpha = 1;
  }

  // An open ring where the tap was, a dot where its sound landed, and how far that was from the peak.
  mark(tap, now, xAt, yAt, barY) {
    const { ctx } = this;
    const x = xAt(tap.tapAt), soundX = xAt(tap.time);
    if (soundX < -200) return;
    ctx.save();
    if (tap.repeat) ctx.globalAlpha *= 0.35;
    const y = yAt(tap.tapAt);
    ctx.fillStyle = '#06151b';
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, TAU);
    ctx.stroke();
    if (now >= tap.time) {
      const soundY = yAt(tap.time);
      if (!tap.repeat && !tap.caught && tap.wave.topUv !== undefined) {
        const level = barY(tap.wave);
        ctx.strokeStyle = 'rgba(255, 209, 102, 0.95)';
        ctx.beginPath();
        ctx.moveTo(xAt(tap.wave.peak), level);
        ctx.lineTo(soundX, level);
        ctx.stroke();
        ctx.save();
        ctx.globalAlpha *= 0.55;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(soundX, level);
        ctx.lineTo(soundX, soundY);
        ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = '#06151b';
      ctx.beginPath();
      ctx.arc(soundX, soundY, 8, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#ffd166';
      ctx.beginPath();
      ctx.arc(soundX, soundY, 5.5, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }
}
