// Draws the head with WebGL 2: the half brain, the vessels, the CSF and the glass head, then the glow.

import { ARROW, BRAIN, FINISH, GLASS, MIDLINE, SHRINK, SPEAKER, SPREAD, STREAK, VESSEL } from './shaders.js';
import { DISTANCE, look } from './view.js';

const SIDES = 6;            // of a vessel
const SPACING = 110;        // one streak for so many millimetres of path
const CLOSER = 65;          // and in the ventricles
const EXTRA = 130;          // and one more for so many, where the sound brings in more CSF
const FURTHER = 80;         // which then comes from so many millimetres before the start of a path
const WIDEN = 1.75;         // vessels are drawn wider than life, so that they can be seen
const PULSE = 0.38;         // and swell and shrink by this much
const LEVELS = 5;           // of the glow, each half the size of the one before
const GLOW = 0.16;

// Arrows on the midline, as y and z: up the canal behind the cord and in front of it, out of the fourth
// ventricle, and behind the cerebellum. Each has its place and swing on the path in mm, and its size.
const BEHIND_CORD = [[-64.8, -124], [-62.9, -106], [-61.5, -94], [-59.3, -82], [-57, -72], [-54, -65], [-50.5, -59], [-48, -53]];
const BEFORE_CORD = [[-49.4, -122], [-46.3, -100], [-43.4, -88], [-39.6, -76], [-33, -64.5], [-26.8, -54], [-20, -46.4], [-15.9, -40], [-12.6, -34], [-7.6, -26.5]];
const OUTLET = [[-54, -65], [-50.5, -59], [-48, -53], [-46.3, -47.5], [-44.9, -42], [-43.6, -34], [-43, -30]];
const BACK = [[-62.6, -98], [-61.6, -88], [-60.8, -78], [-61.6, -68], [-64.6, -58.5], [-69.8, -51.8], [-75.4, -46], [-79.9, -40], [-82.2, -33], [-81.8, -25]];
const ARROWS = [[BEHIND_CORD, 34, 9, 1.18], [OUTLET, 21, 5.5, 1], [BEFORE_CORD, 34, 6.5, 1], [BACK, 40, 6, 1]];
const ARROW_STEP = 2.5;     // millimetres between the points of an arrow's path

/** The same "random" numbers on every visit. */
function dice(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Scene {
  /** Throws if this browser cannot draw it. */
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false });
    if (!this.gl) throw new Error('No WebGL 2');
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => {
      this.lost = false;
      this.layers = this.buffers = this.canvasFrame = null; // these went with the old context
      this.compile();
      if (this.anatomy) this.show(this.anatomy);
      if (this.size) this.resize(this.size, this.detail);
    });
    this.compile();
  }

  /** Hands the programs to the browser, which can work on them while the anatomy is on its way. */
  compile() {
    const { gl } = this;
    this.compiling = Object.entries({ BRAIN, MIDLINE, GLASS, VESSEL, STREAK, ARROW, SPEAKER, SHRINK, SPREAD, FINISH }).map(([name, source]) => {
      const program = gl.createProgram();
      const shaders = [[gl.VERTEX_SHADER, source.vertex], [gl.FRAGMENT_SHADER, source.fragment]].map(([type, text]) => {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, text);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
        return shader;
      });
      gl.linkProgram(program);
      return [name, program, shaders];
    });
  }

  /** Waits for the programs, and throws if one of them does not work here. */
  link() {
    const { gl } = this;
    this.programs = {};
    for (const [name, program, shaders] of this.compiling) {
      if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
        throw new Error(`${name}: ${gl.getProgramInfoLog(program)} ${shaders.map((s) => gl.getShaderInfoLog(s)).join(' ')}`);
      }
      const at = {};
      for (let i = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) {
        const { name: uniform, type } = gl.getActiveUniform(program, i);
        at[uniform.replace('[0]', '')] = [gl.getUniformLocation(program, uniform), type]; // lists are called name[0]
      }
      this.programs[name] = { program, at };
    }
  }

  /** Switch to a program and hand it its numbers. */
  use(name, values) {
    const { gl } = this, { program, at } = this.programs[name];
    gl.useProgram(program);
    for (const key in values) {
      if (!at[key]) continue;
      const [place, type] = at[key], value = values[key];
      if (type === gl.FLOAT) value.length ? gl.uniform1fv(place, value) : gl.uniform1f(place, value);
      else if (type === gl.FLOAT_VEC2) gl.uniform2fv(place, value);
      else if (type === gl.FLOAT_VEC3) gl.uniform3fv(place, value);
      else if (type === gl.FLOAT_VEC4) gl.uniform4fv(place, value);
      else if (type === gl.FLOAT_MAT4) gl.uniformMatrix4fv(place, false, value);
      else gl.uniform1i(place, value);
    }
  }

  /** Attributes: [name, data, numbers per vertex, options]. Returns what draw() needs. */
  mesh(program, attributes, index) {
    const { gl } = this, array = gl.createVertexArray();
    gl.bindVertexArray(array);
    for (const [name, data, size, { normalized = false, each = 0, stride = 0, offset = 0 } = {}] of attributes) {
      const place = gl.getAttribLocation(this.programs[program].program, name);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      if (place < 0) continue;
      const type = { Float32Array: gl.FLOAT, Uint16Array: gl.UNSIGNED_SHORT, Uint8Array: gl.UNSIGNED_BYTE, Int8Array: gl.BYTE }[data.constructor.name];
      gl.enableVertexAttribArray(place);
      gl.vertexAttribPointer(place, size, type, normalized, stride, offset);
      gl.vertexAttribDivisor(place, each);
    }
    if (index) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    }
    gl.bindVertexArray(null);
    return { array, count: index?.length, type: index instanceof Uint16Array ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT };
  }

  texture(format, width, height, layout, type, data, filter) {
    const { gl } = this, made = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, made);
    if (data) gl.texImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, layout, type, data);
    else gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
    for (const [name, value] of [
      [gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ]) gl.texParameteri(gl.TEXTURE_2D, name, value);
    return made;
  }

  /** Move the anatomy to the graphics card. */
  show(anatomy) {
    this.anatomy = anatomy;
    if (this.lost) return;
    this.link();
    const { gl } = this, { brain, head, ventricles, edge, vessels, paths, midline } = anatomy;
    const solid = (program, { position, normal, bake, index, lo, step }) => ({
      ...this.mesh(program, [
        ['position', position, 4], ['normal', normal, 4, { normalized: true }], ...(bake ? [['bake', bake, 4, { normalized: true }]] : []),
      ], index),
      uFrom: lo, uStep: step,
    });
    this.brain = solid('BRAIN', brain);
    this.head = solid('GLASS', head);
    this.ventricles = solid('GLASS', ventricles);
    this.edge = solid('GLASS', edge);
    const { centre, around, index } = tubes(vessels);
    this.vessels = this.mesh('VESSEL', [['centre', centre, 4], ['around', around, 4, { normalized: true }]], index);

    this.image = this.texture(gl.RGBA8, midline.width, midline.height, gl.RGBA, gl.UNSIGNED_BYTE, midline.data, gl.LINEAR);
    this.box = midline.box;

    const { places, points: steps } = paths, rows = paths.spans.length;
    const table = new Float32Array((rows + ARROWS.length) * steps * 4);
    for (let i = 0; i < rows * steps; i++) for (let k = 0; k < 3; k++) table[i * 4 + k] = places[i * 3 + k];
    ARROWS.forEach(([points], i) => table.set(even(points, steps, ARROW_STEP), (rows + i) * steps * 4));
    this.paths = this.texture(gl.RGBA32F, steps, rows + ARROWS.length, gl.RGBA, gl.FLOAT, table, gl.NEAREST);

    const drops = streaks(paths);
    this.swaying = { ...this.mesh('STREAK', [['streak', drops.swaying, 4, { each: 1 }]]), drops: drops.swaying.length / 4 };
    this.streaming = { ...this.mesh('STREAK', [['streak', drops.streaming, 4, { each: 1 }]]), drops: drops.streaming.length / 4 };
    const arrows = Float32Array.from(ARROWS.flatMap(([, place, swing, size], i) => [rows + i, place / ARROW_STEP, swing / ARROW_STEP, size]));
    this.arrows = { ...this.mesh('ARROW', [['arrow', arrows, 4, { each: 1 }]]), drops: ARROWS.length };
    this.ready = true;
  }

  /** size: width, height and dpr of the page. detail below 1 draws fewer pixels, for slow devices. */
  resize(size, detail = 1) {
    Object.assign(this, { size, detail });
    const { gl, canvas } = this;
    if (this.lost) return;
    // Beyond about two million pixels the picture gets slower, not better.
    const scale = Math.min(size.dpr, 2, Math.sqrt(2.3e6 / (size.width * size.height))) * detail;
    const width = (canvas.width = Math.max(1, Math.round(size.width * scale)));
    const height = (canvas.height = Math.max(1, Math.round(size.height * scale)));
    this.scale = width / size.width;

    for (const { frame, texture } of this.layers ?? []) { gl.deleteFramebuffer(frame); gl.deleteTexture(texture); }
    if (this.canvasFrame) gl.deleteFramebuffer(this.canvasFrame);
    for (const buffer of this.buffers ?? []) gl.deleteRenderbuffer(buffer);

    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
    this.canvasFrame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.canvasFrame);
    this.buffers = [[gl.SRGB8_ALPHA8, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].map(([format, place]) => {
      const buffer = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, place, gl.RENDERBUFFER, buffer);
      return buffer;
    });
    // The finished picture, then ever smaller copies of its bright parts for the glow.
    this.layers = Array.from({ length: LEVELS + 1 }, (_, i) => {
      const w = Math.max(1, Math.ceil(width / 2 ** i)), h = Math.max(1, Math.ceil(height / 2 ** i));
      const texture = this.texture(gl.SRGB8_ALPHA8, w, h, 0, 0, null, gl.LINEAR), frame = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      return { frame, texture, w, h };
    });
  }

  /**
   * turn: yaw and pitch. place: from compose(). moment: blood and csf (0 to 1), sway and speed of the CSF
   * (-1 to 1), stream and pace of the one-way flow, and the slow waves on their way, or light that is even all
   * over the cortex. show fades everything in.
   */
  draw(turn, place, moment) {
    const { gl, canvas } = this;
    if (this.lost || !this.ready || !this.layers) return;
    this.last = [turn, place, moment];
    const { blood, csf, sway, speed, stream, pace, waves, even, sounding, since, calm, show } = moment;
    const { matrix, eye, key, rim } = look(turn, this.size, place);
    const shared = {
      uView: matrix, uEye: eye, uKey: key, uRim: rim, uBlood: blood, uCsf: csf, uShow: show,
      uImage: 0, uPaths: 0, uCanvas: [canvas.width, canvas.height], uPixels: place.scale * this.scale,
      uSway: sway, uSpeed: speed, uStream: stream, uPace: pace, uSteps: 1 / ARROW_STEP,
      uSounding: sounding, uSince: since, uRun: calm ? 0 : 1,
    };
    const solid = (mesh) => { gl.bindVertexArray(mesh.array); gl.drawElements(gl.TRIANGLES, mesh.count, mesh.type, 0); };
    const layer = (part, depth) => {
      this.use('MIDLINE', { ...shared, uBox: this.box, uPart: part, uDepth: depth });
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    const ribbons = (mesh, corners) => { gl.bindVertexArray(mesh.array); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, corners, mesh.drops); };

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.canvasFrame);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);

    // What covers, then what shines.
    this.use('BRAIN', { ...shared, ...this.brain, uWaves: waves.places, uLit: waves.strengths, uEven: even });
    solid(this.brain);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindTexture(gl.TEXTURE_2D, this.image);
    gl.depthMask(false);
    layer(0, 5.2);
    gl.depthMask(true);
    this.use('VESSEL', { ...shared, uSwell: WIDEN * (1 + PULSE * (2 * blood - 1)) });
    solid(this.vessels);
    layer(1, -0.3);
    gl.depthMask(false);
    layer(2, -0.5);

    gl.disable(gl.DEPTH_TEST);
    this.use('GLASS', { ...shared, ...this.ventricles, uPart: 1, uSide: 1 });
    solid(this.ventricles);
    gl.bindTexture(gl.TEXTURE_2D, this.paths);
    this.use('STREAK', { ...shared, uOneWay: 1 });
    ribbons(this.streaming, 24);
    gl.enable(gl.DEPTH_TEST);
    this.use('STREAK', { ...shared, uOneWay: 0 });
    ribbons(this.swaying, 24);
    for (const side of eye[0] > -0.75 * DISTANCE ? [1, -1] : [1]) { // the left half as glass, unless it is in the way
      this.use('GLASS', { ...shared, ...this.edge, uPart: 2, uSide: side });
      solid(this.edge);
    }
    this.use('GLASS', { ...shared, ...this.head, uPart: 0, uSide: 1 });
    solid(this.head);
    this.use('ARROW', shared);
    ribbons(this.arrows, 24);

    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
    for (const side of sounding ? [-1, 1] : []) {
      this.use('SPEAKER', { ...shared, uSide: side });
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    this.finish();
  }

  /**
   * Called when frames take too long. A browser also slows down pages that nobody is watching, so time the
   * drawing itself. If it fills much of each frame, draw fewer pixels. Returns false if that is not enough.
   */
  ease(frameMs) {
    const { gl } = this;
    if (this.lost || !this.last) return true;
    let cost = Infinity;
    for (let i = 0; i < 3; i++) { // the quickest of three, in case something else is keeping the card busy
      const from = performance.now();
      this.draw(...this.last);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); // waits for the card to finish
      cost = Math.min(cost, performance.now() - from);
    }
    if (cost < 10 || cost < 0.4 * frameMs) return true;
    if (this.detail > 0.4) { this.resize(this.size, this.detail * 0.72); return true; }
    return cost < 90;
  }

  /** From the drawing to the screen, with a glow around whatever is bright. */
  finish() {
    const { gl, canvas, layers } = this, [picture, ...glow] = layers;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.canvasFrame);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, picture.frame);
    gl.blitFramebuffer(0, 0, picture.w, picture.h, 0, 0, picture.w, picture.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);

    const pass = (program, from, to, values = {}) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, to?.frame ?? null);
      gl.viewport(0, 0, to?.w ?? canvas.width, to?.h ?? canvas.height);
      gl.bindTexture(gl.TEXTURE_2D, from.texture);
      this.use(program, { uPicture: 0, uTexel: [1 / from.w, 1 / from.h], ...values });
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    gl.disable(gl.BLEND);
    glow.forEach((level, i) => pass('SHRINK', layers[i], level, { uFirst: i === 0 ? 1 : 0 }));
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = glow.length - 1; i > 0; i--) pass('SPREAD', glow[i], glow[i - 1]);
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, glow[0].texture);
    gl.activeTexture(gl.TEXTURE0);
    pass('FINISH', picture, null, { uGlow: 1, uGlowing: GLOW });
  }
}

/** Vessels as tubes: a ring of corners around every point of their centre lines. */
function tubes({ places, radii, counts, flags }) {
  const total = radii.length;
  const centre = new Float32Array(total * SIDES * 4), around = new Int8Array(total * SIDES * 4), index = [];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
  let first = 0;
  counts.forEach((count, chain) => {
    const at = (i) => places.subarray((first + i) * 3, (first + i) * 3 + 3);
    const [start, end, vein] = [1, 2, 4].map((bit) => (flags[chain] & bit) > 0);
    let side = null;
    for (let i = 0; i < count; i++) {
      const along = unit(sub(at(Math.min(i + 1, count - 1)), at(Math.max(i - 1, 0))));
      side ??= Math.abs(along[2]) < 0.8 ? [0, 0, 1] : [1, 0, 0];
      const other = unit(cross(along, side)); // carried along from ring to ring, so the tube does not twist
      side = cross(other, along);
      // Loose ends run out in a point.
      const tip = Math.min(1, start ? (i + 0.15) / 3 : 1, end ? (count - 1 - i + 0.15) / 3 : 1);
      const radius = (radii[first + i] / 255) * 2 * Math.sqrt(tip);
      for (let k = 0; k < SIDES; k++) {
        const n = (first + i) * SIDES + k, angle = (2 * Math.PI * k) / SIDES, c = Math.cos(angle), s = Math.sin(angle);
        centre.set([...at(i), radius], n * 4);
        around.set([...side.map((v, j) => Math.round((v * c + other[j] * s) * 127)), vein ? 127 : 0], n * 4);
        if (i === count - 1) continue;
        const m = (first + i) * SIDES + ((k + 1) % SIDES);
        index.push(n, m, n + SIDES, m, m + SIDES, n + SIDES);
      }
    }
    first += count;
  });
  return { centre, around, index: total * SIDES < 65536 ? Uint16Array.from(index) : Uint32Array.from(index) };
}

/** A path through a few points of the midline, with a point every `step` millimetres. */
function even(points, steps, step) {
  const far = [0];
  points.forEach((p, i) => { if (i) far.push(far[i - 1] + Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1])); });
  const out = new Float32Array(steps * 4);
  for (let i = 0; i < steps; i++) {
    let k = far.findIndex((d) => d > i * step);
    k = k < 1 ? points.length - 1 : k; // past the end the path goes straight on
    const f = (i * step - far[k - 1]) / (far[k] - far[k - 1]);
    out.set([0, ...[0, 1].map((j) => points[k - 1][j] + f * (points[k][j] - points[k - 1][j]))], i * 4);
  }
  return out;
}

/** Where the streaks start: path, place on it, steps per millimetre, brightness (below 0: only with the sound). */
function streaks({ places, spans, points: steps, split }) {
  const random = dice(5), swaying = [], streaming = [];
  for (let row = 0; row < spans.length; row++) {
    const far = [0];
    for (let i = 1; i < steps; i++) {
      const a = (row * steps + i) * 3;
      far.push(far[i - 1] + Math.hypot(places[a] - places[a - 3], places[a + 1] - places[a - 2], places[a + 2] - places[a - 1]));
    }
    const length = far[steps - 1], count = Math.floor(length / (row < split ? SPACING : CLOSER) + random()), start = random();
    for (let i = 0; i < count; i++) {
      const part = (i + start) / count, light = 0.4 + 0.8 * random() ** 1.6, perMm = (steps - 1) / spans[row];
      if (row >= split) { streaming.push(row, part, perMm, light); continue; }
      const k = Math.max(1, far.findIndex((d) => d >= part * length));
      swaying.push(row, k - 1 + (part * length - far[k - 1]) / (far[k] - far[k - 1] || 1), perMm, light);
    }
  }
  for (let row = 0; row < split; row++) {
    const perMm = (steps - 1) / spans[row], light = () => 0.4 + 0.8 * random() ** 1.6;
    for (let mm = -random() * SPACING; mm > -FURTHER; mm -= SPACING) swaying.push(row, mm * perMm, perMm, light());
    for (let mm = random() * EXTRA - FURTHER; mm < spans[row]; mm += EXTRA) swaying.push(row, mm * perMm, perMm, -light());
  }
  return { swaying: Float32Array.from(swaying), streaming: Float32Array.from(streaming) };
}
