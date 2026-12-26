// Turning the head: finger, mouse or arrow keys, with a little glide after letting go.

const LOWEST = -0.6, HIGHEST = 0.95; // how far the head tips, radians
const FASTEST = 3;                   // radians per second after letting go, so that a flick does not spin it round
const KEYS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

export class Turn {
  /** yaw 0 looks at the left side of the head; positive turns the face towards the viewer. */
  constructor(target, { yaw = 0, pitch = 0, calm = false, onTouch = () => {} }) {
    Object.assign(this, { yaw, pitch, calm, vy: 0, vp: 0, reach: 200 });
    this.held = new Set();
    let last = null;
    const { signal } = (this.off = new AbortController());
    const on = (type, listener) => target.addEventListener(type, listener, { signal });
    on('pointerdown', (e) => {
      if (e.button || (last && last.id !== e.pointerId)) return; // one finger at a time
      last = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp };
      this.vy = this.vp = 0;
      this.dragging = true;
      target.setPointerCapture(e.pointerId);
      onTouch();
    });
    on('pointermove', (e) => {
      if (e.pointerId !== last?.id) return;
      if (e.pointerType === 'mouse' && !e.buttons) return drop(e); // let go where the page could not see it
      // The surface nearest the viewer follows the finger.
      const dy = (e.clientX - last.x) / this.reach, dp = (e.clientY - last.y) / this.reach;
      const dt = Math.max(e.timeStamp - last.at, 1) / 1000;
      this.move(dy, dp);
      const k = Math.min(1, dt / 0.05);
      this.vy += (dy / dt - this.vy) * k;
      this.vp += (dp / dt - this.vp) * k;
      last = { id: last.id, x: e.clientX, y: e.clientY, at: e.timeStamp };
    });
    const drop = (e) => {
      if (e.pointerId !== last?.id) return;
      const most = e.timeStamp - last.at > 80 || this.calm ? 0 : FASTEST; // no glide if held still before letting go
      this.vy = Math.min(most, Math.max(-most, this.vy));
      this.vp = Math.min(most, Math.max(-most, this.vp));
      last = null;
      this.dragging = false;
    };
    // Not on lostpointercapture: a browser can take the capture away while the button is still down.
    for (const type of ['pointerup', 'pointercancel']) on(type, drop);
    addEventListener('keydown', (e) => {
      if (!KEYS[e.key] || e.ctrlKey || e.metaKey || e.altKey || ['range', 'radio'].includes(e.target.type) || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      if (this.calm) this.move(KEYS[e.key][0] * 0.2, KEYS[e.key][1] * 0.12);
      else this.held.add(e.key);
      onTouch();
    }, { signal });
    addEventListener('keyup', (e) => this.held.delete(e.key), { signal });
    addEventListener('blur', () => this.held.clear(), { signal });
  }

  move(dy, dp) {
    this.yaw += dy;
    this.pitch = Math.min(HIGHEST, Math.max(LOWEST, this.pitch + dp));
  }

  /** Advance by dt seconds. Returns true while the head is turning. */
  step(dt) {
    if (this.dragging) return true;
    let y = 0, p = 0;
    for (const key of this.held) { y += KEYS[key][0]; p += KEYS[key][1]; }
    const ease = 1 - Math.exp(-dt / (this.held.size ? 0.12 : 0.38));
    this.vy += (y * 1.5 - this.vy) * ease;
    this.vp += (p * 0.9 - this.vp) * ease;
    this.move(this.vy * dt, this.vp * dt);
    return Math.hypot(this.vy, this.vp) > 0.002;
  }
}
