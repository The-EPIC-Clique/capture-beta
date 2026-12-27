// Pure functions, tested with node. Nothing here touches the page.

/** The phone version's number. web/server.py has the same one. */
export const VERSION = "0.10.0";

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

/** The back of the head, after the selfie scan. The whole body turns on to the left, away from the phone, and the voice leads. Numbered after FACE_STEPS. */
export const BACK_STEPS = [115, 140, 165, -170, -145, -120].map((yaw) => ({ id: `behind_${yaw}`, yaw, pitch: 0 }));
export const isBehind = (frame) => frame.pass === "turn" && frame.bin >= FACE_STEPS.length;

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

/**
 * The faces of the expression scan, agreed with the face rig. The first ones are also photographed with the head turned, for the depth.
 * That photo comes right after the one from the front, while the face is held.
 */
export const FACE_POSES = [
  { pose: "neutral", say: "Relaxed face, mouth closed", side: true },
  { pose: "smile", say: "Big smile with teeth", side: true },
  { pose: "jaw_open", say: "Mouth wide open", side: true },
  { pose: "ee", say: "Say cheese: teeth together, lips pulled apart", side: true },
  { pose: "oo", say: "Say ooh: lips in a tight pucker", side: true },
  { pose: "oh", say: "Say oh: round, open mouth" },
  { pose: "angry", say: "Angry: hard frown, nose wrinkled" },
  { pose: "surprised", say: "Eyebrows up, eyes wide open" },
  { pose: "eyes_closed_lips_pressed", say: "Eyes closed, lips pressed together" },
];
export const POSE_STEPS = FACE_POSES.flatMap(({ pose, say, side }) => [
  { id: `${pose}_front`, pose, view: "front", yaw: 0, pitch: 0, say },
  ...(side ? [{ id: `${pose}_side`, pose, view: "side", yaw: 35, pitch: 0, say: "Keep that face and turn a little to your LEFT" }] : []),
]);

/** Whether the head is turned right for this photo. Open jaws and raised brows make the tracker's angles less exact, so this is generous. */
export const atPose = (step, a) => Math.abs(a.yaw - step.yaw) <= (step.view === "front" ? 7 : 10) && Math.abs(a.pitch - step.pitch) <= 16;

/** How strongly a face is made, compared with that person's relaxed face. 1 is clearly there, a strong one goes beyond it. */
export function poseStrength(pose, now, rest) {
  const more = (goal, ...names) => Math.max(0, names.reduce((n, k) => n + (now[k] ?? 0) - (rest?.[k] ?? 0), 0) / names.length / goal);
  const both = (k) => [`${k}Left`, `${k}Right`];
  return {
    neutral: () => ((now.jawOpen ?? 0) < 0.15 && (now.mouthSmileLeft ?? 0) < 0.35 && (now.eyeBlinkLeft ?? 0) < 0.5 ? 1 : 0.5),
    smile: () => more(0.45, ...both("mouthSmile")),
    jaw_open: () => more(0.5, "jawOpen"),
    ee: () => more(0.25, ...both("mouthUpperUp"), ...both("mouthLowerDown")),
    oo: () => more(0.4, "mouthPucker"),
    oh: () => more(0.2, "jawOpen", "mouthFunnel"),
    angry: () => more(0.3, ...both("browDown")),
    surprised: () => more(0.35, "browInnerUp", ...both("browOuterUp")),
    eyes_closed_lips_pressed: () => more(0.35, ...both("eyeBlink")),
  }[pose]();
}

/** The photos that count: the last one of each face and view. Older expression photos have no view. */
export function posePhotos(frames) {
  const last = new Map(frames.filter((f) => f.view).map((f) => [`${f.pass}_${f.view}`, f]));
  return POSE_STEPS.map((x) => last.get(x.id)).filter(Boolean);
}

export const area = (size) => (size ? size[0] * size[1] : 0);

/**
 * The highest ISO and the longest exposure (ms) that still leave real skin, for each camera. The first real scan was made with the
 * front camera at ISO 400 to 1000, and its skin was mush. The 3x lens has a sensor about as small. The main camera's pixels
 * catch around six times as much light at the same ISO, so it is still clean where those two are not, and it shakes less.
 */
export const LIGHT = { front: { iso: 320, ms: 20 }, telephoto: { iso: 320, ms: 20 }, wide: { iso: 800, ms: 34 } };

/** Why there isn't enough light, from the camera's own settings. Null: there is, or the camera didn't say. */
export function lightProblem({ iso, ms, lens }) {
  const most = LIGHT[lens] ?? LIGHT.front;
  if (iso > most.iso * 2) return "Much too dark for a sharp face";
  return iso > most.iso || ms > most.ms ? "Too dark for a sharp face" : null;
}

/** The camera's reading beside what it has to be, for the person to see it move. */
export function lightReading({ iso, ms, lens }) {
  const most = LIGHT[lens] ?? LIGHT.front;
  if (iso > most.iso) return ` Light reading: ISO ${Math.round(iso)}, it has to be ${most.iso} or less${ms ? ` (${lens === "telephoto" ? "3x" : lens === "wide" ? "main" : "front"} camera, 1/${Math.round(1000 / ms)} second)` : ""}.`;
  return ms > most.ms ? ` Light reading: 1/${Math.round(1000 / ms)} second, it has to be 1/${Math.round(1000 / most.ms)} or faster.` : "";
}

/** A head scan is one sitting. After a longer break the light, the hair or the room is different and the photos don't fit together. */
export const SITTING_MS = 4 * 60_000;
export const lastTaken = (frames) => Math.max(0, ...frames.map((f) => Date.parse(f.taken_at) || 0));
export const sameSitting = (frames, now = Date.now()) => !frames.length || now - lastTaken(frames) < SITTING_MS;

// ---------- scanning someone who sits still ----------

/** An angle between -180 and 180. */
export const wrap = (deg) => ((deg % 360) + 540) % 360 - 180;

const lap = (pass, pitch, yaws) => yaws.map((yaw) => ({ id: `${pass}_${yaw}`, pass, yaw, pitch }));

/**
 * The helper scan, in walking order. Angles are where the camera sees the head from, with the same signs as when the head turns:
 * yaw is positive from the person's right side, pitch is positive from below. Once around, then above, below, and the close ones.
 */
export const AROUND_STEPS = [
  ...lap("level", 0, [0, 15, 30, 45, 60, 75, 90]), ...lap("back", 0, [120, 150, 180, -150, -120]), ...lap("level", 0, [-90, -75, -60, -45, -30, -15]),
  ...lap("above", -25, [0, 25, 50, 75, -25, -50, -75]), ...lap("below", 20, [-75, -50, -25, 0, 25, 50, 75]),
  ...lap("close", 0, [40, 0, -40]),
  { id: "crown", pass: "crown", yaw: null, pitch: null }, { id: "hairline", pass: "hairline", yaw: 0, pitch: 0 }, { id: "end", pass: "end", yaw: 0, pitch: 0 },
  // Added later, so the numbers above stay the same. Plain hair only fits together in small steps.
  ...lap("back", 0, [110, 130, 170, -170, -130, -110]),
];
/**
 * The ones a scan asks for. The full list above took ten minutes with a real person, so it only stays for the numbers in stored scans.
 * Once around at eye level, then a sweep from above and one back from below.
 */
export const WALK_STEPS = ["level_0", "level_15", "level_30", "level_45", "level_60", "level_90",
  "back_110", "back_130", "back_150", "back_170", "back_-170", "back_-150", "back_-130", "back_-110", "level_-90", "level_-60", "level_-45", "level_-30", "level_-15",
  "above_-50", "above_0", "above_50", "below_50", "below_0", "below_-50"].map((id) => AROUND_STEPS.find((x) => x.id === id));
/** These can be taken whenever the camera passes by. The others need something else to happen first. */
export const inPassing = (step) => ["level", "back", "above", "below"].includes(step.pass);

/** How much of the picture's long side the face should fill, and the fewest pixels it may be tall. */
export const LENSES = {
  telephoto: { size: [0.35, 0.52], close: [0.51, 0.66], pixels: 1250, away: "about an arm's length and a half (90 cm)" },
  wide: { size: [0.28, 0.48], close: [0.39, 0.54], pixels: 1000, away: "about a foot (35 cm)" },
};

/** From the tracker's distance: how much of the picture's long side the face fills, whichever way it points. */
export const faceShare = (distance, width, height) => 15.8 / distance * Math.min(width, height) / Math.max(width, height);

/** How high or low the camera may be for a photo. From above and below, anywhere in a wide band will do. */
const heights = (step) => (step.pass === "above" ? [-50, -16] : step.pass === "below" ? [11, 45] : [-12, 12]);
const reach = (step) => (step.pitch ? 15 : step.pass === "back" ? 8 : Math.abs(step.yaw) >= 60 ? 10 : 7);

export const atStep = (step, view) => { const [low, high] = heights(step); return Math.abs(wrap(step.yaw - view.yaw)) <= reach(step) && view.pitch >= low && view.pitch <= high; };

/** Where the helper should go, one direction at a time: first the height, then around. They face the person, so the person's right is their left. */
export function walkHint(step, view) {
  const side = wrap(step.yaw - view.yaw), [low, high] = heights(step);
  if (view.pitch > high) return { text: step.pass === "above" ? "Raise the phone higher and point it down at their face" : "Raise the phone a little", arrow: "up" };
  if (view.pitch < low) return { text: step.pass === "below" ? "Lower the phone to chest height and point it up at their face" : "Lower the phone a little", arrow: "down" };
  if (Math.abs(side) <= reach(step)) return { text: "Hold still", arrow: null };
  const where = side > 0 ? "left" : "right";
  return { text: `${Math.abs(side) < 25 ? "Small step" : "Walk"} to your ${where.toUpperCase()}`, arrow: where };
}

/**
 * Decides when an instruction on the screen is also said out loud: once it has stood for a moment, when nothing else is being said,
 * and again after a while if it still isn't done.
 */
export class Speaker {
  constructor(settle = 600, again = 8000) { Object.assign(this, { settle, again, text: null, since: 0, said: null, saidAt: 0 }); }
  /** What to say now, or null. */
  next(shown, at, busy) {
    const text = shown?.replace(/[.,] Photo in \d+$/, "") ?? null;
    if (text !== this.text) { this.text = text; this.since = at; }
    if (!text || busy || at - this.since < this.settle || (text === this.said && at - this.saidAt < this.again)) return null;
    this.said = text;
    this.saidAt = at;
    return text;
  }
}

/** Keeps one instruction on the screen long enough to follow. "Hold still" comes at once, anything else has to last a moment first. */
export class Prompter {
  constructor(least = 1200, settle = 400) { Object.assign(this, { least, settle }); this.clear(); }
  clear() { this.shown = this.next = null; this.since = this.nextSince = 0; }
  update(order, at) {
    if (!this.shown || order.text === this.shown.text || order.text === "Hold still") {
      if (order.text !== this.shown?.text) this.since = at;
      this.shown = order;
      this.next = null;
      return order;
    }
    if (order.text !== this.next?.text) this.nextSince = at;
    this.next = order;
    if (at - this.since >= this.least && (at - this.nextSince >= this.settle || at - this.since >= 3 * this.least)) { this.shown = order; this.since = at; this.next = null; }
    return this.shown;
  }
}

/** What to fix in how the face sits in the picture. The face's place is in parts of the middle square. */
export function aimProblem(face, share, [least, most]) {
  if (share < least) return "Step closer";
  if (share > most) return "Step back";
  if (face.x < 0.22 || face.x > 0.78 || face.y < 0.26 || face.y > 0.76) return "Put their face in the oval";
  return null;
}

/** How soft a picture is, from 0 (crisp) to 1: how little changes when it is blurred again. The scale of the face must always be the same. */
export function softnessOf(rgba, size) {
  const g = new Float32Array(size * size), reach = 4;
  for (let i = 0; i < g.length; i += 1) g[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  const along = (step, across) => {
    let all = 0, kept = 0;
    for (let line = 8; line < size - 8; line += 1) {
      let sum = 0, before = null;
      const at = (i) => g[line * across + i * step];
      for (let i = 0; i < 2 * reach + 1; i += 1) sum += at(i);
      for (let i = reach; i < size - reach - 1; i += 1) {
        const blurred = sum / (2 * reach + 1);
        if (before !== null && i >= 8 && i < size - 8) {
          const change = Math.abs(at(i) - at(i - 1));
          all += change;
          kept += Math.min(change, Math.abs(blurred - before));
        }
        before = blurred;
        sum += at(i + reach + 1) - at(i - reach);
      }
    }
    return all ? kept / all : 1;
  };
  return Math.max(along(1, size), along(size, 1));
}

const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const linear = (v) => (v / 255) ** 2.2;

/** Skin color without its brightness, and how much light fell on it once the camera's settings are taken out. */
export function skinLight({ skin, iso, ms }) {
  if (!skin) return null;
  const [r, g, b] = skin.map(linear), light = 0.2126 * r + 0.7152 * g + 0.0722 * b, sum = r + g + b || 1;
  return { red: r / sum, blue: b / sum, light: iso && ms ? light / (iso * ms) : null };
}

/** Whether the light on the skin is different from an earlier photo from the same side. */
export function lightChanged(one, two, { color = 0.08, times = 1.7 } = {}) {
  const [a, b] = [skinLight(one), skinLight(two)];
  if (!a || !b) return false;
  if (Math.abs(a.red - b.red) > color || Math.abs(a.blue - b.blue) > color) return true;
  return !!(a.light && b.light) && Math.max(a.light / b.light, b.light / a.light) > times;
}

/** Photos the helper takes from above or below the face. */
const steep = (step) => step.pass === "above" || step.pass === "below";
const inPicture = (step) => step.pass !== "back" && step.pass !== "crown";

/** After a few tries, what a face can't help: some eyes always look half closed, and a side view has little to judge sharpness by. Never light or size. */
export function tolerated(step, { kind }, check, tries) {
  if (tries < 2) return false;
  if (kind === "blurry") return (Math.abs(step.yaw ?? 180) > 45 || steep(step)) && check.soft <= 0.6;
  return ["eyes", "mouth"].includes(kind) || (kind === "face" && Math.abs(step.pitch) > 0);
}

/**
 * Looks at a finished photo before it is kept. `check` is what was measured in it, `want` what this scan asks for.
 * Returns null when it is good, otherwise what is wrong and what to do.
 */
export function photoProblem(step, check, want, kept) {
  const side = Math.abs(step.yaw ?? 180), facing = side <= 45 && step.pass !== "crown";
  if (area(check.size) < 6e6) return { kind: "small", text: "The camera gave a small photo" };
  const dark = lightProblem(check);
  if (dark) return { kind: "dark", text: `${dark}. More light on the face` };
  // From above or below the tracker often loses the face, misjudges its size and takes lowered eyes for closed ones.
  const straight = !steep(step);
  if (facing && straight && !check.found) return { kind: "face", text: "The face wasn't in the photo" };
  if (check.found && inPicture(step) && check.face_px < want.pixels * (straight ? 1 : 0.8)) return { kind: "far", text: "The face was too small. Go closer" };
  if (check.found && facing) {
    if (straight && step.pass !== "hairline" && side <= 30) {
      if (check.blink > 0.5) return { kind: "eyes", text: "The eyes were closed" };
      if (check.mouth > 0.25) return { kind: "mouth", text: "Mouth closed, relaxed face" };
    }
    const first = kept.find((k) => k.skin && k.yaw === 0 && k.pitch === 0);
    // Light falls a little differently from every side, so only photos from nearly the same side are compared.
    const beside = kept.filter((k) => k.skin && k.pitch === step.pitch && Math.abs(k.yaw - step.yaw) <= 20 && k.pass !== "hairline").at(-1);
    if ((side <= 15 && step.pitch === 0 && first && lightChanged(first, check)) || (beside && lightChanged(beside, check, { times: 2.2 }))) return { kind: "light", text: "The light on the face changed" };
  }
  const others = kept.filter((k) => k.soft != null && k.pass !== "back" && k.pass !== "crown").map((k) => k.soft);
  // The back of a head has no eyes or lips to judge by.
  if (step.pass !== "back" && step.pass !== "crown" && check.soft != null && (check.soft > 0.6 || (others.length >= 4 && check.soft > median(others) + 0.12))) return { kind: "blurry", text: "That one was blurry" };
  return null;
}

/** Whether a head scan is good enough to build a face from. Works from what is stored, so older scans are judged too. */
export function headVerdict(frames, self) {
  if (!frames.length) return { good: false, over: false, problems: ["No photos yet"] };
  const problems = [], steps = self ? FACE_STEPS : AROUND_STEPS, has = new Set(frames.map((f) => f.bin));
  const count = (test) => frames.filter(test).length;
  const small = count((f) => !isBehind(f) && area(f.image_size) < 6e6), dark = count((f) => !isBehind(f) && lightProblem({ iso: f.iso, ms: f.exposure_ms, lens: f.check?.lens }));
  const times = frames.map((f) => Date.parse(f.taken_at) || 0).sort((a, b) => a - b), gap = Math.max(0, ...times.slice(1).map((t, i) => t - times[i]));
  if (frames.some((f) => !f.check)) problems.push("It comes from an older version of this app, which did not check photos");
  else if (frames.some((f) => !f.check.found && steps[f.bin]?.pitch === 0 && Math.abs(steps[f.bin].yaw) <= 30)) problems.push("Not every photo from the front shows the face");
  if (small) problems.push(`${small} photos are too small`);
  if (dark) problems.push(`${dark} photos were taken in too little light`);
  if (gap > 2 * SITTING_MS) problems.push("There was a long break in the middle");
  const fronts = frames.filter((f) => f.check?.skin && steps[f.bin]?.yaw === 0 && steps[f.bin]?.pitch === 0 && !["close", "hairline"].includes(steps[f.bin].pass));
  if (fronts.length > 1 && lightChanged({ ...fronts[0].check, iso: fronts[0].iso, ms: fronts[0].exposure_ms }, { ...fronts.at(-1).check, iso: fronts.at(-1).iso, ms: fronts.at(-1).exposure_ms })) problems.push("The light changed during the scan");
  const over = problems.length > 0; // Nothing taken later can repair these.
  const missing = (test, spare = 0) => Math.max(0, steps.filter((x, i) => test(x) && !has.has(i)).length - spare);
  const needed = (pass, spare) => missing((x) => WALK_STEPS.includes(x) && x.pass === pass, spare);
  const lacks = self
    ? missing((x) => x.pitch === 0 && !x.profile) + missing((x) => x.pitch > 0, 1) + missing((x) => x.pitch < 0, 1)
    : needed("level") + needed("back", 3) + needed("above", 1) + needed("below", 1);
  if (lacks) problems.push(`${lacks} needed ${lacks === 1 ? "photo is" : "photos are"} missing`);
  return { good: !problems.length, over, problems };
}
