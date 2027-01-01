// Phone-only storage. Answers the same requests as server.py, but keeps everything in this browser on this phone.
// There is no upload code here, and the page's own rules (see build_phone.py) stop it from contacting any address.

import { Zip, cleanJpeg, measureWav, sha256, sharpnessOf } from "./files.js";
import { AROUND_STEPS, FACE_STEPS, VERSION, headVerdict, posePhotos } from "./logic.js";
import script from "./script.js";

const SCOPES = ["body_likeness", "face_likeness", "voice_recording", "voice_synthesis"];
const NEEDS = { body: "body_likeness", head: "face_likeness", expressions: "face_likeness" };

let opened;
function db() {
  opened ??= new Promise((ok, no) => {
    const r = indexedDB.open("epic-capture", 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("people", { keyPath: "id" }); r.result.createObjectStore("files"); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { opened = undefined; no(new Error("This browser won't store files. Turn off Private Browsing and reload.")); };
  });
  return opened;
}

/** One all-or-nothing change. If Safari closes in the middle, the last finished photo or line is still intact. */
async function change(fn, mode = "readwrite") {
  const t = (await db()).transaction(["people", "files"], mode, { durability: "strict" });
  const done = new Promise((ok, no) => {
    t.oncomplete = ok;
    t.onabort = t.onerror = () => no(t.error?.name === "QuotaExceededError"
      ? new Error("This phone is out of space for scans. Save finished people to a file, delete them here, and try again.")
      : t.error ?? new Error("The phone could not save that. Try again."));
  });
  const get = (store, key) => new Promise((ok, no) => { const r = t.objectStore(store).get(key); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  let result;
  try { result = await fn({ people: t.objectStore("people"), files: t.objectStore("files"), get }); } catch (e) { done.catch(() => {}); try { t.abort(); } catch { /* Already over. */ } throw e; }
  await done;
  return result;
}

const read = (store, key) => change(({ get }) => get(store, key), "readonly");
const key = (id, path) => `${id}/${path}`;
const range = (id) => IDBKeyRange.bound(`${id}/`, `${id}/\uffff`);
const now = () => new Date().toISOString().replace(/\.\d+/, "");
const number = (x) => (Number.isFinite(x) ? x : null);

async function person(get, id) {
  const p = await get("people", id);
  if (!p) throw new Error("This person is no longer on this phone.");
  return p;
}

function allowed(scopes, section, pass) {
  if (section !== "portraits") return scopes[NEEDS[section]];
  return pass.startsWith("face_") ? scopes.face_likeness : scopes.body_likeness && (scopes.face_likeness || pass === "back");
}

/** JPEGs pass through untouched. Anything else the browser can show (PNG, HEIC) is saved again as a JPEG. */
async function asJpeg(blob) {
  const data = await blob.arrayBuffer(), [a, b] = new Uint8Array(data);
  if (a === 0xff && b === 0xd8) return data;
  const image = await createImageBitmap(blob), c = document.createElement("canvas");
  c.width = image.width; c.height = image.height;
  c.getContext("2d").drawImage(image, 0, 0);
  image.close();
  const made = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.95));
  if (!made) throw new Error("That picture is too big to convert. Use JPEG: iPhone Settings, Camera, Formats, Most Compatible.");
  return made.arrayBuffer();
}

async function measureSharpness(bytes) {
  const image = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }), { resizeWidth: 800, resizeQuality: "medium" });
  const c = document.createElement("canvas");
  c.width = image.width; c.height = image.height;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(image, 0, 0);
  image.close();
  return Math.round(sharpnessOf(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height) * 100) / 100;
}

const slug = (s) => s.normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24).replace(/-+$/, "") || "subject";

const routes = {
  async "GET start"() {
    const all = await change(({ people }) => new Promise((ok, no) => { const r = people.getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }), "readonly");
    all.sort((a, b) => b.manifest.created_at.localeCompare(a.manifest.created_at));
    return { script, people: all.map((p) => ({ id: p.id, name: p.manifest.subject.display_name, finished: !!p.saved_at, self: p.manifest.capture_mode === "self", scopes: p.manifest.consent.scopes })) };
  },

  async "POST people"(_, body) {
    const b = JSON.parse(body), text = (k) => String(b[k] ?? "").trim().slice(0, 500);
    const scopes = Object.fromEntries(SCOPES.map((k) => [k, b.scopes?.[k] === true]));
    scopes.voice_synthesis &&= scopes.voice_recording;
    if (!text("display_name") || !text("subject_name") || !text("use_note")) throw new Error("Fill in both names and what the scans are for.");
    if (!Object.values(scopes).some(Boolean)) throw new Error("Nothing was agreed to.");
    const self = b.self === true;
    if (self && !text("creator_name")) throw new Error("Fill in who this is for.");
    if (self && b.is_adult !== true) throw new Error("Scanning yourself is for adults only. If you're under 18, do it in person, together with a parent and the person who asked you.");
    if (b.is_adult !== true && !text("guardian_name")) throw new Error("A parent or guardian must sign.");
    if (b.height_m != null && !(b.height_m >= 0.5 && b.height_m <= 2.6)) throw new Error("Height must be between 50 and 260 cm.");
    if (b.height_m == null && (scopes.body_likeness || scopes.face_likeness)) throw new Error("Height is needed. It is the only thing that gives the model its real size.");
    const signature = Uint8Array.from(atob(b.signature_png), (c) => c.charCodeAt(0)).buffer;
    const created = now(), id = `${slug(text("display_name"))}_${created.replace(/[-:Z]/g, "").replace("T", "-")}`;
    const manifest = {
      format: "epic-capture-bundle", format_version: "1.1", bundle_id: crypto.randomUUID(), created_at: created,
      app: { name: "EPIC Capture Web", version: VERSION, build: "phone" },
      device: { model_id: b.device || "browser", os_version: b.os_version || "", has_lidar: false, has_truedepth: false }, units: "meters", capture_mode: self ? "self" : "assisted",
      subject: { slug: slug(text("display_name")), display_name: text("display_name"), height_m: b.height_m ?? null, clothing_note: text("clothing_note") },
      consent: {
        statement_version: text("statement_version"), statement_text: b.statement_text, subject_name: text("subject_name"), creator_name: text("creator_name") || null, is_adult: b.is_adult === true,
        guardian_name: text("guardian_name") || null, scopes, use_note: text("use_note"), signed_at: created, signature_file: "consent/signature.png", spoken_file: null,
      },
      sections: {},
    };
    await change(({ people, files }) => { people.add({ id, manifest, indexes: {}, saved_at: null }); files.put(signature, key(id, "consent/signature.png")); });
    navigator.storage?.persist?.().catch(() => {});
    return { id };
  },

  async "GET people/:id"([id]) {
    const { manifest, indexes, saved_at } = await change(({ get }) => person(get, id), "readonly");
    const frames = (s) => (indexes[s]?.frames ?? []).map((f) => ({ id: f.id, pass: f.pass, bin: f.bin, sharpness: f.sharpness, image_size: f.image_size, taken_at: f.taken_at, iso: f.iso, exposure_ms: f.exposure_ms, check: f.check, ...(f.view ? { view: f.view, reached: f.reached, shapes: f.shapes } : {}) }));
    return {
      id, sent: !!saved_at, name: manifest.subject.display_name, self: manifest.capture_mode === "self", creator: manifest.consent.creator_name, scopes: manifest.consent.scopes,
      done: { lens: indexes.head?.camera === "rear_telephoto" ? "telephoto" : "wide", body: frames("body"), head: frames("head"), expressions: frames("expressions"), portraits: (indexes.portraits?.shots ?? []).map((s) => s.id) },
      voice: {
        noise_floor_dbfs: indexes.voice?.noise_floor_dbfs ?? null,
        takes: Object.fromEntries((indexes.voice?.takes ?? []).filter((t) => t.selected).map((t) => [t.line_id, t])),
      },
    };
  },

  async "DELETE people/:id"([id]) {
    await change(({ people, files }) => { people.delete(id); files.delete(range(id)); });
    return { deleted: id };
  },

  async "POST people/:id/photo/:section"([id, section], blob, info) {
    const { bytes, ...lens } = cleanJpeg(await asJpeg(blob));
    const sharpness = await measureSharpness(bytes);
    const size = [lens.width, lens.height];
    const f = lens.focal35 ? lens.focal35 / 43.2666 * Math.hypot(...size) : null;
    const intrinsics = f ? [f, f, size[0] / 2, size[1] / 2] : null, intrinsics_source = f ? "approximate" : "none";
    return change(async ({ get, people, files }) => {
      const p = await person(get, id);
      if (!allowed(p.manifest.consent.scopes, section, info.pass)) throw new Error("They did not agree to this.");
      let name;
      if (section === "portraits") {
        const index = (p.indexes.portraits ??= { shots: [] });
        name = info.pass;
        index.shots = index.shots.filter((s) => s.id !== name);
        index.shots.push({ id: name, image: `portraits/images/${name}.jpg`, image_size: size, intrinsics, intrinsics_source, upright_rotation_cw_deg: lens.upright, distance_m: null, depth: null });
        p.manifest.sections.portraits = { index: "portraits/portraits.json", count: index.shots.length };
      } else {
        const index = (p.indexes[section] ??= { section, camera: info.lens === "front" || p.manifest.capture_mode === "self" ? "front_wide" : info.lens === "telephoto" ? "rear_telephoto" : "rear_wide", pose_space: "none", exposure_locked: false, white_balance_locked: false, frames: [] });
        name = String(Math.max(-1, ...index.frames.map((x) => Number(x.id))) + 1).padStart(6, "0");
        index.white_balance_locked ||= info.white_balance_locked === true;
        index.frames.push({
          id: name, pass: info.pass, timestamp_s: number(info.timestamp_s) ?? 0, image: `${section}/images/${name}.jpg`, image_size: size, intrinsics, intrinsics_source,
          camera_to_pose_space: null, upright_rotation_cw_deg: lens.upright, exposure_ms: lens.exposure ? lens.exposure * 1000 : null, iso: lens.iso, tracking: "none",
          sharpness, heading_deg: number(info.heading_deg), elevation_deg: number(info.elevation_deg), taken_at: now(), bin: info.bin ?? null, head_pose: info.head_pose ?? null, check: info.check ?? null, torch: info.torch === true, depth: null, face: null,
          ...(section === "expressions" && info.view ? { camera: "front_wide", mirrored: false, view: info.view, reached: info.reached, strength: info.strength, shapes: info.shapes, points: info.points, points_image_size: info.points_image_size } : {}),
        });
        p.manifest.sections[section] = { index: `${section}/frames.json`, count: index.frames.length };
      }
      p.saved_at = null;
      files.put(bytes.buffer, key(id, `${section}/images/${name}.jpg`));
      people.put(p);
      return { id: name, size, sharpness };
    });
  },

  async "DELETE people/:id/photo/:section/:photo"([id, section, photo]) {
    return change(async ({ get, people, files }) => {
      const p = await person(get, id), index = p.indexes[section];
      const gone = (index?.frames ?? []).filter((f) => photo === "all" || f.id === photo);
      if (!gone.length) return { deleted: 0 };
      index.frames = index.frames.filter((f) => !gone.includes(f));
      gone.forEach((f) => files.delete(key(id, f.image)));
      if (index.frames.length) p.manifest.sections[section].count = index.frames.length;
      else delete p.manifest.sections[section];
      p.saved_at = null;
      people.put(p);
      return { deleted: gone.length };
    });
  },

  async "POST people/:id/voice"([id], wav, info) {
    const { count, ...levels } = measureWav(wav);
    if (count < 4800) throw new Error("The recording is empty. Record it again.");
    return change(async ({ get, people, files }) => {
      const p = await person(get, id);
      if (!p.manifest.consent.scopes.voice_recording) throw new Error("They did not agree to this.");
      const index = (p.indexes.voice ??= {
        sample_rate_hz: 48000, channels: 1, bit_depth: 24, script_file: "voice/script.json", input_device: "", processing: "none",
        room_tone_file: null, noise_floor_dbfs: null, takes: [],
      });
      Object.assign(index, { input_device: info.input_device || "browser microphone", processing: info.raw ? "none" : "browser", track_settings: info.track_settings });
      let result, path;
      if (info.line_id === "room_tone") {
        path = "voice/room_tone.wav";
        Object.assign(index, { room_tone_file: path, noise_floor_dbfs: levels.rms_dbfs });
        result = { noise_floor_dbfs: levels.rms_dbfs };
      } else {
        const same = index.takes.filter((t) => t.line_id === info.line_id), take = Math.max(0, ...same.map((t) => t.take)) + 1;
        same.forEach((t) => { t.selected = false; });
        path = `voice/takes/${info.line_id}_t${String(take).padStart(2, "0")}.wav`;
        result = { line_id: info.line_id, take, file: path, selected: true, duration_s: Math.round(count / 48) / 1000, ...levels, recorded_at: now() };
        index.takes.push(result);
      }
      const lines = index.takes.filter((t) => t.selected).length;
      if (lines) p.manifest.sections.voice = { index: "voice/index.json", count: lines };
      p.saved_at = null;
      files.put(wav, key(id, path));
      people.put(p);
      return result;
    });
  },
};

export { sha256 };

export async function local(method, path, body, info = {}) {
  const parts = path.split("/");
  for (const [route, fn] of Object.entries(routes)) {
    const [m, pattern] = route.split(" "), want = pattern.split("/");
    if (m === method && want.length === parts.length && want.every((w, i) => w.startsWith(":") || w === parts[i])) {
      return fn(parts.filter((_, i) => want[i].startsWith(":")), body, info);
    }
  }
  throw new Error("Unknown request.");
}

export const markSaved = (id) => change(async ({ get, people }) => { const p = await person(get, id); p.saved_at = now(); people.put(p); });

/**
 * Plans the zip files for a person. Big scans are split so the phone never has to hold them whole.
 * With a list of sections only those are packed, no file is ever bigger than partSize, and recordings don't share a file with photos.
 */
export async function planExport(id, partSize, only = null) {
  const { manifest, indexes } = await change(({ get }) => person(get, id), "readonly"), capped = !!only;
  for (const name of only ? [...Object.keys(indexes), ...Object.keys(manifest.sections)] : []) if (!only.includes(name)) { delete manifest.sections[name]; delete indexes[name]; }
  if (!Object.keys(manifest.sections).length) throw new Error("There is nothing to save yet.");
  const json = (x) => new TextEncoder().encode(JSON.stringify(x)).buffer;
  const small = new Map([["manifest.json", json(manifest)]]);
  for (const [name, index] of Object.entries(indexes)) {
    if (manifest.sections[name]) small.set(manifest.sections[name].index, json(name === "head" ? { ...index, verdict: headVerdict(index.frames, manifest.capture_mode === "self") } : index));
  }
  if (manifest.sections.voice) small.set("voice/script.json", json(script));
  const listed = [
    manifest.consent.signature_file, indexes.voice?.room_tone_file, ...(indexes.voice?.takes ?? []).map((t) => t.file),
    ...(indexes.portraits?.shots ?? []).map((s) => s.image),
    ...["body", "head", "expressions"].flatMap((s) => (indexes[s]?.frames ?? []).map((f) => f.image)),
  ].filter(Boolean);
  const paths = manifest.sections.voice ? listed : listed.filter((f) => !f.startsWith("voice/"));
  if (capped) paths.sort((a, b) => a.startsWith("voice/") - b.startsWith("voice/"));
  const sums = [];
  const spare = 300 * (paths.length + 10); // The checksums and the zip's own lists.
  let next = 0, part = 0, finished = false, waiting = null;
  return {
    get done() { return finished; },
    /** Builds the next zip. */
    async build(progress) {
      const zip = new Zip();
      let holds = null;
      part += 1;
      const put = async (path, buffer) => { sums.push([path, await sha256(buffer)]); zip.add(`${id}/${path}`, buffer); };
      if (part === 1) for (const [path, buffer] of small) await put(path, buffer);
      while (next < paths.length && zip.size < partSize) {
        const voice = paths[next].startsWith("voice/");
        if (capped && voice && holds === "photos") break;
        const buffer = waiting ?? await read("files", key(id, paths[next]));
        if (!buffer) throw new Error(`${paths[next]} is missing on this phone, so the scan can't be saved whole.`);
        waiting = null;
        if (capped && holds && zip.size + buffer.byteLength + spare > partSize) { waiting = buffer; break; }
        if (!paths[next].startsWith("consent/")) holds = voice ? "voice" : "photos";
        await put(paths[next], buffer);
        next += 1;
        progress(next / paths.length);
      }
      if (next === paths.length) {
        sums.sort(([a], [b]) => (a < b ? -1 : 1));
        zip.add(`${id}/files.sha256`, new TextEncoder().encode(sums.map(([p, s]) => `${s}  ${p}\n`).join("")).buffer);
        finished = true;
      }
      if (capped) return { name: `${id}_rest_part${part}.zip`, blob: zip.blob(), holds };
      const only = finished && part === 1;
      return { name: only ? `${id}.zip` : `${id}_part${part}.zip`, blob: zip.blob() };
    },
  };
}

/** The photos the face is built from: the sharpest one of each head position. Scans from before there were positions keep all. */
export function facePhotos(frames) {
  const best = new Map();
  for (const f of frames) if (f.pass !== "free" && Number.isInteger(f.bin) && !(best.get(f.bin)?.sharpness >= f.sharpness)) best.set(f.bin, f);
  return best.size ? [...best.values()].sort((a, b) => a.bin - b.bin) : frames;
}

/**
 * One file under `limit` bytes with only the face photos or only the expressions, small enough to attach in a chat. It is a bundle like any other.
 * Photos stay untouched when they fit. Otherwise the ones the likeness depends on, from the front, close up and straight from the side for the ears, keep all their
 * pixels and are compressed no more than needed. The others only give the shape, so they are saved at half the width and height.
 */
export async function faceFile(id, limit, progress, section = "head") {
  const { manifest, indexes } = await change(({ get }) => person(get, id), "readonly");
  const faces = section === "expressions", all = indexes[section]?.frames ?? [], frames = faces ? posePhotos(all) : facePhotos(all);
  if (!frames.length) throw new Error("There are no face photos in this scan yet.");
  const load = async (path) => {
    const buffer = await read("files", key(id, path));
    if (!buffer) throw new Error(`${path} is missing on this phone.`);
    return buffer;
  };
  const signature = manifest.consent.signature_file, signed = signature ? await load(signature) : null;
  const room = limit - (signed?.byteLength ?? 0) - 60_000 - (faces ? 25_000 : 2_000) * frames.length; // The lists and the consent.
  const self = manifest.capture_mode === "self", steps = self ? FACE_STEPS : AROUND_STEPS;
  const main = frames.map((f) => { if (faces) return f.view === "front"; const x = steps[f.bin]; return !!x && (x.pass === "close" || x.id === "above_0" || x.profile || (x.pitch === 0 && (Math.abs(x.yaw) <= 45 || Math.abs(x.yaw) === 90) && !["end", "hairline"].includes(x.pass))); });
  const of = (i, q) => (main[i] ? q : Math.min(0.85, q + 0.05)), size = (i) => (main[i] || !main.includes(true) ? 1 : 0.5);
  let photos = [], total = 0, quality = null;
  for (const f of frames) total += (await load(f.image)).byteLength;

  if (total > room) {
    const canvas = document.createElement("canvas"), g = canvas.getContext("2d");
    g.imageSmoothingQuality = "high";
    const squeeze = async (i, q) => {
      const f = frames[i];
      const picture = await createImageBitmap(new Blob([await load(f.image)], { type: "image/jpeg" }));
      const [w, hgt] = [picture.width, picture.height].map((v) => Math.round(v * size(i)));
      if (canvas.width !== w || canvas.height !== hgt) { canvas.width = w; canvas.height = hgt; g.imageSmoothingQuality = "high"; }
      g.drawImage(picture, 0, 0, w, hgt);
      picture.close();
      const blob = await new Promise((ok) => canvas.toBlob(ok, "image/jpeg", q));
      if (!blob) throw new Error("The phone ran out of memory. Close other apps and try again.");
      return blob.arrayBuffer();
    };
    // A few photos of each kind tell how much is needed. Then all of them, and once more if that was a bit off.
    const tries = Array.from({ length: 34 }, (_, i) => (96 - 2 * i) / 100);
    const pick = (kind) => { const l = frames.map((_, i) => i).filter((i) => main[i] === kind); return [...new Set([0, l.length >> 1, l.length - 1].map((k) => l[k]))].filter((i) => i !== undefined).map((i) => [i, l.length]); };
    const some = [pick(true), pick(false)];
    let at = 0;
    for (let end = tries.length - 1; at < end;) {
      const middle = Math.floor((at + end) / 2);
      let sum = 0;
      for (const kind of some) for (const [i, many] of kind) sum += (await squeeze(i, of(i, tries[middle]))).byteLength / kind.length * many;
      if (sum < room * 0.95) end = middle;
      else at = middle + 1;
    }
    for (; ; at += 1) {
      if (at === tries.length) throw new Error("These photos don't fit into one file. Use the button for everything in parts instead.");
      quality = tries[at];
      photos = [];
      total = 0;
      for (const i of frames.keys()) {
        const buffer = await squeeze(i, of(i, quality));
        photos.push(buffer);
        total += buffer.byteLength;
        progress(photos.length / frames.length);
        if (total > room) break;
      }
      if (total <= room) break;
    }
    canvas.width = canvas.height = 0; // Safari holds on to the memory otherwise.
  } else for (const f of frames) photos.push(await load(f.image));

  const json = (x) => new TextEncoder().encode(JSON.stringify(x)).buffer, zip = new Zip(), sums = [];
  const put = async (path, buffer) => { sums.push([path, await sha256(buffer)]); zip.add(`${id}/${path}`, buffer); };
  await put("manifest.json", json({ ...manifest, sections: { [section]: { ...manifest.sections[section], count: frames.length } } }));
  if (signed) await put(signature, signed);
  await put(`${section}/frames.json`, json({ ...indexes[section], ...(faces ? {} : { verdict: headVerdict(all, self) }), frames: frames.map((f, i) => {
    if (!quality) return f;
    const k = size(i), image_size = f.image_size.map((v) => Math.round(v * k));
    return { ...f, image_size, intrinsics: f.intrinsics?.map((v) => v * k) ?? null, recompressed: of(i, quality), scaled: k };
  }) }));
  for (const [i, f] of frames.entries()) await put(f.image, photos[i]);
  sums.sort(([a], [b]) => (a < b ? -1 : 1));
  zip.add(`${id}/files.sha256`, new TextEncoder().encode(sums.map(([p, s]) => `${s}  ${p}\n`).join("")).buffer);
  const blob = zip.blob();
  if (blob.size > limit) throw new Error("This came out too big for one file. Use the button for everything in parts instead.");
  return { name: `${id}_${faces ? "expressions" : "face"}.zip`, blob, photos: frames.length, quality };
}

/** Size and camera settings of a photo that isn't kept. */
export async function readPhoto(blob) {
  const { width, height, iso, exposure } = cleanJpeg(await asJpeg(blob));
  return { size: [width, height], iso, ms: exposure ? exposure * 1000 : null };
}
