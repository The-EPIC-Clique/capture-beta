// Pure functions, tested with node. Nothing here touches the page.

/** The phone version's number. web/server.py has the same one. */
export const VERSION = "0.6.1";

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
  constructor(rings, bins) {
    this.rings = rings;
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

  cell(heading, elevation) {
    const ring = this.rings.findIndex((r) => elevation >= r.min && elevation < r.max);
    if (ring < 0) return null;
    const turn = (heading - (this.start ?? heading) + 360) % 360;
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

/** Head angles from the tracker's 4x4 matrix (column by column), in degrees. Yaw is toward the person's own left, pitch is chin up. */
export function headAngles(m) {
  const size = Math.hypot(m[8], m[9], m[10]) || 1;
  return {
    yaw: Math.atan2(m[8], m[10]) / RAD, pitch: Math.asin(Math.max(-1, Math.min(1, m[9] / size))) / RAD, roll: Math.atan2(m[1], m[0]) / RAD,
    distance: -m[14],
  };
}

const turns = (pitch, yaws, say) => yaws.map((yaw) => ({ id: `${pitch > 0 ? "up" : pitch < 0 ? "down" : "level"}_${yaw}`, yaw, pitch, say }));

/** The face scan: 21 head positions, in an order that never jumps far. */
export const FACE_STEPS = [
  { id: "front", yaw: 0, pitch: 0, say: "Look straight at the phone" },
  ...turns(0, [15, 30, 45, 60, 85], "Slowly turn your head to your left"),
  ...turns(0, [-15, -30, -45, -60, -85], "Now slowly turn your head to your right"),
  ...turns(20, [0, 25, 45, -25, -45], "Back to the middle, and lift your chin"),
  ...turns(-20, [0, 25, 45, -25, -45], "Back to the middle, and lower your chin"),
].map((s) => ({ ...s, profile: Math.abs(s.yaw) === 85 }));

export const inPosition = (step, a) => Math.abs(a.yaw - step.yaw) <= 7 && Math.abs(a.pitch - step.pitch) <= 9;

/** What to tell someone whose head is at these angles. The side is always their own. */
export function headHint(step, a) {
  const side = step.yaw - a.yaw, up = step.pitch - a.pitch;
  if (step.profile) return { text: `Keep turning ${step.yaw > 0 ? "LEFT" : "RIGHT"} until you see your shoulder. It beeps when it has it`, arrow: step.yaw > 0 ? "left" : "right" };
  if (Math.abs(side) > 7) {
    const where = side > 0 ? "left" : "right";
    return { text: `Turn your head ${Math.abs(side) < 16 ? "a little " : ""}to your ${where.toUpperCase()}`, arrow: where };
  }
  if (Math.abs(up) > 9) return up > 0 ? { text: "Lift your chin", arrow: "up" } : { text: "Lower your chin", arrow: "down" };
  return { text: "Hold still", arrow: null };
}

/** Whether the face is a good size and place in the picture. Distances are the tracker's own scale, so they measure size on screen. */
export function framing(face, distance) {
  if (distance > 43) return "Too far. Move closer to the phone";
  if (distance < 23) return "Too close. Move back a little";
  // The picture is not mirrored here: its left side is the person's right.
  if (face.x < 0.28) return "Move a little to your LEFT";
  if (face.x > 0.72) return "Move a little to your RIGHT";
  if (face.y > 0.78) return "Lower the phone a little";
  if (face.y < 0.24) return "Raise the phone a little";
  return null;
}

/** Whether an expression is being made, compared with that person's relaxed face. Null: the tracker can't tell this one. */
export function makesFace(id, now, rest) {
  const more = (...names) => names.reduce((n, k) => n + (now[k] ?? 0) - (rest?.[k] ?? 0), 0) / names.length;
  const tests = {
    neutral: () => (now.jawOpen ?? 0) < 0.15 && (now.mouthSmileLeft ?? 0) < 0.35 && (now.eyeBlinkLeft ?? 0) < 0.5,
    smile: () => more("mouthSmileLeft", "mouthSmileRight") > 0.4,
    jaw_open: () => more("jawOpen") > 0.45,
    brows_up: () => more("browInnerUp", "browOuterUpLeft", "browOuterUpRight") > 0.35,
    brows_down: () => more("browDownLeft", "browDownRight") > 0.3,
    eyes_closed: () => more("eyeBlinkLeft", "eyeBlinkRight") > 0.4,
    pucker: () => more("mouthPucker") > 0.4,
  };
  return tests[id] ? tests[id]() : null;
}

export const area = (size) => (size ? size[0] * size[1] : 0);

/** Above this the iPhone's noise removal starts to smear skin. */
export const GOOD_ISO = 200;

/** What to say about the light in a test photo, from the camera's own setting. Null: good, or the camera didn't say. */
export function lightProblem({ iso }) {
  if (!iso || iso <= GOOD_ISO) return null;
  return iso > GOOD_ISO * 2 ? "Much too dark for a sharp face" : "A bit too dark for a sharp face";
}

/** Whether an unfinished face scan can simply go on: nothing taken yet, all of it taken, or the last photo was minutes ago. */
export function samePlace(frames, all, now = Date.now()) {
  if (!frames.length || new Set(frames.map((f) => f.bin)).size >= all) return true;
  return now - Math.max(...frames.map((f) => Date.parse(f.taken_at) || 0)) < 10 * 60_000;
}
