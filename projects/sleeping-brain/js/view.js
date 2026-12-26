// Where the viewer stands, and how large and where the head is drawn.

export const DISTANCE = 1450;       // from the viewer to the middle of the head, millimetres
export const MIDDLE = [0, -6, -14]; // the point the head turns around
export const REST = { yaw: 0.3, pitch: 0.1 }; // the view it settles into, radians

const unit = (v) => v.map((x) => x / Math.hypot(...v));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Two lights that stay with the viewer: right, up and towards.
const KEY = unit([-420, 560, 650]), RIM = unit([520, 300, 250]);

/**
 * Centre of the head on the page and its size, in CSS pixels and CSS pixels per millimetre. From the side
 * the head looks 234 mm wide. It reaches 120 mm above its centre, and the neck is fading out 125 mm below it.
 * On a wide page the line of text stands to the left of the face, otherwise below the neck.
 */
export function compose(width, height) {
  if (width > height * 1.05) {
    const scale = Math.min(height / 256, (width * 0.62) / 220);
    const font = Math.min(44, Math.max(20, Math.min(width * 0.0255, height * 0.046))); // as in the style sheet, or a little more on low pages
    const clear = Math.max(34, width * 0.046) + 10.5 * font + 100 * scale;            // where the face clears the text
    return { scale, x: Math.min(Math.max(width * 0.6, clear), width - 118 * scale), y: height / 2 + 3 * scale };
  }
  const text = 136 + 4 * Math.min(40, Math.max(20, width * 0.063)); // three rows and what is below them, as in the style sheet
  const room = height - 56 - text, scale = Math.min((width - 6) / 234, room / 245);
  return { scale, x: width / 2 - 1.3 * scale, y: 56 + 120 * scale + 0.36 * (room - 245 * scale) };
}

/**
 * Everything the shaders need to know about the viewer. At yaw 0 the viewer stands on the left of the
 * head, so the face points left. A positive yaw turns the face towards them.
 */
export function look({ yaw, pitch }, { width, height }, { x, y, scale }) {
  const [sy, cy, sp, cp] = [Math.sin(yaw), Math.cos(yaw), Math.sin(pitch), Math.cos(pitch)];
  const towards = [-cp * cy, cp * sy, sp], right = [-sy, -cy, 0], up = [sp * cy, -sp * sy, cp];
  const row = (v, k) => [v[0] * k, v[1] * k, v[2] * k, -dot(v, MIDDLE) * k];
  const depth = row(towards, -1);
  depth[3] += DISTANCE;
  const near = DISTANCE - 270, far = DISTANCE + 270;
  const plus = (a, b, k) => a.map((v, i) => v + b[i] * k);
  const rows = [
    plus(row(right, (2 * scale * DISTANCE) / width), depth, (2 * x) / width - 1),
    plus(row(up, (2 * scale * DISTANCE) / height), depth, 1 - (2 * y) / height),
    depth.map((v) => (v * (far + near)) / (far - near)),
    depth,
  ];
  rows[2][3] -= (2 * far * near) / (far - near);
  const matrix = new Float32Array(16);
  rows.forEach((r, i) => r.forEach((v, j) => { matrix[j * 4 + i] = v; }));
  const place = (v) => right.map((_, i) => v[0] * right[i] + v[1] * up[i] + v[2] * towards[i]);
  return { matrix, eye: MIDDLE.map((v, i) => v + DISTANCE * towards[i]), key: place(KEY), rim: place(RIM) };
}
