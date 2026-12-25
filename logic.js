// Pure functions, tested with node. Nothing here touches the page.

const RAD = Math.PI / 180;

/** Where the rear camera points, from the phone's orientation sensor. Heading is relative, not true north. */
export function cameraDirection(alpha, beta, gamma) {
  const [a, b, g] = [alpha * RAD, beta * RAD, gamma * RAD];
  const x = -(Math.cos(a) * Math.sin(g) + Math.sin(a) * Math.sin(b) * Math.cos(g));
  const y = -(Math.sin(a) * Math.sin(g) - Math.cos(a) * Math.sin(b) * Math.cos(g));
  const z = -(Math.cos(b) * Math.cos(g));
  return {
    heading: (Math.atan2(x, y) / RAD + 360) % 360,
    // Looking down means the camera is above what it looks at.
    elevation: -Math.asin(Math.max(-1, Math.min(1, z))) / RAD,
  };
}

/** The same for the front camera, which faces the other way. */
export function frontCameraDirection(alpha, beta, gamma) {
  const { heading, elevation } = cameraDirection(alpha, beta, gamma);
  return { heading: (heading + 180) % 360, elevation: -elevation };
}

/** Reads "178", "178 cm", "1.78 m", 5'10" or "5 ft 10". Returns meters, or null if it makes no sense. */
export function parseHeight(text) {
  const t = text.trim().toLowerCase().replace(",", ".");
  const feet = t.match(/^(\d)\s*(?:'|’|′|ft\.?|feet|foot)\s*(?:(\d{1,2}(?:\.\d+)?)\s*(?:"|”|″|''|in\.?|inch|inches)?)?$/);
  if (feet) return Number(feet[2] ?? 0) < 12 ? (Number(feet[1]) * 12 + Number(feet[2] ?? 0)) * 0.0254 : null;
  const metric = t.match(/^(\d+(?:\.\d+)?)\s*(cm|m)?$/);
  if (!metric) return null;
  const n = Number(metric[1]), m = metric[2] === "m" || (!metric[2] && n < 3) ? n : n / 100;
  return m >= 0.5 && m <= 2.6 ? m : null;
}

/** Which directions have been photographed. Walking around someone while facing them turns the phone once around. */
export class Coverage {
  constructor(rings, bins, arc = 360) {
    this.rings = rings;
    this.arc = arc; // Less than 360: only that much, centered on the starting direction.
    this.bins = bins;
    this.filled = new Set();
    this.start = null;
  }

  static body() {
    return new Coverage([{ name: "low", min: -60, max: -5 }, { name: "mid", min: -5, max: 14 }, { name: "high", min: 14, max: 65 }], 24);
  }

  static head() {
    return new Coverage([{ name: "below", min: -60, max: -12 }, { name: "level", min: -12, max: 15 }, { name: "above", min: 15, max: 75 }], 15);
  }

  /** An arm's length sweep around your own face. */
  static selfie() {
    return new Coverage([{ name: "below", min: -60, max: -12 }, { name: "level", min: -12, max: 15 }, { name: "above", min: 15, max: 75 }], 11, 150);
  }

  cell(heading, elevation) {
    const ring = this.rings.findIndex((r) => elevation >= r.min && elevation < r.max);
    if (ring < 0) return null;
    const turn = (heading - (this.start ?? heading) + 360) % 360;
    if (this.arc < 360) {
      const width = this.arc / (this.bins - 1), side = turn > 180 ? turn - 360 : turn;
      const bin = Math.round(side / width) + (this.bins - 1) / 2;
      return bin >= 0 && bin < this.bins ? { ring, bin } : null;
    }
    const width = 360 / this.bins;
    return { ring, bin: Math.round(turn / width) % this.bins };
  }

  has(cell) { return this.filled.has(`${cell.ring}:${cell.bin}`); }
  fill(cell) { this.filled.add(`${cell.ring}:${cell.bin}`); }
  clear(cell) { this.filled.delete(`${cell.ring}:${cell.bin}`); }
  ringCount(ring) { return [...this.filled].filter((k) => k.startsWith(`${ring}:`)).length; }
  get total() { return this.rings.length * this.bins; }
  get done() { return this.filled.size >= this.total; }
}

/** True once the phone has been still for long enough to take a sharp picture. */
export class Steady {
  constructor(maxTurn = 8, maxPush = 0.7, holdMs = 180) {
    Object.assign(this, { maxTurn, maxPush, holdMs, since: null });
  }

  update(turnDegPerS, pushMs2, timeMs) {
    if (turnDegPerS > this.maxTurn || pushMs2 > this.maxPush) this.since = null;
    else this.since ??= timeMs;
    return this.since !== null && timeMs - this.since >= this.holdMs;
  }
}

/** A photo much softer than the others in its set was blurred by movement. */
export function isBlurred(sharpness, others) {
  if (others.length < 5) return false;
  const sorted = [...others].sort((a, b) => a - b);
  return sharpness < sorted[Math.floor(sorted.length / 2)] * 0.35;
}

/** Mono 24-bit WAV. */
export function encodeWav(chunks, sampleRate) {
  const count = chunks.reduce((n, c) => n + c.length, 0);
  const bytes = count * 3;
  const pad = bytes % 2;
  const view = new DataView(new ArrayBuffer(44 + bytes + pad));
  const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + bytes + pad, true); text(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 3, true);
  view.setUint16(32, 3, true); view.setUint16(34, 24, true);
  text(36, "data"); view.setUint32(40, bytes, true);
  let at = 44;
  for (const chunk of chunks) {
    for (const s of chunk) {
      const v = Math.round(Math.max(-1, Math.min(1, s || 0)) * 8388607);
      view.setUint8(at, v & 255); view.setUint8(at + 1, (v >> 8) & 255); view.setUint8(at + 2, (v >> 16) & 255);
      at += 3;
    }
  }
  return view.buffer;
}

/** Advice for a take, or null when it is usable. */
export function takeProblem(take, noiseFloor) {
  if (take.clipped || take.peak_dbfs > -1) return "Too loud. Move the phone back and record it again.";
  if (take.peak_dbfs < -30) return "Too quiet. Move closer and record it again.";
  if (noiseFloor != null && take.rms_dbfs - noiseFloor < 20) return "The room is too noisy for this level.";
  return null;
}
