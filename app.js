import { Coverage, Steady, cameraDirection, encodeWav, isBlurred, takeProblem } from "./logic.js";
import { music } from "./music.js";

const CONSENT_VERSION = "1";
const CONSENT_TEXT = "I agree to be scanned and recorded by the person named as creator, for characters in the games described below. I chose which parts I agree to: my body, my face, recordings of my voice, and an AI voice made from those recordings. Nothing I left off may be used. I can change my mind later by telling the creator, who will then delete my files and stop making anything new from them. My files must not be sold, posted publicly, or used to make me appear to say or do something outside those games without asking me again.";

const EXPRESSIONS = [
  ["neutral", "Relaxed face, mouth closed"], ["smile", "Big smile with teeth"], ["jaw_open", "Mouth wide open"],
  ["brows_up", "Eyebrows raised"], ["brows_down", "Hard frown with the eyebrows"], ["eyes_closed", "Eyes gently closed"],
  ["pucker", "Lips puckered like a kiss"], ["cheeks_puffed", "Cheeks puffed out"], ["sneer", "Nose wrinkled"],
  ["teeth", "Teeth together, all showing"],
];
const PORTRAITS = [
  ["front", "Whole body, facing you"], ["left", "Whole body, their left side toward you"], ["back", "Whole body, from behind"],
  ["right", "Whole body, their right side toward you"], ["front_left", "Whole body, between front and their left"],
  ["front_right", "Whole body, between front and their right"], ["face_front", "Head and neck, facing you"],
  ["face_left", "Head and neck, their left profile"], ["face_right", "Head and neck, their right profile"],
];

// ---------- small helpers ----------

// "pc": served by server.py, scans go to the PC. "phone": a plain web page, scans stay in this browser.
const PHONE = document.querySelector('meta[name="epic-mode"]')?.content === "phone";
const store = PHONE ? await import("./local.js") : null;
const app = document.getElementById("app");
let leave = () => {};

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter((x) => x != null && x !== false));
  return el;
}

/** A screen that uses the camera or microphone: no music, no effects. */
function show(...kids) {
  music.stop();
  document.body.className = "";
  render(kids);
}

/** Every other screen. */
function menu(...kids) {
  document.body.className = "menu";
  render(kids);
  music.play();
}

function render(kids) {
  leave();
  leave = () => {};
  app.replaceChildren(...kids.flat().filter((x) => x != null && x !== false));
  scrollTo(0, 0);
}

let toastTimer;
function toast(text) {
  const t = document.getElementById("toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 7000);
}

const attempt = (fn) => async (...args) => {
  try { return await fn(...args); } catch (e) { toast(e.message || String(e)); }
};

// The code comes from the QR link. It is kept for this tab only, so a reload still works.
const code = location.hash.slice(1) || sessionStorage.getItem("code") || "";
if (location.hash) {
  sessionStorage.setItem("code", code);
  history.replaceState(null, "", "/");
}

async function api(method, path, body, info) {
  if (PHONE) return store.local(method, path, body, info);
  let r;
  try {
    r = await fetch(`api/${path}`, {
      method, body, headers: { "X-Epic-Code": code, ...(info && { "X-Epic-Info": JSON.stringify(info) }) },
    });
  } catch {
    throw Object.assign(new Error("Can't reach the PC. Check that its window is open and the phone is on the same Wi-Fi."), { offline: true });
  }
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out.error || `The PC answered ${r.status}.`);
  return out;
}

/** An in-page question. Resolves true for yes. */
function ask(question, yes) {
  return new Promise((ok) => {
    const box = h("dialog", { onclose: () => { box.remove(); ok(box.returnValue === "yes"); } }, h("p", {}, question),
      h("button", { class: "stop wide", onclick: () => box.close("yes") }, yes), h("button", { class: "wide", onclick: () => box.close("") }, "Cancel"));
    document.body.append(box);
    box.showModal();
  });
}

/** Sends photos in order in the background. Nothing is dropped when the Wi-Fi hiccups. */
const outbox = {
  jobs: [], busy: false, listeners: new Set(),
  add(job) { this.jobs.push(job); this.tell(); this.run(); },
  tell() { this.listeners.forEach((f) => f()); },
  async run() {
    if (this.busy) return;
    this.busy = true;
    while (this.jobs.length) {
      const job = this.jobs[0];
      try {
        const result = await api("POST", job.path, job.blob, job.info);
        this.jobs.shift();
        await job.done?.(result);
      } catch (e) {
        if (e.offline) {
          toast(e.message);
          await new Promise((r) => setTimeout(r, 3000));
        } else {
          this.jobs.shift();
          job.failed?.(e);
          toast(e.message);
        }
      }
      this.tell();
    }
    this.busy = false;
    this.tell();
  },
  async empty() { while (this.jobs.length || this.busy) await new Promise((r) => setTimeout(r, 100)); },
};
addEventListener("beforeunload", (e) => { if (outbox.jobs.length) e.preventDefault(); });

let wake;
async function keepAwake(on) {
  try {
    if (on) wake = await navigator.wakeLock?.request("screen");
    else { await wake?.release(); wake = null; }
  } catch { /* The screen may dim. Not worth stopping for. */ }
}

// ---------- first screen ----------

let logoShown = false;

/** The logo. When the app opens, one white logo appears and its trail springs out behind it. Tap it to see that again. */
function logo() {
  const still = h("img", { src: "./logo.webp", alt: "Epic Clique", width: 999, height: 1000 });
  const mark = h("div", { class: "mark" }, Array.from({ length: 7 }, () => h("i")), still);
  const play = async () => {
    const layers = new Image();
    layers.src = "./logo-layers.webp";
    try { await Promise.all([layers.decode(), still.decode()]); } catch { /* Then the finished logo just shows. */ }
    mark.classList.remove("wait", "play");
    void mark.offsetWidth; // Restarts the animation.
    if (layers.naturalWidth) mark.classList.add("play");
  };
  mark.addEventListener("click", play);
  if (!logoShown) { mark.classList.add("wait"); play(); }
  logoShown = true;
  return mark;
}

let script;

const home = attempt(async () => {
  const start = await api("GET", "start");
  script = start.script;
  const label = () => `Music ${music.on ? "on" : "off"}`;
  menu(
    h("header", { class: "brand" }, logo(),
      h("h1", {}, "3D Capture Studio"), h("p", {}, "Body / Face / Voice")),
    PHONE ? h("p", { class: "dim" }, "Scans, recordings and signatures stay on this phone. This page has no upload. They only leave when you save a file.")
      : h("p", { class: "dim" }, "Everything goes straight to your PC. Nothing is kept on this phone or sent anywhere else."),
    PHONE && !(navigator.standalone || matchMedia("(display-mode: standalone)").matches) ? h("p", { class: "statement" }, h("b", {}, "Do this first: "),
      "tap Safari's Share button, choose Add to Home Screen, and open 3D Capture from there. Scans made in this tab don't move over. In a normal tab the iPhone can clear unsaved scans after about a week without opening this page, and a private tab loses them when it closes.") : null,
    h("button", { class: "go wide", onclick: consentScreen }, "Add a person"),
    start.people.length ? h("h2", {}, "People") : null,
    start.people.map((p) => h("button", { class: "item", onclick: () => person(p.id) },
      h("span", {}, p.name, h("small", {}, PHONE ? (p.finished ? "Saved to a file" : "Only on this phone, not saved to a file yet") : p.finished ? "Finished" : "In progress")), "›")),
    h("button", { class: "wide quiet", onclick: (e) => { music.toggle(); e.target.textContent = label(); } }, label()),
  );
});

// ---------- consent ----------

function consentScreen() {
  const field = (label, props = {}) => {
    const input = h("input", { type: "text", autocomplete: "off", ...props });
    return [input, h("label", { class: "field" }, h("span", {}, label), input)];
  };
  const check = (label, on = false) => {
    const input = h("input", { type: "checkbox", checked: on });
    return [input, h("label", { class: "check" }, input, label)];
  };
  const [name, nameF] = field("Name for the files");
  const [height, heightF] = field("Height in cm, exactly as they will be scanned: same shoes, same hair. Barefoot is best. Stand against a wall, rest a book flat on the head, measure from the floor to the book", { type: "number", inputMode: "decimal", step: "0.1" });
  const [clothes, clothesF] = field("What they are wearing");
  const [use, useF] = field("What this is for (which games)");
  const [body, bodyC] = check("Scan my body");
  const [face, faceC] = check("Scan my face");
  const [voice, voiceC] = check("Record my voice");
  const [ai, aiC] = check("Make an AI voice from my recordings");
  const [adult, adultC] = check("I am 18 or older");
  const [full, fullF] = field("Your full name");
  const [guardian, guardianF] = field("Parent or guardian's full name");
  const signLabel = h("h2", {}, "Sign here");
  const pad = h("canvas", { class: "sign", width: 960, height: 450, "aria-label": "Signature" });
  const pen = pad.getContext("2d");
  let points = 0;
  const wipe = () => { pen.fillStyle = "#fff"; pen.fillRect(0, 0, 960, 450); points = 0; };
  wipe();
  const at = (e) => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) * 960 / r.width, (e.clientY - r.top) * 450 / r.height]; };
  pad.addEventListener("pointerdown", (e) => { pad.setPointerCapture(e.pointerId); pen.beginPath(); pen.moveTo(...at(e)); });
  pad.addEventListener("pointermove", (e) => {
    if (!pad.hasPointerCapture(e.pointerId)) return;
    Object.assign(pen, { lineWidth: 7, lineCap: "round", lineJoin: "round", strokeStyle: "#000" });
    pen.lineTo(...at(e));
    pen.stroke();
    points += 1;
  });
  const sync = () => {
    if (!voice.checked) ai.checked = false;
    ai.disabled = !voice.checked;
    guardianF.hidden = adult.checked;
    signLabel.textContent = adult.checked ? "Sign here" : "Parent or guardian signs here";
  };
  [voice, adult].forEach((x) => x.addEventListener("change", sync));
  sync();

  const save = attempt(async () => {
    if (points < 8) throw new Error("A signature is needed.");
    const cm = parseFloat(height.value);
    const made = await api("POST", "people", JSON.stringify({
      display_name: name.value, height_m: Number.isFinite(cm) ? cm / 100 : null, clothing_note: clothes.value, use_note: use.value,
      subject_name: full.value, is_adult: adult.checked, guardian_name: adult.checked ? null : guardian.value,
      scopes: { body_likeness: body.checked, face_likeness: face.checked, voice_recording: voice.checked, voice_synthesis: ai.checked },
      statement_version: CONSENT_VERSION, statement_text: CONSENT_TEXT, device: /iPhone/.test(navigator.userAgent) ? "iPhone" : "browser",
      os_version: navigator.userAgent.match(/Version\/([\d.]+)/)?.[1] ?? "", signature_png: pad.toDataURL("image/png").split(",")[1],
    }));
    await person(made.id);
  });

  menu(
    h("h1", {}, "New person"), h("h2", {}, "You fill this in"), nameF, heightF, clothesF, useF,
    h("h2", {}, "Now hand the phone to them"), h("p", { class: "statement" }, CONSENT_TEXT),
    bodyC, faceC, voiceC, aiC, fullF, adultC, guardianF, signLabel, pad,
    h("div", { class: "row" }, h("button", { class: "wide", onclick: wipe }, "Clear signature")),
    h("button", { class: "go wide", onclick: save }, "Agree and start"),
    h("button", { class: "wide", onclick: home }, "Cancel"),
  );
}

// ---------- one person ----------

const person = attempt(async (id) => {
  const s = await api("GET", `people/${id}`);
  const yes = s.scopes;
  const portraits = PORTRAITS.filter(([p]) => (p.startsWith("face_") ? yes.face_likeness : yes.body_likeness && (yes.face_likeness || p === "back")));
  const row = (n, title, note, ok, go) => h("button", { class: `item module m${n}`, disabled: !ok, onclick: go },
    h("b", {}, `0${n}`), h("span", {}, title, h("small", {}, ok ? note : "They did not agree to this")), "›");
  const count = (k) => s.done[k].length;
  menu(
    h("h1", {}, s.name),
    row(1, "Body scan", `${count("body")} of about 72 photos`, yes.body_likeness, () => orbit(s, "body")),
    row(2, "Head scan", `${count("head")} of about 45 photos`, yes.face_likeness, () => orbit(s, "head")),
    row(3, "Portraits", `${count("portraits")} of ${portraits.length} photos`, portraits.length > 0, () => poses(s, "portraits", portraits)),
    row(4, "Expressions", `${new Set(s.done.expressions.map((f) => f.pass)).size} of ${EXPRESSIONS.length} faces`, yes.face_likeness, () => poses(s, "expressions", EXPRESSIONS)),
    row(5, "Voice script", `${Object.keys(s.voice.takes).length} of ${script.lines.length} lines`, yes.voice_recording, () => voiceScreen(s)),
    h("button", {
      class: "go wide", onclick: attempt(async (e) => {
        e.target.disabled = true;
        try {
          await outbox.empty();
          if (PHONE) return await saveScreen(s);
          const done = await api("POST", `people/${id}/finish`);
          menu(h("h1", {}, "Saved on your PC"), h("p", {}, `${done.files} files, all checked, in:`), h("p", { class: "statement" }, done.folder),
            h("button", { class: "go wide", onclick: home }, "Done"));
        } finally { e.target.disabled = false; }
      }),
    }, PHONE ? "Save to a file" : "Finish and save"),
    h("button", { class: "wide", onclick: home }, "Back"),
    h("button", {
      class: "wide", onclick: attempt(async () => {
        const where = PHONE ? "this phone? If you haven't saved the file, the scan is gone for good. Files you saved stay" : "the PC? This can't be undone";
        if (!await ask(`Delete everything of ${s.name} from ${where}.`, "Delete")) return;
        await api("DELETE", `people/${id}`);
        await home();
      }),
    }, "Delete this person"),
  );
});

/** Turns a scan into one or more zip files for the Files app. */
async function saveScreen(s) {
  const plan = await store.planExport(s.id);
  const status = h("p", { role: "status" }), bar = h("progress", { max: 1 }), actions = h("div", {});
  let url;
  const free = () => { if (url) URL.revokeObjectURL(url); url = null; };
  const next = attempt(async () => {
    free();
    actions.replaceChildren();
    bar.hidden = false;
    status.textContent = "Packing. Keep this page open.";
    const { name, blob } = await plan.build((f) => { bar.value = f; });
    bar.hidden = true;
    url = URL.createObjectURL(blob);
    status.textContent = `${name} is ready (${Math.max(1, Math.round(blob.size / 1e6))} MB).`;
    const after = h("button", {
      class: "wide", hidden: true, onclick: plan.done ? attempt(async () => { await store.markSaved(s.id); await home(); }) : next,
    }, plan.done ? "It's in Files, I'm done" : "It's in Files, make the next part");
    // The share sheet lets the person pick the folder. Not every browser has it, so a plain download stays available.
    const file = new File([blob], name, { type: "application/zip" }), sharing = navigator.canShare?.({ files: [file] });
    actions.replaceChildren(...[
      sharing ? h("button", { class: "go wide", onclick: attempt(async () => {
        try { await navigator.share({ files: [file] }); after.hidden = false; } catch (e) { if (e.name !== "AbortError") throw e; }
      }) }, "Save this file") : null,
      h("a", { class: sharing ? "button wide" : "button go wide", href: url, download: name, onclick: () => { after.hidden = false; } }, sharing ? "Download instead" : "Save this file"),
      after,
    ].filter(Boolean));
  });
  menu(h("h1", {}, "Save to a file"),
    h("div", { class: "statement" }, h("b", {}, "Keep it private: "), "choose Save to Files, then On My iPhone. A folder under iCloud Drive gets uploaded to your own Apple account."),
    status, bar, actions,
    h("p", { class: "dim" }, "The scan also stays here until you delete it. The file isn't locked with a password, so only share it with people who should have it."),
    h("button", { class: "wide", onclick: () => person(s.id) }, "Back"));
  leave = free;
  await next();
}

// ---------- camera ----------

const camera = {
  stream: null, still: null, options: undefined, whiteBalanceLocked: false,

  async open(video) {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Safari is not allowing the camera on this page. Use the iPhone Camera button below.");
    const want = (extra) => navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: 4032 }, height: { ideal: 3024 }, ...extra } });
    this.stream = await want({ facingMode: { ideal: "environment" } });
    // The combined camera can switch lenses in the middle of a scan. The plain back camera can't.
    const plain = (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === "videoinput" && /^back camera$/i.test(d.label));
    if (plain && this.stream.getVideoTracks()[0].getSettings().deviceId !== plain.deviceId) {
      this.close();
      this.stream = await want({ deviceId: { exact: plain.deviceId } });
    }
    video.srcObject = this.stream;
    await video.play();
    this.video = video;
    const track = this.stream.getVideoTracks()[0];
    this.still = "ImageCapture" in window ? new ImageCapture(track) : null;
    this.options = undefined;
    try {
      const can = await this.still?.getPhotoCapabilities();
      if (can?.imageWidth?.max) this.options = { imageWidth: can.imageWidth.max, imageHeight: can.imageHeight.max };
    } catch { /* Fall back to the browser's own choice of size. */ }
  },

  /** Keeps colors the same all the way around, where Safari allows it. */
  async lock() {
    const track = this.stream?.getVideoTracks()[0];
    this.whiteBalanceLocked = false;
    try {
      if (track?.getCapabilities?.().whiteBalanceMode?.includes("manual")) {
        await track.applyConstraints({ advanced: [{ whiteBalanceMode: "manual" }] });
        this.whiteBalanceLocked = track.getSettings().whiteBalanceMode === "manual";
      }
    } catch { /* Not offered on this iPhone. */ }
  },

  async shoot() {
    if (this.still?.takePhoto) {
      for (const options of this.options ? [this.options, undefined] : [undefined]) {
        try { return await this.still.takePhoto(options); } catch { this.options = undefined; }
      }
      this.still = null;
    }
    const c = h("canvas", { width: this.video.videoWidth, height: this.video.videoHeight });
    c.getContext("2d").drawImage(this.video, 0, 0);
    return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("The photo failed. Try again."))), "image/jpeg", 0.97));
  },

  close() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  },
};

/** A button that opens the iPhone's own camera or photo library. It always gives full-quality pictures. */
function picker(label, { many = false }, onFiles) {
  const input = h("input", { type: "file", accept: "image/jpeg", multiple: many });
  if (!many) input.setAttribute("capture", "environment");
  input.addEventListener("change", () => { onFiles([...input.files]); input.value = ""; });
  return h("label", { class: "button wide" }, label, input);
}

const megapixels = (size) => Math.round(size[0] * size[1] / 1e5) / 10;
const lowQuality = (size) => (size[0] * size[1] < 6e6
  ? `Safari is only giving ${megapixels(size)} megapixel photos here. Use the iPhone Camera button instead for real quality.` : "");

// ---------- walking around someone ----------

function orbit(s, section) {
  const body = section === "body";
  const cover = body ? Coverage.body() : Coverage.head();
  const steady = new Steady();
  const sharp = s.done[section].map((f) => f.sharpness);
  let saved = s.done[section].length, running = false, shooting = false, isSteady = false, now = null, sensors = false, closed = false;

  const video = h("video", { muted: true, playsInline: true, autoplay: true });
  const say = h("div", { class: "say", role: "status" }, "Starting the camera");
  const dial = h("canvas", { width: 260, height: 260, "aria-hidden": "true" });
  const stage = h("div", { class: "stage" }, video, h("div", { class: "cross" }), say, dial);
  const info = h("p", {}), warn = h("p", { class: "bad" });
  const main = h("button", { class: "go wide", disabled: true, onclick: attempt(async () => (running ? stop() : begin())) }, "Start");

  const refresh = () => {
    info.textContent = `${saved} photos saved` + (outbox.jobs.length ? `, ${outbox.jobs.length} on their way` : "");
    drawDial(dial, cover, now);
  };
  outbox.listeners.add(refresh);

  const send = (blob, details, cell) => outbox.add({
    path: `people/${s.id}/photo/${section}`, blob, info: details,
    async done(r) {
      if (cell && isBlurred(r.sharpness, sharp)) {
        cover.clear(cell);
        await api("DELETE", `people/${s.id}/photo/${section}/${r.id}`);
        return;
      }
      sharp.push(r.sharpness);
      saved += 1;
      warn.textContent = lowQuality(r.size);
    },
    failed() { if (cell) cover.clear(cell); },
  });

  const onTurn = (e) => {
    if (e.alpha == null) return;
    sensors = true;
    now = cameraDirection(e.alpha, e.beta, e.gamma);
    if (running) step();
    else drawDial(dial, cover, now);
  };
  const onMove = (e) => {
    const r = e.rotationRate, a = e.acceleration;
    if (r) isSteady = steady.update(Math.hypot(r.alpha, r.beta, r.gamma), Math.hypot(a?.x ?? 0, a?.y ?? 0, a?.z ?? 0), performance.now());
  };

  async function begin() {
    // Safari only asks for motion access straight after a tap.
    if (typeof DeviceMotionEvent !== "undefined" && DeviceMotionEvent.requestPermission) {
      const answer = await DeviceMotionEvent.requestPermission();
      if (answer !== "granted") toast("Without motion access there is no coverage map, so tap Take photo yourself every step.");
    }
    addEventListener("deviceorientation", onTurn);
    addEventListener("devicemotion", onMove);
    await new Promise((r) => setTimeout(r, 400));
    await camera.lock();
    keepAwake(true);
    cover.start = now?.heading ?? null;
    running = true;
    main.textContent = "Stop";
    manual.hidden = sensors;
    say.textContent = sensors ? "Hold still" : "Take a small step, stop, tap Take photo";
  }

  function stop() {
    running = false;
    keepAwake(false);
    main.textContent = "Continue";
    say.textContent = "Paused. Start again from the same spot.";
  }

  async function shoot(cell) {
    if (shooting) return;
    shooting = true;
    const where = now;
    if (cell) cover.fill(cell);
    try {
      const blob = await camera.shoot();
      stage.classList.add("flash");
      setTimeout(() => stage.classList.remove("flash"), 90);
      send(blob, {
        pass: cell ? cover.rings[cell.ring].name : "free", bin: cell?.bin, heading_deg: where?.heading, elevation_deg: where?.elevation,
        timestamp_s: performance.now() / 1000, white_balance_locked: camera.whiteBalanceLocked,
      }, cell);
    } catch (e) {
      if (cell) cover.clear(cell);
      toast(e.message);
    }
    shooting = false;
    refresh();
  }

  function step() {
    const cell = cover.cell(now.heading, now.elevation);
    drawDial(dial, cover, now);
    if (cover.done) { stop(); say.textContent = "All angles done"; return; }
    if (!cell) say.textContent = "Too high or too low";
    else if (cover.has(cell)) say.textContent = hint(cell);
    else if (shooting) say.textContent = "Hold still";
    else if (isSteady) { say.textContent = "Hold still"; shoot(cell); }
    else say.textContent = "Stop and hold still";
  }

  function hint(cell) {
    if (cover.ringCount(cell.ring) < cover.bins) return "Got it. Small step sideways, then stop";
    const next = cover.rings.findIndex((_, i) => cover.ringCount(i) < cover.bins);
    return next > cell.ring ? "This circle is done. Raise the phone, point it down at them" : "This circle is done. Lower the phone, point it up at them";
  }

  const manual = h("button", { class: "wide", hidden: true, onclick: () => shoot(null) }, "Take photo");

  show(
    h("h1", {}, body ? "Body scan" : "Head scan"),
    h("p", { class: "dim" }, body
      ? "They stand frozen: feet shoulder width apart, arms out about 45 degrees, fingers slightly spread. You circle them about 2 m away, with the circle on their belly button. Go around three times: knee height, chest height, then above their head pointing down. Try to finish in 90 seconds."
      : "They sit frozen and look at one spot. You circle about 50 cm away, with the circle on their nose. Go around three times: from below, level, then from above."),
    stage, info, warn, main, manual,
    picker("Use photos from the iPhone Camera app", { many: true }, (files) => files.forEach((f) => send(f, { pass: "free" }, null))),
    h("p", { class: "dim" }, "Room tips: soft light, no flash, posters or furniture in view, no mirrors. Fitted clothes with a pattern work best. Plain black and shiny clothes fail."),
    saved ? h("button", {
      class: "wide", onclick: attempt(async () => {
        if (!await ask("Delete these photos and start over?", "Delete them")) return;
        await outbox.empty();
        await api("DELETE", `people/${s.id}/photo/${section}/all`);
        await person(s.id);
      }),
    }, "Delete these photos and start over") : null,
    h("button", { class: "wide", onclick: attempt(async () => { await outbox.empty(); await person(s.id); }) }, "Back"),
  );
  leave = () => {
    closed = true;
    running = false;
    removeEventListener("deviceorientation", onTurn);
    removeEventListener("devicemotion", onMove);
    outbox.listeners.delete(refresh);
    camera.close();
    keepAwake(false);
  };
  refresh();
  camera.open(video).then(() => {
    if (closed) return camera.close();
    main.disabled = false;
    say.textContent = "Tap Start, then take the first photo from the front";
  }).catch((e) => { say.textContent = e.name === "NotAllowedError" ? "Camera access was refused. Reload the page and tap Allow." : e.message; });
}

function drawDial(canvas, cover, now) {
  const g = canvas.getContext("2d");
  g.clearRect(0, 0, 260, 260);
  const here = now && cover.cell(now.heading, now.elevation);
  const step = 2 * Math.PI / cover.bins, band = 120 / (cover.rings.length + 1);
  cover.rings.forEach((_, ring) => {
    for (let bin = 0; bin < cover.bins; bin += 1) {
      g.beginPath();
      g.arc(130, 130, band * (ring + 1.5), step * (bin - 0.44) - Math.PI / 2, step * (bin + 0.44) - Math.PI / 2);
      g.lineWidth = band * 0.75;
      g.strokeStyle = here && here.ring === ring && here.bin === bin ? "#ffb52e" : cover.has({ ring, bin }) ? "#3df0a0" : "#ffffff66";
      g.stroke();
    }
  });
}

// ---------- one photo per pose ----------

function poses(s, section, list) {
  const got = new Set(section === "portraits" ? s.done.portraits : s.done.expressions.map((f) => f.pass));
  let current = Math.max(0, list.findIndex(([id]) => !got.has(id))), closed = false, busy = false;
  const video = h("video", { muted: true, playsInline: true, autoplay: true });
  const say = h("div", { class: "say", role: "status" });
  const stage = h("div", { class: "stage" }, video, say);
  const info = h("p", {}), warn = h("p", { class: "bad" });

  const refresh = () => {
    say.textContent = `${current + 1} of ${list.length}: ${list[current][1]}`;
    info.textContent = `${got.size} of ${list.length} done` + (outbox.jobs.length ? `, ${outbox.jobs.length} on their way` : "");
    take.textContent = got.has(list[current][0]) ? "Take it again" : "Take photo";
  };
  outbox.listeners.add(refresh);
  const send = (blob) => {
    const [id] = list[current];
    outbox.add({
      path: `people/${s.id}/photo/${section}`, blob, info: { pass: id, timestamp_s: performance.now() / 1000 },
      done(r) { got.add(id); warn.textContent = lowQuality(r.size); },
    });
    if (current < list.length - 1) current += 1;
    refresh();
  };
  const take = h("button", {
    class: "go wide", disabled: true, onclick: attempt(async () => {
      if (busy) return;
      busy = true;
      try { send(await camera.shoot()); } finally { busy = false; }
    }),
  }, "Take photo");
  const move = (by) => () => { current = Math.max(0, Math.min(list.length - 1, current + by)); refresh(); };

  show(
    h("h1", {}, section === "portraits" ? "Portraits" : "Expressions"),
    h("p", { class: "dim" }, section === "portraits"
      ? "Step back: about 2.5 m for whole body, 1 m for the head. Too close bends proportions."
      : "Fill most of the frame with the head from about 60 cm. Keep the head in the same place for all of them."),
    stage, info, warn, take, picker("Take it with the iPhone Camera", {}, (files) => files.forEach(send)),
    h("div", { class: "row" }, h("button", { onclick: move(-1) }, "Previous"), h("button", { onclick: move(1) }, "Next")),
    h("button", { class: "wide", onclick: attempt(async () => { await outbox.empty(); await person(s.id); }) }, "Back"),
  );
  leave = () => { closed = true; outbox.listeners.delete(refresh); camera.close(); };
  refresh();
  camera.open(video).then(() => { if (closed) camera.close(); else take.disabled = false; })
    .catch((e) => toast(e.name === "NotAllowedError" ? "Camera access was refused. Reload the page and tap Allow." : e.message));
}

// ---------- voice ----------

const mic = {
  context: null, stream: null, chunks: null, onlevel: null,

  async open() {
    if (this.stream?.getAudioTracks()[0].readyState === "live" && this.context.state === "running") return;
    this.close();
    await music.stop();
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Safari is not allowing the microphone on this page.");
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1, sampleRate: 48000 },
    });
    const track = this.stream.getAudioTracks()[0];
    if (/airpods|bluetooth|beats|headset|hands-?free|buds/i.test(track.label)) {
      this.close();
      throw new Error(`The microphone is "${track.label}". Bluetooth sounds like a phone call, so disconnect it and try again.`);
    }
    if (track.getSettings().echoCancellation) {
      await track.applyConstraints({ echoCancellation: false, noiseSuppression: false, autoGainControl: false }).catch(() => {});
    }
    this.context = new AudioContext({ sampleRate: 48000 });
    await this.context.resume();
    if (this.context.sampleRate !== 48000) throw new Error("This microphone can't record at 48 kHz. Disconnect Bluetooth and try again.");
    await this.context.audioWorklet.addModule("./recorder.js");
    const tap = new AudioWorkletNode(this.context, "tap", { numberOfOutputs: 0 });
    tap.port.onmessage = ({ data }) => {
      this.chunks?.push(data);
      this.onlevel?.(data.reduce((m, v) => Math.max(m, Math.abs(v)), 0));
    };
    this.context.createMediaStreamSource(this.stream).connect(tap);
  },

  get details() {
    const track = this.stream.getAudioTracks()[0];
    const set = track.getSettings();
    // Only claim an untouched recording if the browser says every kind of processing is off.
    return { input_device: track.label, raw: set.echoCancellation === false && !set.noiseSuppression && !set.autoGainControl, track_settings: set };
  },

  stop() { const c = this.chunks ?? []; this.chunks = null; return encodeWav(c, 48000); },

  close() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.context?.close().catch(() => {});
    Object.assign(this, { stream: null, context: null, chunks: null, onlevel: null });
  },
};

function voiceScreen(s) {
  let closed = false;
  leave();
  const finishLeave = () => { closed = true; mic.close(); keepAwake(false); };
  keepAwake(true);
  if (s.voice.noise_floor_dbfs == null) room(); else lines();

  function room() {
    const status = h("p", {}), go = h("button", { class: "go wide", onclick: attempt(record) }, "Record silence");
    const next = h("button", { class: "wide", hidden: true, onclick: () => lines() }, "Go to the script");
    async function record() {
      go.disabled = true;
      try {
        await mic.open();
        await new Promise((r) => setTimeout(r, 700)); // Let the tap on the screen fade out.
        mic.chunks = [];
        for (let n = 5; n > 0; n -= 1) { status.textContent = `Stay quiet: ${n}`; await new Promise((r) => setTimeout(r, 1000)); }
        const { noise_floor_dbfs: db } = await api("POST", `people/${s.id}/voice`, mic.stop(), { line_id: "room_tone", ...mic.details });
        s.voice.noise_floor_dbfs = db;
        status.textContent = db > -50 ? `Noisy (${Math.round(db)} dB). Find a quieter spot and try again if you can.` : `Quiet enough (${Math.round(db)} dB).`;
        next.hidden = false;
      } finally { go.disabled = false; }
    }
    show(h("h1", {}, "Check the room"),
      h("p", {}, "Pick the quietest room, with carpet, curtains or clothes around. Turn off fans and AC. Hold the phone about 20 cm from the mouth, a little to one side. Then record five seconds of silence."),
      status, go, next, h("button", { class: "wide", onclick: () => person(s.id) }, "Back"));
    leave = finishLeave;
    closed = false; // Swapping between the two voice screens ran the old one's cleanup.
  }

  function lines() {
    let i = Math.max(0, script.lines.findIndex((l) => !s.voice.takes[l.id])), recording = false, busy = false, audio;
    const bar = h("progress", { max: script.lines.length }), count = h("p", { class: "dim" }), style = h("h2", {}), direction = h("p", { class: "dim" });
    const text = h("div", { class: "line" }), level = h("i", {}), verdict = h("p", {});
    const go = h("button", { class: "go wide", onclick: attempt(toggle) });
    const prev = h("button", { onclick: () => { i -= 1; draw(); } }, "Previous"), next = h("button", { onclick: () => { i += 1; draw(); } }, "Next");
    const play = h("button", { onclick: () => { audio?.play().catch((e) => toast(e.message)); } }, "Play");

    function draw() {
      const line = script.lines[i], take = s.voice.takes[line.id];
      const done = Object.keys(s.voice.takes).length;
      bar.value = done;
      count.textContent = `Line ${i + 1} of ${script.lines.length}. ${done} recorded.`;
      style.textContent = (line.style || "neutral").toUpperCase();
      direction.textContent = line.direction || "";
      text.textContent = line.text;
      const problem = take && takeProblem(take, s.voice.noise_floor_dbfs);
      verdict.className = problem ? "bad" : "good";
      verdict.textContent = recording ? "Wait a second, read it, wait a second, then tap Stop." : !take ? "" : problem || `Take ${take.take} sounds usable.`;
      go.textContent = recording ? "Stop" : take ? "Record again" : "Record";
      go.className = recording ? "stop wide" : "go wide";
      prev.disabled = recording || busy || i === 0;
      next.disabled = recording || busy || i === script.lines.length - 1;
      play.disabled = recording || audio?.line !== line.id;
    }

    async function toggle() {
      if (busy) return;
      busy = true;
      try {
        if (!recording) {
          go.textContent = "Wait";
          audio?.pause();
          await mic.open();
          if (closed) return mic.close();
          mic.onlevel = (v) => { level.style.width = `${Math.max(0, Math.min(100, (20 * Math.log10(v || 1e-6) + 60) / 0.6))}%`; };
          const track = mic.stream.getAudioTracks()[0];
          track.onended = track.onmute = () => {
            if (!recording) return;
            recording = false;
            mic.close();
            toast("The recording was interrupted. Record that line again.");
            draw();
          };
          mic.chunks = [];
          recording = true;
          verdict.className = "dim";
        } else {
          recording = false;
          const line = script.lines[i].id, wav = mic.stop();
          s.voice.takes[line] = await api("POST", `people/${s.id}/voice`, wav, { line_id: line, ...mic.details });
          audio = new Audio(URL.createObjectURL(new Blob([wav], { type: "audio/wav" })));
          audio.line = line;
        }
      } finally { busy = false; draw(); }
    }

    show(h("h1", {}, "Voice script"), bar, count, style, direction, text, h("div", { class: "meter" }, level), verdict, go,
      h("div", { class: "row wide" }, prev, play, next), h("button", { class: "wide", onclick: () => person(s.id) }, "Back"));
    leave = finishLeave;
    closed = false; // Swapping between the two voice screens ran the old one's cleanup.
    draw();
  }
}

/** Keeps strangers out of the beta. It guards the empty tool only: scans are never on the website. */
function lockScreen(lock) {
  const input = h("input", { type: "text", autocapitalize: "none", autocomplete: "off", spellcheck: false });
  const box = h("label", { class: "field" }, h("span", {}, "Access code"), input);
  const open = attempt(async () => {
    const typed = new TextEncoder().encode(input.value.trim().toLowerCase());
    if (await store.sha256(typed) !== lock) throw new Error("That code isn't right.");
    localStorage.setItem("epic-lock", lock);
    await home();
  });
  menu(h("header", { class: "brand" }, logo(),
    h("h1", {}, "3D Capture Studio"), h("p", {}, "Private beta")),
  h("form", { onsubmit: (e) => { e.preventDefault(); open(); } }, box, h("button", { class: "go wide" }, "Open")));
}

if (PHONE) {
  navigator.serviceWorker?.register("./offline.js").catch(() => {});
  const lock = document.querySelector('meta[name="epic-lock"]')?.content;
  if (!lock || localStorage.getItem("epic-lock") === lock) home();
  else lockScreen(lock);
} else if (code) home();
else menu(h("h1", {}, "3D Capture Studio"), h("p", {}, "Scan the QR code on your PC to open this page."));
