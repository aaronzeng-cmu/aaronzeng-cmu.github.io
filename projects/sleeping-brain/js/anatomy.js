// Loads the anatomy: one gzipped file with a short JSON header and the arrays it describes.
//
// Places are stored as the small difference from a guess: a corner of a surface is guessed from the triangle
// next door, a point on a line from the two before it, a pixel from its neighbours. That makes the file about
// four times smaller. Places are whole numbers: millimetres = number * step + lo.

const TYPES = { uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array, float32: Float32Array };

export async function loadAnatomy(download) {
  const response = await download;
  if (!response.ok) throw new Error(`${response.url}: ${response.status}`);
  return unpack(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

export function unpack(buffer) {
  const [, length] = new Uint32Array(buffer, 0, 2), raw = {};
  const { arrays } = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, length)));
  let at = 8 + length;
  for (const [name, { type, shape, ...rest }] of Object.entries(arrays)) {
    const data = new TYPES[type](buffer, at, shape.reduce((a, b) => a * b, 1));
    raw[name] = { data, ...rest };
    at += (data.byteLength + 3) & ~3;
  }
  const counts = raw['vessel.count'].data, { split, points } = raw['path.position'], spans = raw['path.span'].data;
  return {
    brain: surface(raw, 'brain'), head: surface(raw, 'head'), ventricles: surface(raw, 'vent'), edge: surface(raw, 'shell'),
    vessels: { places: lines(raw['vessel.position'], counts), counts, radii: raw['vessel.radius'].data, flags: raw['vessel.flags'].data },
    paths: { places: lines(raw['path.position'], spans.map(() => points)), points, split, spans },
    midline: image(raw['mid.image']),
  };
}

/** Number i of n: low byte, then high byte n places on, with the sign in the lowest bit. */
function small(data, i, n) {
  const v = data[i] | (data[n + i] << 8);
  return (v >>> 1) ^ -(v & 1);
}

// Where the third corner of the next triangle is, seen from the open edge it hangs on.
const NEW = 0, NEXT = 1, PREVIOUS = 2, BOTH = 3, BORDER = 4; // or 5: elsewhere, named in `far`

/**
 * Rebuilds a surface triangle by triangle along its open edge, after Gumhold and Strasser 1998. Edge e runs
 * from corner to corner of triangle e / 3. next and previous link the open edges into loops.
 */
function surface(raw, name) {
  const ops = raw[`${name}.ops`].data, { data: far, corners, triangles } = raw[`${name}.far`];
  const { data: moves, lo, step } = raw[`${name}.position`], marks = raw[`${name}.bake`], grey = raw[`${name}.cortex`];
  const position = new Uint16Array(corners * 4), bake = marks && new Uint8Array(corners * 4), sides = triangles * 3;
  const cortex = grey && new Uint8Array(corners);
  const index = new (corners < 65536 ? Uint16Array : Uint32Array)(sides);
  const next = new Int32Array(sides), previous = new Int32Array(sides), closed = new Uint8Array(sides);
  const from = new Int32Array(corners), open = new Int32Array(sides * 2);
  let made = 0, op = 0, named = 0, waiting = 0, t = 0;

  const corner = (a, b, opposite) => { // the first three have nothing to be guessed from
    for (let k = 0; k < 3; k++) {
      const guess = a < 0 ? 0 : position[a * 4 + k] + position[b * 4 + k] - position[opposite * 4 + k];
      position[made * 4 + k] = guess + small(moves, k * corners + made, corners * 3);
    }
    for (let k = 0; bake && k < 4; k++) {
      const guess = a < 0 ? 0 : (bake[a * 4 + k] + bake[b * 4 + k]) >> 1;
      bake[made * 4 + k] = guess + small(marks.data, k * corners + made, corners * 4);
    }
    if (cortex) cortex[made] = (a < 0 ? 0 : (cortex[a] + cortex[b]) >> 1) + small(grey.data, made, corners);
    return made++;
  };
  const link = (a, b) => { next[a] = b; previous[b] = a; };

  while (t < sides) {
    if (!waiting) { // the first triangle of a piece
      for (let k = 0; k < 3; k++) index[t + k] = ops[op++] === NEW ? corner(-1) : made - far[named++];
      for (let k = 0; k < 3; k++) {
        link(t + k, t + ((k + 2) % 3));
        from[index[t + ((k + 1) % 3)]] = t + k;
        open[waiting++] = t + k;
      }
      t += 3;
      continue;
    }
    const e = open[--waiting];
    if (closed[e]) continue;
    closed[e] = 1;
    const how = ops[op++];
    if (how === BORDER) continue;
    const k = e % 3, a = index[e - k + ((k + 1) % 3)], b = index[e], n = next[e], p = previous[e];
    const back = t + 1, forth = t + 2; // the two new sides: from the new corner to b, and from a to the new corner
    let c;
    if (how === BOTH) {
      c = index[n];
      closed[n] = closed[p] = 1;
      link(previous[p], next[n]);
    } else if (how === NEXT) {
      c = index[n];
      closed[n] = 1;
      const after = next[n];
      link(p, forth);
      link(forth, after);
      from[a] = open[waiting++] = forth;
    } else if (how === PREVIOUS) {
      c = index[p - (p % 3) + ((p + 1) % 3)];
      closed[p] = 1;
      link(previous[p], back);
      link(back, n);
      from[c] = open[waiting++] = back;
    } else {
      link(p, forth);
      link(back, n);
      from[a] = forth;
      if (how === NEW) {
        c = corner(a, b, index[e - k + ((k + 2) % 3)]);
        link(forth, back);
        from[c] = back;
      } else {
        c = made - far[named++];
        const there = from[c], before = previous[there];
        link(forth, there);
        link(before, back);
      }
      open[waiting++] = back;
      open[waiting++] = forth;
    }
    index[t] = a;
    index[t + 1] = b;
    index[t + 2] = c;
    t += 3;
  }
  if (bake) for (let i = 0; i < bake.length; i++) bake[i] = Math.round((bake[i] * 255) / marks.levels);
  const normal = normals(position, index); // its fourth number says how much of the cortex a corner is, up to 127
  if (cortex) for (let i = 0; i < corners; i++) normal[i * 4 + 3] = Math.round((cortex[i] * 127) / grey.levels);
  return { position, normal, bake, index, lo, step };
}

/** Which way the surface faces at each corner: the average of its triangles, larger ones counting more. */
function normals(position, index) {
  const sum = new Float32Array(position.length), out = new Int8Array(position.length);
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 4, b = index[i + 1] * 4, c = index[i + 2] * 4;
    const ux = position[b] - position[a], uy = position[b + 1] - position[a + 1], uz = position[b + 2] - position[a + 2];
    const vx = position[c] - position[a], vy = position[c + 1] - position[a + 1], vz = position[c + 2] - position[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const at of [a, b, c]) { sum[at] += x; sum[at + 1] += y; sum[at + 2] += z; }
  }
  for (let i = 0; i < sum.length; i += 4) {
    const k = 127 / (Math.hypot(sum[i], sum[i + 1], sum[i + 2]) || 1);
    for (let j = 0; j < 3; j++) out[i + j] = Math.round(sum[i + j] * k);
  }
  return out;
}

/** Points along lines, in millimetres. */
function lines({ data, of: [count], lo, step }, lengths) {
  const whole = new Int32Array(count * 3), out = new Float32Array(count * 3);
  let first = 0;
  for (const length of lengths) {
    for (let i = first; i < first + length; i++) {
      for (let k = 0; k < 3; k++) {
        const before = i > first ? whole[i * 3 - 3 + k] : 0, change = i > first + 1 ? before - whole[i * 3 - 6 + k] : 0;
        whole[i * 3 + k] = before + change + small(data, k * count + i, count * 3);
        out[i * 3 + k] = whole[i * 3 + k] * step + lo[k];
      }
    }
    first += length;
  }
  return out;
}

function image({ data, of: [height, width, parts], lo, hi }) {
  const out = new Uint8Array(height * width * parts), row = width * parts;
  for (let i = 0, y = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      for (let k = 0; k < parts; k++) {
        const at = i * parts + k, left = x ? out[at - parts] : 0, below = y ? out[at - row] : 0;
        out[at] = left + below - (x && y ? out[at - row - parts] : 0) + small(data, k * height * width + i, height * width * parts);
      }
    }
  }
  return { data: out, width, height, box: [...lo, ...hi] };
}
