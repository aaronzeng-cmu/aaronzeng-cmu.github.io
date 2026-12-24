// The scene behind the trace: a night sea whose front edge is the slow wave under the EEG line.
// The wave is extended straight back to the horizon, so its shape is never altered.
// It takes shape a moment after it has passed, because that is when the slow wave can be told from the
// rest, and because it would give the peak away. Without WebGL 2, or on a very slow device, a plain
// gradient takes its place.

export const MAX_MARKS = 6;

const SHARED = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform int uPart;         // 0: sky and the dark ahead, 1: water, 2: the cut face under the line
uniform vec2 uSize;        // stage size, CSS pixels
uniform float uNow;        // time at the now line, seconds
uniform vec4 uAxes;        // now x, pixels per second, baseline y, pixels per uV
uniform vec3 uBounds;      // horizon y, highest crest y, lowest trough y
const float EYE = 620.0;   // distance from the eye to the front edge, pixels
const vec2 FORMS = vec2(0.10, 0.50); // the sea takes shape this long after "now", seconds
`;

// The water and the cut face are ribbons: two corners for every sample of the wave.
const VERTEX = `${SHARED}
in float corner;           // 0, 1, 2 and so on
uniform sampler2D uWave;   // r: height in uV, g: slope in uV per second
uniform vec3 uSpan;        // first time, samples per second, sample count
out vec2 vAt;              // place on the water: along the trace, then back from it, pixels
out vec2 vWave;            // height and slope there
const float FAR = 4000.0;

void main() {
  int i = int(corner) >> 1;
  bool second = (int(corner) & 1) == 1;
  if (uPart == 0) {                    // one triangle that covers the whole stage
    gl_Position = vec4(second ? 3.0 : -1.0, i == 1 ? 3.0 : -1.0, 0.0, 1.0);
    return;
  }
  float t = min(uSpan.x + float(i) / uSpan.y, uNow);
  vWave = texture(uWave, vec2(((t - uSpan.x) * uSpan.y + 0.5) / uSpan.z, 0.5)).rg;
  float x = uAxes.x + (t - uNow) * uAxes.y;
  if (i == 0) x -= 60000.0;            // before the first sample the sea lies flat
  float y = uAxes.z - vWave.r * uAxes.w;
  float k = 1.0;                       // distance from the eye, in units of EYE
  if (second) { if (uPart == 1) k = FAR; else y = uSize.y + 4.0; }
  vAt = vec2(x, (k - 1.0) * EYE);
  // Straight lines back from the trace all meet on the horizon above the now line.
  vec2 p = vec2(uAxes.x, uBounds.x) * (k - 1.0) + vec2(x, y);
  gl_Position = vec4(p.x / uSize.x * 2.0 - k, k - p.y / uSize.y * 2.0, 0.999 * ((FAR + 1.0) * k - 2.0 * FAR) / (FAR - 1.0), k);
}`;

const FRAGMENT = `${SHARED}
uniform float uScale;      // canvas pixels per CSS pixel
uniform vec4 uRings[${MAX_MARKS}]; // time of the tap, its height on the stage, its age in seconds, strength
uniform vec2 uLit[${MAX_MARKS}];   // time of a peak that was hit, glow
uniform float uLight;      // 1 while playing, lower behind text
uniform float uDrift;      // slow clock for the ripples
in vec2 vAt;
in vec2 vWave;
out vec4 color;

const vec3 PINK = vec3(0.886, 0.553, 0.588);
const vec3 ROSE = vec3(0.640, 0.330, 0.385);
const vec3 GOLD = vec3(1.000, 0.790, 0.390);
const vec3 EMBER = vec3(0.440, 0.215, 0.120);
const vec3 HAZE = vec3(0.070, 0.180, 0.206);
const vec3 DEEP = vec3(0.016, 0.052, 0.070);

float hash(vec2 p) { // Dave Hoskins, "Hash without Sine"
  vec3 q = fract(p.xyx * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

vec3 skyColor(float lift) {
  return mix(HAZE, vec3(0.018, 0.044, 0.068), smoothstep(0.0, 0.75, lift));
}

float stars(vec2 p) {
  vec2 cell = floor(p / 27.0), at = fract(p / 27.0);
  vec2 d = (at - 0.2 - 0.6 * vec2(hash(cell + 11.0), hash(cell + 29.0))) * 27.0;
  return step(0.7, hash(cell)) * (0.25 + 0.75 * hash(cell + 3.0)) * exp(-dot(d, d) / 0.7);
}

vec3 sky(vec2 p) {
  float lift = 1.0 - p.y / uBounds.x;
  vec3 c = skyColor(lift * 0.9);
  c += vec3(0.50, 0.60, 0.64) * stars(p) * smoothstep(0.2, 0.85, lift) * 0.8;
  vec2 d = (p - vec2(uAxes.x, uBounds.x)) / uSize.y;
  return mix(c, ROSE, 0.85 * exp(-length(d * vec2(1.15, 2.9)) * 4.4));
}

// The dark ahead of "now", where the wave has not happened yet.
vec3 unknown(float y) {
  float down = (y - uBounds.x) / (uSize.y - uBounds.x);
  return mix(HAZE * 0.6, DEEP, smoothstep(0.0, 0.6, down));
}

float xAt(float t) { return uAxes.x + (t - uNow) * uAxes.y; }

// What the sound does: a sphere spreading from where the tap landed, seen where it meets the sea.
float rings(vec3 at) {
  float sum = 0.0;
  for (int i = 0; i < ${MAX_MARKS}; i++) {
    vec4 r = uRings[i];
    if (r.w <= 0.0) continue;
    float d = length(at - vec3(xAt(r.x), r.y, 0.0));
    float reach = 12.0 + r.z * (120.0 + 1.1 * uAxes.y), width = 2.2 + r.z * 9.0;
    float a = 0.0;
    for (int k = 0; k < 3; k++) {
      float q = (d - reach * (1.0 - 0.27 * float(k))) / width;
      a += exp(-q * q) * (1.0 - 0.28 * float(k));
    }
    sum += a * r.w * exp(-r.z * 2.0);
  }
  return min(sum, 1.0);
}

// A wave that was hit stays lit all the way to the horizon. The width is in seconds.
float lit(float x, float width) {
  float sum = 0.0;
  for (int i = 0; i < ${MAX_MARKS}; i++) {
    float q = (x - xAt(uLit[i].x)) / (width * uAxes.y);
    sum += uLit[i].y * exp(-q * q);
  }
  return min(sum, 1.0);
}

// Gold straight over teal turns olive, so light warms the water first and then brightens it.
vec3 glow(vec3 c, float warm, float bright) {
  return mix(mix(c, EMBER, clamp(warm, 0.0, 1.0)), GOLD, clamp(bright, 0.0, 1.0));
}

vec3 water(vec2 p) {
  float x = vAt.x, z = vAt.y, across = p.x - uAxes.x, k = 1.0 + z / EYE;
  float height = vWave.r * uAxes.w, slope = vWave.g * uAxes.w / uAxes.y;

  // Fine swell running along each wave, gone before it gets too fine to draw.
  float calm = exp(-z / 700.0);
  float a = z * 0.021 - uDrift * 0.9 + x * 0.004, b = z * 0.034 + uDrift * 0.6 - x * 0.007;
  vec3 normal = normalize(vec3(-slope * 0.62, 1.0, -(0.030 * cos(a) + 0.022 * cos(b)) * calm));

  vec3 toEye = normalize(vec3(-across * k, uAxes.z - uBounds.x - height, -(EYE + z)));
  vec3 bounce = reflect(-toEye, normal);
  float mirror = 0.04 + 0.96 * pow(1.0 - max(dot(normal, toEye), 0.0), 5.0);

  float rise = height / (uAxes.z - uBounds.y); // 1 at the highest crest
  vec3 body = mix(vec3(0.012, 0.066, 0.086), vec3(0.036, 0.335, 0.368), smoothstep(-1.1, 1.0, rise));
  vec3 c = mix(body, skyColor(max(bounce.y, 0.0)) * 1.2, mirror);
  // The light on the horizon lays a path on the water, straight down to the now line.
  float toGlow = max(dot(bounce, normalize(vec3(0.0, 0.10, 1.0))), 0.0);
  c = mix(c, ROSE * 1.2, clamp(0.36 * pow(toGlow, 8.0) + 0.50 * pow(toGlow, 60.0), 0.0, 0.8));
  c = mix(c, HAZE, 1.0 - exp(-z / 3000.0));
  c += PINK * 0.22 * exp(-z / 34.0);

  float far = exp(-z / 5200.0), ring = rings(vec3(x, uAxes.z - height, z)) * exp(-z / 1500.0);
  c = glow(c, 0.85 * lit(x, 0.165) * far, 0.92 * lit(x, 0.062) * far);
  c = glow(c, 0.75 * ring, 0.85 * ring);

  // The surface comes into being at the now line.
  return mix(unknown(p.y), c, smoothstep(FORMS.x, FORMS.y, -across * mix(1.0, k, 0.3) / uAxes.y));
}

vec3 cut(vec2 p) {
  float d = p.y - (uAxes.z - vWave.r * uAxes.w);
  vec3 c = mix(vec3(0.024, 0.186, 0.210), DEEP, smoothstep(uBounds.y, uBounds.z + 0.16 * uSize.y, p.y));
  c += PINK * (0.34 * exp(-d / 11.0) + 0.12 * exp(-d / 60.0));
  float fall = exp(-d / 90.0), ring = rings(vec3(p, 0.0)) * exp(-d / 500.0);
  c = glow(c, 0.70 * lit(p.x, 0.165) * fall, 0.42 * lit(p.x, 0.072) * fall * fall);
  c = glow(c, 0.75 * ring, 0.80 * ring);
  return mix(unknown(p.y), c, smoothstep(FORMS.x, FORMS.y, (uAxes.x - p.x) / uAxes.y));
}

void main() {
  vec2 p = vec2(gl_FragCoord.x / uScale, uSize.y - gl_FragCoord.y / uScale);
  vec3 c;
  if (uPart == 1) c = water(p);
  else if (uPart == 2) c = cut(p);
  else if (p.y < uBounds.x) c = sky(p);
  else c = p.x < uAxes.x && p.y < uBounds.x + 2.0 ? HAZE : unknown(p.y); // no dark seam where the water ends

  // Soften the horizon, let the past sink into the dark, then dither to avoid banding.
  c = mix(c, HAZE, 0.5 * exp(-abs(p.y - uBounds.x) / 4.0) * (1.0 - 0.6 * exp(-abs(p.x - uAxes.x) / 160.0)));
  c *= mix(0.5, 1.0, smoothstep(-0.05, 0.62, p.x / uAxes.x));
  c = mix(DEEP, c, uLight);
  c += (hash(gl_FragCoord.xy + fract(uDrift) * 61.0) - 0.5) / 160.0;
  color = vec4(c, 1.0);
}`;

const TEXTURE_RATE = 50; // the slow wave is smooth, so 50 samples per second are plenty

export class Sea {
  detail = 1;

  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', { alpha: false, antialias: true, depth: true });
    if (this.gl && !this.build()) this.gl = null;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => {
      this.lost = !this.build();
      if (this.round) this.show(this.round);
    });
    canvas.classList.toggle('plain', !this.gl);
  }

  build() {
    const { gl } = this;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        console.warn('Scene shader did not compile:', gl.getShaderInfoLog(shader));
        return false;
      }
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      if (!gl.isContextLost()) console.warn('Scene shader did not link:', gl.getProgramInfoLog(program));
      return false;
    }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    const corner = gl.getAttribLocation(program, 'corner');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 1, gl.FLOAT, false, 0, 0);

    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [name, value] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ]) gl.texParameteri(gl.TEXTURE_2D, name, value);

    this.at = Object.fromEntries(['uPart', 'uSize', 'uScale', 'uSpan', 'uNow', 'uAxes', 'uBounds', 'uRings', 'uLit', 'uLight', 'uDrift']
      .map((name) => [name, gl.getUniformLocation(program, name)]));
    return true;
  }

  /** Load the slow wave of a round. The faster activity is left to the trace. */
  show(round) {
    this.round = round;
    const { gl } = this;
    if (!gl || this.lost) return;
    const stride = round.fs / TEXTURE_RATE;
    const count = Math.floor((round.n - 2) / stride);
    const data = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const j = Math.max(1, i * stride);
      data[i * 4] = round.slow[j];
      data[i * 4 + 1] = (round.slow[j + 1] - round.slow[j - 1]) * round.fs / 2;
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, count, 1, 0, gl.RGBA, gl.FLOAT, data);
    gl.uniform3f(this.at.uSpan, round.t0, TEXTURE_RATE, count);
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from({ length: count * 2 }, (_, i) => i), gl.STATIC_DRAW);
    this.count = count;
  }

  /**
   * Called when frames take too long. A browser also slows down pages that nobody is watching, so
   * time the drawing itself. If it fills much of each frame, draw fewer pixels of the sea, or give it up.
   */
  ease(frameMs) {
    const { gl } = this;
    if (!gl || this.lost || !this.last) return;
    let cost = Infinity;
    for (let i = 0; i < 3; i++) { // the quickest of three, in case something else is keeping the card busy
      const from = performance.now();
      this.draw(...this.last);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); // waits for the card to finish
      cost = Math.min(cost, performance.now() - from);
    }
    if (cost < 8 || cost < 0.4 * frameMs) return;
    if (cost > 100 || (this.detail < 0.5 && cost > 25)) {
      const plain = this.canvas.cloneNode();
      plain.className = 'plain';
      this.canvas.replaceWith(plain);
      this.canvas = plain;
      this.gl = null;
    } else if (this.detail > 0.5) {
      this.detail *= 0.7;
      this.resize(this.last[0]);
    }
  }

  resize(view) {
    // The sea is soft, so it does not need every pixel of a dense screen.
    const scale = Math.min(view.dpr, view.width * view.height > 1.1e6 ? 1.25 : 1.75) * this.detail;
    this.scale = scale;
    this.canvas.width = Math.round(view.width * scale);
    this.canvas.height = Math.round(view.height * scale);
  }

  draw(view, scene) {
    const { gl, at } = this;
    if (!gl || this.lost || !this.round) return;
    this.last = [view, scene];
    const { now, light, drift, rings, lit } = scene;
    const pad = (list, size) => {
      const out = new Float32Array(MAX_MARKS * size);
      list.slice(-MAX_MARKS).forEach((item, i) => out.set(item, i * size));
      return out;
    };
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.uniform2f(at.uSize, view.width, view.height);
    gl.uniform1f(at.uScale, this.scale);
    gl.uniform1f(at.uNow, now);
    gl.uniform4f(at.uAxes, view.nowX, view.pxPerS, view.baseY, view.pxPerUv);
    gl.uniform3f(at.uBounds, view.horizonY, view.crestY, view.troughY);
    gl.uniform4fv(at.uRings, pad(rings, 4));
    gl.uniform2fv(at.uLit, pad(lit, 2));
    gl.uniform1f(at.uLight, light);
    gl.uniform1f(at.uDrift, drift % 1000);

    // Sky first, then the water with nearer waves hiding those behind, then the cut face in front.
    const corners = 2 * Math.min(this.count, Math.ceil((now - this.round.t0) * TEXTURE_RATE) + 1);
    gl.disable(gl.DEPTH_TEST);
    gl.uniform1i(at.uPart, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.uniform1i(at.uPart, 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, corners);
    gl.disable(gl.DEPTH_TEST);
    gl.uniform1i(at.uPart, 2);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, corners);
  }
}
