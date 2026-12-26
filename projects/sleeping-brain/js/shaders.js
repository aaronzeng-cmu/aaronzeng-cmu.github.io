// GLSL for the scene. Places are in millimetres: +x right, +y front, +z up (MNI152).
// Colours are linear light, already multiplied by their alpha: 1 covers, 0 only adds light.
// The last pass turns them into screen colours.

import { AT_ONCE, WIDTH } from './waves.js';

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform mat4 uView;        // head to clip space
uniform vec3 uEye;         // the viewer, in head space
uniform vec3 uKey, uRim;   // directions towards the two lights, fixed to the viewer
uniform float uBlood;      // blood volume, 0 to 1, or below 0 with the sound
uniform float uCsf;        // CSF in the skull, 0 to 1, or above 1 with the sound
uniform float uShow;       // fades the scene in
uniform float uSounding;   // 1 while the sound is switched on
uniform float uSince;      // seconds since the last sound
uniform float uRun;        // 1 if the drawn sound may run into the ear, 0 if all of it lights up at once

const vec3 TEAL = vec3(0.0037, 0.2705, 0.3663);    // #0C8EA3
const vec3 POOL = vec3(0.0060, 0.4564, 0.5647);    // #12B4C6
const vec3 LIGHT = vec3(0.2051, 0.8308, 0.9131);   // #7DEBF5
const vec3 ARTERY = vec3(1.0000, 0.0467, 0.0782);  // #FF3D4F
const vec3 VEIN = vec3(0.5395, 0.0232, 0.0844);    // #C22A52
const vec3 WAVE = vec3(0.3763, 0.2874, 1.0000);    // #A592FF
const vec3 SOUND = vec3(1.0000, 0.6376, 0.1329);   // #FFD166, as in the game

// The neck sinks into the dark below the skull.
float low(float z) { return smoothstep(-138.0, -92.0, z); }
// How brightly something lights up that the sound reaches after so many seconds.
float ping(float after) {
  float t = uSince - after * uRun;
  return t < 0.0 ? 0.0 : uSounding * smoothstep(0.0, 0.04, t) * exp(-t / 0.26);
}
`;

const HASH = `
float hash(vec2 p) { // Dave Hoskins, "Hash without Sine"
  vec3 q = fract(p.xyx * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
`;

const FRAGMENT = `${HEAD}
out vec4 color;
`;

// ---- the right half of the brain, a dark relief lit by the CSF in its folds

export const BRAIN = {
  vertex: `${HEAD}
uniform vec3 uFrom;        // stored whole numbers back to millimetres
uniform float uStep;
in vec3 position;
in vec4 normal;            // and 1 on the cortex, 0 on the cerebellum and the brainstem
in vec4 bake;              // open sky, light from the CSF, depth below the surface, nearness of a vessel
out vec3 vPlace, vNormal;
out vec4 vBake;
out float vCortex;
void main() {
  vPlace = position * uStep + uFrom;
  vNormal = normal.xyz;
  vCortex = normal.w;
  vBake = bake;
  gl_Position = uView * vec4(vPlace, 1.0);
}`,
  fragment: `${FRAGMENT}
uniform vec4 uWaves[${AT_ONCE}];    // slow waves on their way: where each one started and how far it has come
uniform float uLit[${AT_ONCE}];     // and how strong it is
uniform float uEven;       // the same light everywhere, when nothing should travel
in vec3 vPlace, vNormal;
in vec4 vBake;
in float vCortex;
const float WIDTH = ${WIDTH.toFixed(1)};
const vec3 CROWN = vec3(0.3139, 0.2159, 0.2122);   // #98807F
const vec3 FOLD = vec3(0.0252, 0.0152, 0.0203);    // #2C2126
void main() {
  vec3 n = normalize(vNormal), v = normalize(uEye - vPlace);
  float sky = vBake.x, depth = vBake.z * 14.0;
  vec3 skin = mix(CROWN, FOLD, smoothstep(1.0, 9.0, depth));
  float key = max(dot(n, uKey), 0.0), rim = max(dot(n, uRim), 0.0);
  float gloss = pow(max(dot(n, normalize(uKey + v)), 0.0), 14.0);
  vec3 c = skin * ((0.31 * key + 0.05) * vec3(0.90, 0.95, 1.0) + 0.10 * rim * vec3(0.62, 0.86, 1.0)) * mix(0.25, 1.0, sky);
  c += 0.012 * gloss * sky * vec3(0.8, 0.9, 1.0);
  // Light from the CSF in the folds, and a blush where the vessels run.
  c += TEAL * (0.20 + 0.90 * uCsf) * smoothstep(0.10, 0.80, vBake.y) * mix(1.0, 0.25, sky);
  c += ARTERY * skin * vBake.w * max(0.05 + 0.35 * uBlood, 0.0);
  // A slow wave: the cortex falls quiet, then lights up. The light is brightest at its front and fades behind it.
  float hush = 0.0, light = uEven;
  for (int i = 0; i < ${AT_ONCE}; i++) {
    float ahead = (distance(vPlace, uWaves[i].xyz) - uWaves[i].w) / WIDTH;
    float part = ahead / (ahead > 0.0 ? 0.42 : 1.2 * clamp(uLit[i], 1.0, 1.7)); // strong waves have a longer tail
    light += uLit[i] * (exp(-part * part) + exp(-14.0 * ahead * ahead));
    hush += uLit[i] * exp(-2.0 * (ahead - 1.3) * (ahead - 1.3));
  }
  float turned = 1.0 - max(dot(n, v), 0.0);
  c *= 1.0 - 0.45 * min(hush, 1.0) * vCortex;
  c += WAVE * light * vCortex * (0.02 + sky * sky * (0.07 + 0.30 * key + 0.52 * turned * turned));
  color = vec4(c * low(vPlace.z) * uShow, 1.0);
}`,
};

// ---- flat layers of the midline: CSF behind the relief, the cut face, the open ventricles

export const MIDLINE = {
  vertex: `${HEAD}
uniform vec4 uBox;         // y and z from, y and z to
uniform float uDepth;      // x of this layer
out vec3 vPlace;
out vec2 vAt;
void main() {
  vAt = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vPlace = vec3(uDepth, mix(uBox.xy, uBox.zw, vAt));
  gl_Position = uView * vec4(vPlace, 1.0);
}`,
  fragment: `${FRAGMENT}
uniform sampler2D uImage;  // white matter, then distances to the borders of tissue, dura and ventricles
uniform int uPart;         // 0: CSF, 1: cut face, 2: ventricles
in vec3 vPlace;
in vec2 vAt;
const vec3 GREY = vec3(0.1070, 0.0666, 0.0742);    // #5C494D
const vec3 WHITE = vec3(0.4342, 0.3231, 0.3005);   // #B09A95
float cover(float d) { return clamp(d / max(fwidth(d), 1e-3) + 0.5, 0.0, 1.0); }
void main() {
  vec4 t = texture(uImage, vAt);
  vec3 d = (t.yzw * 255.0 - 128.0) / 48.0;         // millimetres, positive inside
  float shown = low(vPlace.z) * uShow;
  if (uPart == 0) {
    color = vec4(TEAL * (0.36 + 0.50 * uCsf), 1.0) * cover(d.y) * shown;
  } else if (uPart == 1) {
    float line = clamp(0.5 + (0.17 - abs(d.x)) / max(fwidth(d.x), 1e-3), 0.0, 1.0);
    vec3 face = mix(GREY, WHITE, t.x) * (1.0 - 0.8 * line);
    color = vec4(face * (0.35 + 0.34 * max(-uKey.x, 0.0)) * shown, 1.0) * cover(d.x);
    if (color.a < 0.02) discard;                   // or it would hide what lies behind
  } else {
    color = vec4(POOL * 0.62 * cover(d.z) * shown, 0.0);
  }
}`,
};

// ---- glass: the head and the ventricles, brightest where the surface turns away

export const GLASS = {
  vertex: `${HEAD}
uniform vec3 uFrom;
uniform float uStep;
uniform float uSide;       // -1 mirrors it to the left side
uniform int uPart;         // 0: head, 1: ventricles, 2: the outer edge of the CSF
in vec3 position;
in vec3 normal;
out vec3 vPlace, vNormal;
out float vStrength, vEar;
// Lids, nostrils and ears are full of small folds that would glitter. Ears only show from the front and back.
float quiet(vec3 p, float sideways) {
  p.x = abs(p.x);
  float ear = mix(0.35, 0.015, smoothstep(0.55, 0.95, sideways));
  vEar = (ear - 0.015) * smoothstep(72.0, 80.0, p.x) * (1.0 - smoothstep(0.9, 1.1, length((p.yz - vec2(-27.0, -56.0)) / vec2(27.0, 45.0))));
  return mix(0.10, 1.0, smoothstep(13.0, 24.0, distance(p, vec3(35.5, 69.0, -35.0))))
       * mix(0.05, 1.0, smoothstep(8.0, 17.0, distance(p, vec3(8.5, 92.0, -85.0))))
       * mix(ear, 1.0, smoothstep(34.0, 54.0, distance(p, vec3(93.0, -40.0, -48.0))))
       * mix(ear, 1.0, smoothstep(26.0, 40.0, distance(p, vec3(84.0, -24.0, -82.0))));
}
void main() {
  vPlace = (position * uStep + uFrom) * vec3(uSide, 1.0, 1.0);
  vNormal = normal * vec3(uSide, 1.0, 1.0);
  gl_Position = uView * vec4(vPlace, 1.0);
  float across = normalize(uEye - vPlace).x;
  vEar = 0.0;
  if (uPart == 0) vStrength = quiet(vPlace, abs(across)) * smoothstep(-172.0, -96.0, vPlace.z);
  else if (uPart == 1) vStrength = mix(1.0, 0.35, smoothstep(5.0, 32.0, vPlace.x));
  // The left half is only a hint, and out of the way when the viewer looks in from that side.
  else vStrength = (0.30 + 0.70 * uCsf) * low(vPlace.z) * (uSide > 0.0 ? 1.0 : 0.45 * smoothstep(-0.75, 0.0, across));
}`,
  fragment: `${FRAGMENT}${HASH}
uniform int uPart;
in vec3 vPlace, vNormal;
in float vStrength, vEar;
void main() {
  vec3 n = normalize(vNormal), v = normalize(uEye - vPlace);
  float edge = 1.0 - abs(dot(n, v));
  vec3 c;
  if (uPart == 0) c = vec3(0.2623, 0.3231, 0.4233) * (0.30 * pow(edge, 3.2) + 0.0022) * (gl_FrontFacing ? 1.0 : 0.25);
  else if (uPart == 1) c = POOL * (0.05 + 0.26 * edge * edge);
  else c = TEAL * (0.015 + 0.75 * pow(edge, 2.2));
  c *= vStrength * uShow;
  c += SOUND * (0.03 + 1.6 * pow(edge, 2.6)) * vEar * ping(0.12) * uShow; // where the ears show, a sound lights them up
  color = vec4(max(c + (hash(gl_FragCoord.xy) - 0.5) / 2600.0, 0.0), 0.0);
}`,
};

// ---- the sound: a loudspeaker beside the head, whose waves run back into the ear

export const SPEAKER = {
  vertex: `${HEAD}
uniform float uSide;       // -1: for the left ear, 1: for the right one
out vec2 vAt;              // on the drawing, in units of its own
out float vFacing;
const vec3 PLACE = vec3(112.0, 69.0, -66.0);
const float SIZE = 1.32, TILT = 0.12; // millimetres per unit, and how far it points up, to the ear
void main() {
  vAt = mix(vec2(-2.0, -19.0), vec2(32.0, 19.0), vec2(gl_VertexID & 1, gl_VertexID >> 1));
  vec2 on = mat2(-cos(TILT), sin(TILT), sin(TILT), cos(TILT)) * vAt * SIZE;
  vec3 p = (PLACE + vec3(0.0, on)) * vec3(uSide, 1.0, 1.0);
  vec3 v = normalize(uEye - p); // seen from behind, it would stand beside the head, and the ears show there
  vFacing = smoothstep(0.05, 0.40, v.x * uSide) * smoothstep(-0.60, -0.30, v.y);
  gl_Position = uView * vec4(p, 1.0);
}`,
  fragment: `${FRAGMENT}
in vec2 vAt;
in float vFacing;
const vec2 HORN[6] = vec2[6](vec2(1.2, -2.6), vec2(4.4, -2.6), vec2(9.4, -6.9), vec2(9.4, 6.9), vec2(4.4, 2.6), vec2(1.2, 2.6));
float horn(vec2 p) { // distance to its outline
  float d = 1e6, side = 1.0;
  for (int i = 0, j = 5; i < 6; j = i, i++) {
    vec2 e = HORN[j] - HORN[i], w = p - HORN[i], b = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
    d = min(d, dot(b, b));
    bvec3 c = bvec3(p.y >= HORN[i].y, p.y < HORN[j].y, e.x * w.y > e.y * w.x);
    if (all(c) || all(not(c))) side = -side;
  }
  return abs(side * sqrt(d) - 0.35) - 0.85;
}
float arc(vec2 p, float radius) { // and to a sound wave, 41 degrees to either side
  const vec2 END = vec2(0.7547, 0.6561);
  p = vec2(p.x - 4.6, abs(p.y));
  return (END.x * p.y < END.y * p.x ? abs(length(p) - radius) : distance(p, END * radius)) - 0.95;
}
float cover(float d) { return clamp(0.5 - d / max(fwidth(d), 1e-4), 0.0, 1.0); }
void main() {
  float light = cover(horn(vAt)) * (0.34 + 0.75 * ping(0.0));
  light += cover(arc(vAt, 11.0)) * (0.10 + ping(0.02)) + cover(arc(vAt, 17.5)) * (0.10 + ping(0.07)) + cover(arc(vAt, 24.0)) * (0.10 + ping(0.12));
  color = vec4(SOUND * light * vFacing * uSounding * uShow, 0.0);
}`,
};

// ---- vessels: tubes that swell and shrink with the blood volume

export const VESSEL = {
  vertex: `${HEAD}
in vec4 centre;            // place and radius
in vec4 around;            // direction from the centre line, and 0 for an artery or 1 for a vein
uniform float uSwell;
out vec3 vPlace, vNormal;
out float vVein;
void main() {
  vNormal = around.xyz;
  vVein = around.w;
  vPlace = centre.xyz + around.xyz * centre.w * uSwell;
  gl_Position = uView * vec4(vPlace, 1.0);
}`,
  fragment: `${FRAGMENT}
in vec3 vPlace, vNormal;
in float vVein;
void main() {
  vec3 n = normalize(vNormal), v = normalize(uEye - vPlace);
  float facing = max(dot(n, v), 0.0);
  vec3 tint = mix(ARTERY, VEIN, vVein);
  float glow = mix(0.16, 0.62, facing) * (0.55 + 0.45 * uBlood);
  vec3 c = tint * (glow + 0.30 * max(dot(n, uKey), 0.0));
  c += 0.05 * pow(max(dot(n, normalize(uKey + v)), 0.0), 24.0);
  color = vec4(c * low(vPlace.z) * uShow, 1.0);
}`,
};

// ---- CSF on the move. Everything travels along paths kept in a texture, one path per row.

const PATHS = `${HEAD}
uniform sampler2D uPaths;
uniform vec2 uCanvas;      // pixels
uniform float uPixels;     // pixels per millimetre
uniform float uSway;       // where the CSF is on its way back and forth, -1 to 1
uniform float uSpeed;      // and how fast, -1 to 1
vec3 at(int i, int row) { return texelFetch(uPaths, ivec2(clamp(i, 0, textureSize(uPaths, 0).x - 1), row), 0).xyz; }
vec3 along(float u, int row) { // a smooth curve through the points
  float f = floor(u);
  int i = int(f);
  f = u - f;
  vec3 a = at(i - 1, row), b = at(i, row), c = at(i + 1, row), d = at(i + 2, row);
  return b + 0.5 * f * (c - a + f * (2.0 * a - 5.0 * b + 4.0 * c - d + f * (3.0 * (b - c) + d - a)));
}
// A corner of a ribbon that follows the path and always faces the viewer. Widths are in pixels.
vec4 ribbon(float u, int row, float end, float side, float width, float lift) {
  u = clamp(u, 0.0, end - 0.001);
  vec3 p = along(u, row), q = along(min(u + 0.05, end - 0.0005), row), towards = normalize(uEye - p) * lift;
  vec4 a = uView * vec4(p + towards, 1.0), b = uView * vec4(q + towards, 1.0);
  vec2 dir = (b.xy / b.w - a.xy / a.w) * uCanvas;
  dir /= max(length(dir), 1e-4);
  a.xy += vec2(-dir.y, dir.x) * side * width / uCanvas * 2.0 * a.w;
  return a;
}
`;

/** Each streak is the way a drop travels while the shutter is open. */
export const STREAK = {
  vertex: `${PATHS}
uniform float uStream;     // how far the one-way stream has come, 0 to 1
uniform float uPace;       // and how fast
uniform bool uOneWay;
in vec4 streak;            // path, place on it, steps per millimetre, brightness (below 0: only comes with the sound)
out float vSide, vLight;
const float LAST = 11.0;
const float REACH = 35.0;  // half the way back and forth in the spinal canal, millimetres
void main() {
  int row = int(streak.x);
  float end = float(textureSize(uPaths, 0).x - 1), h = float(gl_VertexID >> 1) / LAST;
  float middle, way = 1.0, speed, fade;
  if (uOneWay) {
    float u = fract(streak.y + uStream);
    middle = u * end;
    speed = uPace;
    fade = smoothstep(0.0, 0.06, u) * (1.0 - smoothstep(0.90, 1.0, u)) * (0.30 + 0.50 * speed);
    fade *= mix(1.0, 0.45, smoothstep(-0.3, 0.6, uEye.x / length(uEye))); // from the right they shine through the brain
  } else {
    middle = streak.y + uSway * REACH * streak.z;
    way = uSpeed < 0.0 ? -1.0 : 1.0;
    speed = abs(uSpeed);
    fade = smoothstep(0.0, 1.0, middle) * (1.0 - smoothstep(end - 2.0, end, middle)) * (0.06 + 0.94 * pow(min(speed, 1.0), 1.2));
    if (streak.w < 0.0) fade *= smoothstep(0.9, 1.4, speed);
  }
  float size = (0.8 + (uOneWay ? 17.0 : 16.0) * speed) * streak.z;
  float wide = 0.34 * (0.35 + 0.65 * h) * uPixels, drawn = max(wide, 0.75);
  vSide = (gl_VertexID & 1) == 1 ? 1.0 : -1.0;
  gl_Position = ribbon(middle + way * (h - 0.5) * size, row, end, vSide, drawn + 0.75, 1.0);
  vSide *= (drawn + 0.75) / drawn;
  float z = along(clamp(middle, 0.0, end - 0.001), row).z;
  vLight = abs(streak.w) * fade * (wide / drawn) * smoothstep(0.0, 0.8, h) * (1.0 - smoothstep(0.95, 1.0, h) * 0.6) * low(z);
  if (vLight < 0.002) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`,
  fragment: `${FRAGMENT}
in float vSide, vLight;
void main() {
  color = vec4(LIGHT * vLight * uShow * 0.62 * (1.0 - smoothstep(0.35, 1.6, abs(vSide))), 0.0);
}`,
};

/** The arrows shrink to nothing as the CSF comes to rest, turn round there and grow again. */
export const ARROW = {
  vertex: `${PATHS}
in vec4 arrow;             // path, place on it, swing (both in steps), size
uniform float uSteps;      // steps per millimetre
out float vAlpha;
const vec4 SHAPE = vec4(0.9, 2.7, 5.6, 14.5); // half the shaft, half the head, length of the head, whole length
void main() {
  float end = float(textureSize(uPaths, 0).x - 1), speed = abs(uSpeed), way = uSpeed < 0.0 ? -1.0 : 1.0;
  vec4 shape = SHAPE * arrow.w * vec4(vec3(0.42 + 0.58 * pow(speed, 0.8)), 0.30 + 0.70 * speed);
  int i = gl_VertexID >> 1;
  float neck = shape.w - shape.z;
  float s = i < 10 ? neck * float(i) / 9.0 : i == 10 ? neck - 0.12 * shape.z : shape.w; // from the tail
  float width = i < 10 ? shape.x : i == 10 ? shape.y : 0.0;
  float u = arrow.y + uSway * arrow.z + way * (s - 0.5 * shape.w) * uSteps;
  gl_Position = ribbon(u, int(arrow.x), end, (gl_VertexID & 1) == 1 ? 1.0 : -1.0, width * uPixels, 6.0);
  vAlpha = smoothstep(0.0, 0.30, speed) * smoothstep(0.0, 0.32, s / shape.w) * uShow;
}`,
  fragment: `${FRAGMENT}
in float vAlpha;
void main() { color = vec4(0.92, 0.99, 1.0, 1.0) * vAlpha; }`,
};

// ---- from light to screen: glow, then the deep blue of the page, then a fine grain against banding

const SCREEN = `#version 300 es
out vec2 vAt;
void main() {
  vAt = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0;
  gl_Position = vec4(vAt * 2.0 - 1.0, 0.0, 1.0);
}`;

const PICTURE = `#version 300 es
precision highp float;
uniform sampler2D uPicture;
uniform vec2 uTexel;
in vec2 vAt;
out vec4 color;
vec3 pick(float x, float y) { return texture(uPicture, vAt + vec2(x, y) * uTexel).rgb; }
`;

export const SHRINK = {
  vertex: SCREEN,
  fragment: `${PICTURE}
uniform bool uFirst;
void main() {
  vec3 c = 0.25 * (pick(-1.0, -1.0) + pick(1.0, -1.0) + pick(-1.0, 1.0) + pick(1.0, 1.0));
  if (uFirst) c *= smoothstep(0.10, 0.75, max(c.r, max(c.g, c.b))); // only what is bright glows
  color = vec4(c, 1.0);
}`,
};

export const SPREAD = {
  vertex: SCREEN,
  fragment: `${PICTURE}
void main() {
  color = vec4((4.0 * pick(0.0, 0.0) + 2.0 * (pick(-1.0, 0.0) + pick(1.0, 0.0) + pick(0.0, -1.0) + pick(0.0, 1.0))
    + pick(-1.0, -1.0) + pick(1.0, -1.0) + pick(-1.0, 1.0) + pick(1.0, 1.0)) / 16.0, 1.0);
}`,
};

export const FINISH = {
  vertex: SCREEN,
  fragment: `${PICTURE}${HASH}
uniform sampler2D uGlow;
uniform float uGlowing;
void main() {
  vec3 c = texture(uPicture, vAt).rgb + uGlowing * texture(uGlow, vAt).rgb;
  c = mix(c * 12.92, 1.055 * pow(max(c, 1e-6), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  const vec3 NIGHT = vec3(7.0, 11.0, 20.0) / 255.0;
  c = NIGHT + (1.0 - NIGHT) * clamp(c, 0.0, 1.0);
  color = vec4(c + (hash(gl_FragCoord.xy) + hash(gl_FragCoord.yx + 17.0) - 1.0) / 255.0, 1.0);
}`,
};
