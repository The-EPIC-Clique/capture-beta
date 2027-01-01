import { AROUND_STEPS, BACK_STEPS, Coverage, FACE_POSES, FACE_STEPS, LENSES, POSE_STEPS, Prompter, SITTING_MS, Speaker, Steady, VERSION, WALK_STEPS, aimProblem, area, atPose, atStep, cameraDirection, encodeWav, faceShare, framing, headAngles, headHint, headVerdict, inPassing, inPosition, isBehind, isBlurred, lastTaken, lightProblem, lightReading, parseHeight, photoProblem, posePhotos, poseStrength, sameSitting, softnessOf, takeProblem, tolerated, walkHint, wrap } from "./logic.js";
import { guideHead } from "./guide.js";
import { music } from "./music.js";
import { tracker } from "./tracker.js";
import { HEIGHTS, h, icon, insideAnotherApp } from "./ui.js";

const CONSENT_VERSION = "1";
const CONSENT_TEXT = "I agree to be scanned and recorded by the person named as creator, for characters in the games described below. I chose which parts I agree to: my body, my face, recordings of my voice, and an AI voice made from those recordings. Nothing I left off may be used. I can change my mind later by telling the creator, who will then delete my files and stop making anything new from them. My files must not be sold, posted publicly, or used to make me appear to say or do something outside those games without asking me again.";

const SELF_CONSENT_TEXT = "I agree to scan and record myself and to send the files to the person or group named below, for characters in the games described below. I chose which parts I agree to: my face, recordings of my voice, and an AI voice made from those recordings. Nothing I left off may be used. I can change my mind later by telling them, and they will then delete my files and stop making anything new from them. My files must not be sold, posted publicly, or used to make me appear to say or do something outside those games without asking me again.";

const EXPRESSIONS = FACE_POSES.map((x) => [x.pose, x.say]); // For the version with a PC, which has no automatic photos.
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

/** The three top screens, with the bar at the bottom. Everything else covers it, so there is only one thing to do there. */
const TABS = [["studio", "Studio", () => home()], ["invite", "Invite", () => inviteScreen()], ["people", "People", () => peopleScreen()]];
function tabbed(name, ...kids) {
  menu(...kids);
  document.body.classList.add("tabbed");
  const bar = document.getElementById("tabs");
  if (!bar.childElementCount) bar.append(h("i", { class: "bubble", "aria-hidden": "true" }), ...TABS.map(([id, label, go]) => h("button", { id: `tab-${id}`, onclick: go }, icon(id), label)));
  bar.dataset.at = TABS.findIndex(([id]) => id === name);
  for (const [id] of TABS) document.getElementById(`tab-${id}`).setAttribute("aria-current", id === name ? "page" : "false");
}

/** The top of a screen: where you are, and the way back. */
const top = (title, back, ...extra) => h("header", { class: "top" }, back ? h("button", { class: "round", "aria-label": "Back", onclick: back }, icon("back")) : null, h("h1", {}, title), extra);
/** Back to a person's steps, after every photo is stored. */
const toSteps = (s) => attempt(async () => { await outbox.empty(); await person(s.id); });
/** The one thing to do next, always in reach of the thumb. */
const dock = (...kids) => h("div", { class: "dock" }, kids);
const note = (name, title, text) => h("div", { class: "note" }, icon(name), h("p", {}, h("b", {}, title), text));

function soundButton() {
  const button = h("button", { class: "round", onclick: () => { music.toggle(); draw(); } });
  const draw = () => { button.replaceChildren(icon(music.on ? "sound" : "mute")); button.setAttribute("aria-label", `Music ${music.on ? "on" : "off"}`); };
  draw();
  return button;
}

/** Less common things, out of the way until someone wants them. */
function sheet(...choices) {
  const box = h("dialog", { class: "sheet", onclose: () => box.remove(), onclick: (e) => { if (e.target === box) box.close(); } },
    choices.filter(Boolean).map(([label, go, danger]) => h("button", { class: danger ? "wide danger" : "wide", onclick: () => { box.close(); go(); } }, label)),
    h("button", { class: "wide", onclick: () => box.close() }, "Close"));
  document.body.append(box);
  box.showModal();
}

function render(kids) {
  atHome = false;
  document.getElementById("toast").hidden = true;
  leave();
  leave = () => {};
  app.replaceChildren(...kids.flat().filter((x) => x != null && x !== false));
  scrollTo(0, 0);
}

let toastTimer;
function toast(text, good = false) {
  const t = document.getElementById("toast");
  t.textContent = text;
  t.className = good ? "good" : "";
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 7000);
}

const attempt = (fn) => async (...args) => {
  try { return await fn(...args); } catch (e) { if (!e.outdated) toast(e.message || String(e)); }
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

/** Who invited this person to scan themselves, from the link they opened. See invite.js. */
let invite = null;

let updated = false, atHome = false;
if (PHONE) {
  navigator.serviceWorker?.addEventListener("message", (e) => {
    if (e.data !== "updated") return;
    e.ports[0]?.postMessage("ok");
    updated = true;
    if (atHome) location.reload(); // Otherwise at the next visit to the first screen, so nothing typed or scanned is lost.
  });
  navigator.serviceWorker?.startMessages();
  // An app that was only in the background doesn't load the page again, so it would never look for an update.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) navigator.serviceWorker?.getRegistration().then((r) => r?.update()).catch(() => {});
  });
}

const brand = (title, line) => h("header", { class: "brand" }, logo(), h("h1", {}, title), line ? h("p", {}, line) : null);

const home = attempt(async () => {
  if (updated) return location.reload();
  const start = await api("GET", "start");
  script = start.script;
  if (invite) { welcome(start.people); atHome = true; return; }
  const tile = (name, title, text, go, main) => h("button", { class: main ? "tile main" : "tile", onclick: go }, icon(name), h("span", {}, title, h("small", {}, text)), icon("next"));
  const waiting = start.people.filter((p) => !p.finished).length;
  if (!PHONE) {
    menu(brand("3D Capture Studio", "Body / Face / Voice"), h("p", { class: "dim" }, "Everything goes straight to your PC. Nothing is kept on this phone or sent anywhere else."),
      tile("camera", "Add a person", "They have to be with you", consentScreen, true), people(start.people));
    atHome = true;
    return;
  }
  const tab = !(navigator.standalone || matchMedia("(display-mode: standalone)").matches);
  tabbed("studio", h("div", { class: "corner" }, soundButton()), brand("3D Capture Studio", "Turn your friends into characters"),
    tile("invite", "Invite a friend", "They scan themselves on their own phone", inviteScreen, true),
    tile("camera", "Scan someone here", "One sits still, the other moves the phone", consentScreen),
    tile("face", "Scan myself", "Alone, with the front camera", selfConsentScreen),
    waiting ? h("button", { class: "wide quiet", onclick: () => peopleScreen() }, `${waiting} ${waiting === 1 ? "scan" : "scans"} on this phone not sent yet`) : null,
    tab ? h("details", { class: "glass" }, h("summary", {}, "Keep this app on your phone"),
      h("p", {}, "Tap Safari's Share button, then Add to Home Screen, and open it from there. Scans made in this tab don't move over. In a tab, the iPhone can clear scans you haven't sent after about a week.")) : null,
    h("p", { class: "dim status" }, `Nothing is uploaded. Scans stay on this phone until you send them. Version ${VERSION}`));
  atHome = true;
});

const people = (list) => list.map((p) => h("button", { class: "tile", onclick: () => person(p.id) }, h("i", { class: "face-mark", "aria-hidden": "true" }, p.name.slice(0, 1)),
  h("span", {}, p.name, h("small", {}, PHONE ? (p.finished ? "Sent" : "Not sent yet") : p.finished ? "Finished" : "In progress")), icon("next")));

const peopleScreen = attempt(async () => {
  const start = await api("GET", "start");
  tabbed("people", top("People"), start.people.length ? people(start.people) : [
    h("p", { class: "statement" }, "No scans on this phone yet. When you invite a friend, the scan is made on their phone and they send it to you."),
    h("button", { class: "go wide", onclick: inviteScreen }, "Invite a friend")]);
});

/** What an invited person sees first. One button. */
function welcome(people) {
  const mine = people.filter((p) => p.self), faces = invite.only === "faces", last = mine[0];
  const go = (p) => person(p.id);
  const link = inviteLink(invite.by, invite.use, invite.only);
  const wrong = insideAnotherApp(navigator.userAgent) || !navigator.mediaDevices?.getUserMedia;
  const copy = attempt(async () => { await navigator.clipboard.writeText(link); toast("Link copied. Paste it in Safari.", true); });
  menu(h("div", { class: "corner" }, soundButton()),
    brand("You're the character", null),
    wrong ? h("div", { class: "statement" }, h("b", {}, "Open this in Safari. "), "You're inside another app, where the camera doesn't work properly. Copy the link and paste it in Safari.") : null,
    h("div", { class: "glass pitch" },
    h("p", { class: "lead" }, h("b", {}, invite.by), faces ? " needs nine quick faces from you for " : " wants to put you in ", h("b", {}, invite.use), "."),
    h("ol", { class: "three" }, [["check", "Sign"], faces ? ["smile", "Make faces"] : ["face", "Scan"], ["send", "Send"]].map(([name, text]) => h("li", {}, icon(name), text))),
    h("p", { class: "dim center" }, `${faces ? "About 3 minutes" : "About 5 minutes"}, just you and your front camera. Nothing is uploaded. You send it to ${invite.by} yourself at the end.`)),
    mine.length > 1 ? mine.slice(1).map((p) => h("button", { class: "tile", onclick: () => go(p) }, h("i", { class: "face-mark" }, p.name.slice(0, 1)), h("span", {}, p.name, h("small", {}, p.finished ? "Sent" : "Not sent yet")), icon("next"))) : null,
    last ? h("button", { class: "wide quiet", onclick: selfConsentScreen }, `I'm not ${last.name}`) : null,
    h("button", { class: "wide quiet", onclick: () => { invite = null; localStorage.removeItem("epic-invite"); home(); } }, "Not here for an invite? Open the full app"),
    dock(wrong ? h("button", { class: "go wide", onclick: copy }, "Copy the link") : null,
      h("button", { class: wrong ? "quiet wide" : "go wide", onclick: last ? () => go(last) : selfConsentScreen }, wrong ? "Try it here anyway" : last ? `Continue as ${last.name}` : "Let's go")));
}

function inviteLink(by, use, only) {
  const lock = document.querySelector('meta[name="epic-lock"]')?.content ?? "";
  return `${new URL("./invite.html", location.href.split("#")[0])}#${new URLSearchParams({ by, for: use, k: lock, ...(only ? { only } : {}) })}`;
}

function inviteScreen() {
  const input = (label, value, placeholder) => { const i = h("input", { type: "text", autocomplete: "off", maxLength: 200, value, placeholder }); return [i, h("label", { class: "field" }, h("span", {}, label), i)]; };
  const [by, byF] = input("Your name, as they know it", localStorage.getItem("epic-by") ?? "", "Bryce");
  const [use, useF] = input("Which game it's for", localStorage.getItem("epic-use") ?? "", "The game's name");
  let only = null;
  const about = h("p", { class: "dim" });
  const kind = (value, label) => { const i = h("input", { type: "radio", name: "kind", checked: value === only, onchange: () => { only = value; draw(); } }); return h("label", {}, i, h("span", {}, label)); };
  const draw = () => { about.textContent = only ? "Nine quick faces, about 2 minutes. For someone whose face you already have." : "Face, back of the head and nine expressions, about 5 minutes. They can also record their voice."; };
  const share = attempt(async () => {
    const who = by.value.trim(), what = use.value.trim();
    if (!who || !what) throw new Error("Fill in both, so they know what they are agreeing to.");
    localStorage.setItem("epic-by", who);
    localStorage.setItem("epic-use", what);
    const url = inviteLink(who, what, only);
    if (navigator.share) {
      try { await navigator.share({ title: "3D Capture Studio", text: `${who} ${only ? "needs nine quick faces from you" : "wants to put you in a game"}: ${what}. Open this in Safari:`, url }); } catch (e) { if (e.name !== "AbortError") throw e; }
    } else {
      await navigator.clipboard.writeText(url);
      toast("Link copied.", true);
    }
  });
  tabbed("invite", top("Invite a friend"), byF, useF,
    h("div", { class: "switch", role: "radiogroup", "aria-label": "What to ask for" }, kind(null, "Full scan"), kind("faces", "Only expressions")), about,
    h("button", { class: "go wide", onclick: share }, "Send the invite"),
    h("div", { class: "glass" }, h("p", {}, h("b", {}, "What happens next. "), "They open the link, sign, scan themselves and tap one button that sends the files to you. Save what they send and attach it to Claude.")),
    h("p", { class: "dim" }, "Adults only. Anyone under 18 has to be scanned in person, with a parent there."));
  draw();
}

// ---------- consent ----------

const consentScreen = () => consent(false);
const selfConsentScreen = () => consent(true);

function consent(self) {
  const field = (label, props = {}) => {
    const input = h("input", { type: "text", autocomplete: "off", ...props });
    return [input, h("label", { class: "field" }, h("span", {}, label), input)];
  };
  const check = (label, on = false) => {
    const input = h("input", { type: "checkbox", checked: on, switch: true });
    return [input, h("label", { class: "check" }, h("span", {}, label), input)];
  };
  const [full, fullF] = field(self ? "Your full name" : "Their full name", { autocomplete: self ? "name" : "off" });
  const [creator, creatorF] = field("Who this is for (person or group)", { value: invite?.by ?? localStorage.getItem("epic-by") ?? "" });
  // A wheel can't be filled in wrong. For a body the height sets the size of everything, so there it's typed exactly as measured.
  const height = self ? h("select", {}, h("option", { value: "" }, "Choose"), HEIGHTS.map(([m, label]) => h("option", { value: m }, label))) : h("input", { type: "text", autocomplete: "off" });
  const heightF = h("label", { class: "field" }, h("span", {}, self ? "Your height"
    : "Height, like 5'10\" or 178 cm, exactly as they will be scanned: same shoes, same hair. Barefoot is best. Stand against a wall, rest a book flat on the head, measure from the floor to the book"), height);
  const [clothes, clothesF] = field("What they are wearing");
  const [use, useF] = field("What this is for (which games)", { value: invite?.use ?? localStorage.getItem("epic-use") ?? "" });
  const [body, bodyC] = check("My body");
  const only = self && invite?.only === "faces";
  const [face, faceC] = check("My face");
  const [voice, voiceC] = check("Recordings of my voice");
  const [ai, aiC] = check("An AI voice made from them");
  const [adult, adultC] = check("I am 18 or older");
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
    guardianF.hidden = self || adult.checked;
    aiC.hidden = !voice.checked;
    signLabel.textContent = self || adult.checked ? "Sign here" : "Parent or guardian signs here";
  };
  [voice, adult].forEach((x) => x.addEventListener("change", sync));
  sync();

  const tall = () => (self ? Number(height.value) || null : parseHeight(height.value));
  const check1 = () => {
    if (!full.value.trim()) throw new Error("Fill in the name.");
    if (height.value.trim() && !tall()) throw new Error("Write the height like 5'10\" or 178 cm.");
    if (!height.value.trim()) throw new Error(self ? "Choose your height." : "Fill in the height.");
    if (self && !adult.checked) throw new Error("Scanning yourself is only for adults. Under 18, do it in person, with a parent there.");
    if (!use.value.trim() || (self && !creator.value.trim())) throw new Error("Fill in who and what this is for.");
  };
  const save = attempt(async () => {
    if (![body, face, voice].some((x) => x.checked)) throw new Error(only ? "Turn on My face, so you agree to the photos." : "Turn on at least one part to agree to.");
    if (points < 8) throw new Error("Sign in the white box.");
    const made = await api("POST", "people", JSON.stringify({
      display_name: full.value.trim().split(/\s+/)[0], height_m: tall(), self, creator_name: self ? creator.value : "", clothing_note: clothes.value, use_note: use.value,
      subject_name: full.value.trim(), is_adult: adult.checked, guardian_name: adult.checked ? null : guardian.value,
      scopes: { body_likeness: body.checked, face_likeness: face.checked, voice_recording: voice.checked, voice_synthesis: ai.checked },
      statement_version: self ? `self-${CONSENT_VERSION}` : CONSENT_VERSION, statement_text: self ? SELF_CONSENT_TEXT : CONSENT_TEXT, device: /iPhone/.test(navigator.userAgent) ? "iPhone" : "browser",
      os_version: navigator.userAgent.match(/Version\/([\d.]+)/)?.[1] ?? "", signature_png: pad.toDataURL("image/png").split(",")[1],
    }));
    if (only && face.checked) return ready(await api("GET", `people/${made.id}`), "expressions");
    await person(made.id);
  });

  // Two short screens. What was typed stays when going back and forth.
  const about = () => menu(top(self ? "About you" : "New person", home), self ? steps(0, only) : null,
    fullF, heightF, self ? null : clothesF, self && invite ? null : [self ? creatorF : null, useF], self ? adultC : null,
    dock(h("button", { class: "go wide", onclick: attempt(async () => { check1(); agree(); }) }, "Next")));
  const agree = () => {
    menu(top(self ? "What you agree to" : "Hand them the phone", about), self ? steps(0, only) : null,
      h("div", { class: "statement contract", tabIndex: 0 }, self ? SELF_CONSENT_TEXT : CONSENT_TEXT),
      h("p", { class: "dim" }, self ? `For ${creator.value.trim()}: ${use.value.trim()}` : `They read and sign this themselves. For: ${use.value.trim()}`),
      h("h2", {}, self ? "You choose" : "They choose"), h("div", { class: "glass rows" }, self ? null : bodyC, faceC, ...(only ? [] : [voiceC, aiC]), self ? null : adultC),
      guardianF, h("div", { class: "signhead" }, signLabel, h("button", { class: "quiet", onclick: wipe }, "Clear")), pad,
      h("button", { class: "go wide", onclick: save }, "Agree and start"));
  };
  about();
}

/** Where someone is on the way: sign, scan, send. */
const steps = (at, faces) => h("ol", { class: "track", "aria-label": `Step ${at + 1} of 3` }, ["Sign", faces ? "Faces" : "Scan", "Send"].map((x, i) => h("li", { class: i < at ? "done" : i === at ? "now" : "" }, x)));

// ---------- one person ----------

/** Steps someone chose to leave out this time. */
const skipped = new Set();

/** Everything there is to do for this person, in order. Parts nobody agreed to aren't shown. */
function partsOf(s) {
  const yes = s.scopes, verdict = headVerdict(s.done.head, s.self), count = (k) => s.done[k].length;
  // Alone, nobody can take these. The face scan covers them.
  const portraits = s.self ? [] : PORTRAITS.filter(([p]) => (p.startsWith("face_") ? yes.face_likeness : yes.body_likeness && (yes.face_likeness || p === "back")));
  const faces = PHONE ? posePhotos(s.done.expressions).length : new Set(s.done.expressions.map((f) => f.pass)).size, all = PHONE ? POSE_STEPS.length : EXPRESSIONS.length;
  const lines = Object.keys(s.voice.takes).length, behindDone = s.done.head.some(isBehind), list = [];
  if (yes.body_likeness) list.push({ id: "body", icon: "body", title: "Body scan", text: count("body") ? `${count("body")} of about 72 photos` : "90 seconds, back camera", done: count("body") >= 60, some: count("body"), go: () => orbit(s, "body") });
  if (yes.face_likeness) {
    const text = !count("head") ? (s.self ? "About a minute, front camera" : "About 2 minutes, back camera") : verdict.good ? "Good scan" : `Not perfect: ${verdict.problems.join(", ").toLowerCase()}`;
    list.push({ id: "head", icon: "face", title: s.self ? "Face scan" : "Head scan", text: PHONE || !count("head") ? text : `${count("head")} of about 45 photos`, done: PHONE ? verdict.good : count("head") >= 40, some: count("head"),
      go: () => (s.self ? (count("head") ? guided(s, "head") : ready(s, "head")) : PHONE ? around(s) : orbit(s, "head")) });
    // The photos from behind have to be from the same sitting, or the light and the hair don't match.
    if (s.self && verdict.good && (behindDone || sameSitting(s.done.head))) list.push({ id: "behind", icon: "turn", title: "Back of the head", text: behindDone ? "Done" : "40 seconds, the voice leads", done: behindDone, some: behindDone, go: behindDone ? null : () => behind(s) });
  }
  if (portraits.length) list.push({ id: "portraits", icon: "camera", title: "Portraits", text: `${count("portraits")} of ${portraits.length} photos`, done: count("portraits") >= portraits.length, some: count("portraits"), go: () => poses(s, "portraits", portraits) });
  if (yes.face_likeness) list.push({ id: "expressions", icon: "smile", title: "Expressions", text: faces ? (faces >= all ? "Done" : `${faces} of ${all} photos`) : "Nine quick faces, 2 minutes", done: faces >= all, some: faces,
    go: () => (!PHONE ? poses(s, "expressions", EXPRESSIONS) : faces || count("head") ? expressions(s) : ready(s, "expressions")) });
  // Every line helps, so a few are enough to move on.
  if (yes.voice_recording) list.push({ id: "voice", icon: "mic", title: "Voice", text: lines ? `${lines} of ${script.lines.length} lines` : "Read lines out loud, as many as you like", done: lines > 0, some: lines, go: () => voiceScreen(s) });
  // An invite for only the expressions shows only those, unless there is already more.
  return invite?.only === "faces" && s.self && !count("head") && yes.face_likeness ? list.filter((p) => p.id === "expressions" || p.some) : list;
}

/** One person's way through the scan. The big button is always the next thing to do. */
const person = attempt(async (id, news) => {
  const s = await api("GET", `people/${id}`), parts = partsOf(s), some = parts.some((p) => p.some);
  const next = parts.find((p) => !p.done && !skipped.has(`${id} ${p.id}`)), back = invite || !PHONE ? home : peopleScreen;
  const remove = attempt(async () => {
    const where = PHONE ? `this phone? ${s.sent ? "Files you sent stay." : "You haven't sent it, so it's gone for good."}` : "the PC? This can't be undone";
    if (!await ask(`Delete ${s.self ? "your whole scan" : `everything of ${s.name}`} from ${where}`, "Delete")) return;
    await api("DELETE", `people/${id}`);
    await back();
  });
  const label = { head: s.done.head.length ? "Finish the scan" : s.self ? "Start the face scan" : "Start the head scan", body: "Start the body scan", behind: "Add the back of your head", portraits: "Take the portraits", expressions: "Make the nine faces", voice: "Record your voice" };
  const send = (main) => h("button", { class: main ? "go wide" : "wide", onclick: busy(() => (PHONE ? sendScreen(s) : finishOnPc(s))) }, !main ? "Send what I have" : PHONE ? sendLabel(s) : "Finish and save");
  menu(top(s.self && invite ? "Your scan" : s.name, back, h("button", { class: "round", "aria-label": "More", onclick: () => sheet(
    PHONE && !invite && some ? ["Full-quality backup to Files", attempt(() => saveScreen(s))] : null, [s.self ? "Delete my scan" : "Delete this person", remove, true]) }, icon("more"))),
  s.self ? steps(next ? 1 : 2, parts.length === 1 && parts[0].id === "expressions") : null,
  news ? h("p", { class: "news", role: "status" }, icon("check"), news) : null,
  h("div", { class: "path" }, parts.map((p, i) => h("button", { class: `step${p.done ? " done" : ""}${p === next ? " now" : ""}`, disabled: !p.go, onclick: p.go },
    h("i", { class: "node", "aria-hidden": "true" }, p.done ? icon("check") : String(i + 1)), h("span", {}, p.title, h("small", {}, p.text)), icon(p.icon)))),
  s.sent && !next ? h("p", { class: "dim center" }, "Sent. If it didn't arrive, send it again.") : null,
  dock(next ? h("button", { class: "go wide", onclick: next.go }, label[next.id]) : some ? send(true) : h("button", { class: "go wide", onclick: () => { for (const p of parts) skipped.delete(`${id} ${p.id}`); person(id); } }, "Start again"),
    next && some ? h("div", { class: "pair" }, next.id === "head" ? null : h("button", { class: "quiet", onclick: () => { skipped.add(`${id} ${next.id}`); person(id); } }, "Skip this"), send(false)) : null));
});

const finishOnPc = async (s) => {
  const done = await api("POST", `people/${s.id}/finish`);
  menu(top("Saved on your PC"), h("p", {}, `${done.files} files, all checked, in:`), h("p", { class: "statement" }, done.folder), dock(h("button", { class: "go wide", onclick: home }, "Done")));
};

/** What to do before the camera opens. */
function ready(s, section) {
  const faces = section === "expressions";
  menu(top("Get ready", () => person(s.id)), s.self ? steps(1, faces) : null,
    note("sun", "Face a window. ", "Or a bright lamp. Light from the front, not from behind."),
    note("glasses", "Glasses and hat off. ", "Hair behind your ears, collar open, no chain."),
    note("phone", "Phone at eye level, close. ", "A bit more than a foot away. Lean it on something if you can."),
    note("sound", "Sound and brightness up. ", faces ? "A voice names each face. Copy it strongly and hold it until the chime." : "A voice guides you and the photos take themselves. Move only your head."),
    h("p", { class: "dim center" }, "Next, Safari asks for the camera. Tap Allow."),
    dock(h("button", { class: "go wide", onclick: () => guided(s, section) }, "Open the camera")));
}

/** Runs a button's job once at a time, after every photo is stored. */
const busy = (job) => attempt(async (e) => {
  const button = e.target;
  button.disabled = true;
  try { await outbox.empty(); await job(); } finally { button.disabled = false; }
});

const sendLabel = (s) => `Send to ${s.self && s.creator && invite ? s.creator : "Claude"}`;

/** Everything of a scan as files of at most 28.5 MB, because a chat with Claude takes up to 30. Made one at a time, to save memory. */
async function* filesOf(s, progress) {
  const limit = 28.5e6, rest = ["body", "portraits", "voice"].filter((k) => (k === "voice" ? Object.keys(s.voice.takes).length : s.done[k].length));
  const file = (name, blob) => new File([blob], name, { type: "application/zip" });
  for (const section of ["head", "expressions"]) {
    if (!s.done[section].length) continue;
    let made = null;
    try { if (section === "head" || posePhotos(s.done.expressions).length) made = await store.faceFile(s.id, limit, progress, section); } catch { /* Then it goes in parts, below. */ }
    if (made) yield file(made.name, made.blob);
    else rest.push(section);
  }
  if (!rest.length) return;
  const plan = await store.planExport(s.id, limit, rest);
  while (!plan.done) { const { name, blob } = await plan.build(progress); yield file(name, blob); }
}

/** One button sends everything: the share sheet takes all files at once. Only a very long voice recording needs a second round. */
async function sendScreen(s) {
  const to = sendLabel(s), status = h("p", { class: "lead center", role: "status" }, "Packing your scan"), bar = h("progress", { max: 1, value: 0 }), action = dock();
  let open = true, held = null, round = 0;
  menu(top(to, () => person(s.id)), s.self ? steps(2, !s.done.head.length && s.done.expressions.length) : null, h("div", { class: "glass center packing" }, icon("send"), status, bar), 
    h("p", { class: "dim center" }, `${invite ? `Choose ${s.creator} in Messages, or AirDrop if you're together.` : "Choose Claude, or Save to Files."} The photos and the signed agreement are in it, so send it to nobody else.`), action);
  leave = () => { open = false; };
  const files = filesOf(s, (f) => { bar.value = f; });
  const finish = async () => {
    await store.markSaved(s.id);
    if (!open) return;
    menu(h("div", { class: "corner" }, soundButton()), brand("Sent", null), h("p", { class: "lead" }, invite ? `That's it. ${s.creator} can build your character now.` : "That's it."),
      h("p", { class: "dim center" }, "Check that it arrived. The scan also stays on this phone, in case you need to send it again."),
      dock(h("button", { class: "go wide", onclick: home }, "Done"), h("button", { class: "quiet wide", onclick: () => person(s.id) }, "Back to the scan")));
  };
  const pack = async () => {
    bar.hidden = false;
    status.textContent = round ? "Packing the rest" : "Packing your scan";
    action.replaceChildren();
    const batch = held ? [held] : [];
    let size = held?.size ?? 0, over = false;
    held = null;
    while (open) {
      const { value, done } = await files.next();
      if (done) { over = true; break; }
      if (batch.length && size + value.size > 100e6) { held = value; break; }
      batch.push(value);
      size += value.size;
    }
    if (!open) return;
    round += 1;
    bar.hidden = true;
    status.textContent = `${batch.length === 1 ? "1 file" : `${batch.length} files`}, ${Math.max(1, Math.round(size / 1e6))} MB. ${over ? "Ready to send." : "Then one more round."}`;
    const send = attempt(async () => {
      let shared = false;
      if (navigator.canShare?.({ files: batch })) {
        try { await navigator.share({ files: batch }); shared = true; } catch (e) { if (e.name === "AbortError") return; if (e.name === "NotAllowedError") throw new Error("That didn't open. Tap the button again."); }
      }
      if (!shared) for (const f of batch) { // Browsers that can't share files save them instead.
        const url = URL.createObjectURL(f);
        h("a", { href: url, download: f.name }).click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        await new Promise((ok) => setTimeout(ok, 400));
      }
      await (over ? finish() : pack());
    });
    action.replaceChildren(h("button", { class: "go wide", onclick: send }, round > 1 ? "Send the rest" : to));
  };
  try { await pack(); } catch (e) { bar.hidden = true; status.textContent = e.message; }
}

/** Everything at full quality, for the Files app and the PC. */
async function saveScreen(s) {
  const plan = await store.planExport(s.id, 150e6);
  const status = h("p", { role: "status" }), bar = h("progress", { max: 1 }), action = dock();
  const next = attempt(async () => {
    action.replaceChildren();
    bar.hidden = false;
    status.textContent = "Packing. Keep this page open.";
    const { name, blob } = await plan.build((f) => { bar.value = f; });
    bar.hidden = true;
    status.textContent = `${name} is ready (${Math.max(1, Math.round(blob.size / 1e6))} MB).${plan.done ? "" : " More follow."}`;
    const file = new File([blob], name, { type: "application/zip" });
    action.replaceChildren(h("button", { class: "go wide", onclick: attempt(async () => {
      if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); } catch (e) { if (e.name === "AbortError") return; throw e; } } else {
        const url = URL.createObjectURL(file);
        h("a", { href: url, download: name }).click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
      await (plan.done ? person(s.id, "Backup saved") : next());
    }) }, "Save this file"));
  });
  menu(top("Backup", () => person(s.id)), h("p", { class: "statement" }, "Choose Save to Files, then On My iPhone. A folder under iCloud Drive gets uploaded to your own Apple account. This is the whole scan at full quality, too big for a chat."), status, bar, action);
  await next();
}

// ---------- camera ----------

const camera = {
  stream: null, turn: 0, still: null, options: undefined, whiteBalanceLocked: false, light: false, torch: false,

  async open(video, front = false, lens = "wide") {
    this.close();
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Safari is not allowing the camera on this page. Use the iPhone Camera button below.");
    // Leaving the screen or opening another camera in the meantime makes this one outdated. Then its picture is switched off again.
    const mine = this.turn;
    const want = async (extra) => {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: this.light ? 1920 : 4032 }, height: { ideal: this.light ? 1440 : 3024 }, ...extra } });
      if (mine !== this.turn) { stream.getTracks().forEach((t) => t.stop()); throw Object.assign(new Error("The camera was closed."), { outdated: true }); }
      this.stream?.getTracks().forEach((t) => t.stop());
      return this.stream = stream;
    };
    await want({ facingMode: { ideal: front ? "user" : "environment" } });
    this.lens = "wide";
    if (!front) {
      // The combined camera can switch lenses in the middle of a scan. The separate ones can't.
      const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput"), named = (name) => all.find((d) => name.test(d.label));
      const use = async (d) => { if (d && this.stream.getVideoTracks()[0].getSettings().deviceId !== d.deviceId) await want({ deviceId: { exact: d.deviceId } }); };
      const long = lens === "telephoto" && named(/^back telephoto camera$/i);
      if (long) {
        try {
          await use(long);
          // The longest lenses can't focus at arm's length.
          if (!(this.stream.getVideoTracks()[0].getCapabilities?.().focusDistance?.min > 0.75)) this.lens = "telephoto";
        } catch (e) { if (e.outdated) throw e; }
      }
      if (this.lens === "wide") await use(named(/^back camera$/i));
    }
    video.classList.toggle("mirror", front); // Only the preview. Saved photos are not mirrored.
    video.srcObject = this.stream;
    await video.play();
    if (mine !== this.turn) throw Object.assign(new Error("The camera was closed."), { outdated: true });
    this.video = video;
    this.front = front;
    this.weak = false;
    if (this.torch && !await this.shine(true)) this.torch = false;
    await this.prepare();
  },

  get canShine() { return !!this.stream?.getVideoTracks()[0]?.getCapabilities?.().torch; },
  /** The phone's own light, next to the back camera. */
  async shine(on) {
    try { await this.stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: on }] }); return true; } catch { return false; }
  },

  /** A fresh photo camera on the running stream, asked for its biggest size. */
  async prepare() {
    const track = this.stream?.getVideoTracks()[0];
    this.still = "ImageCapture" in window && track ? new ImageCapture(track) : null;
    this.options = undefined;
    try {
      const can = await this.still?.getPhotoCapabilities();
      if (can?.imageWidth?.max) this.options = { imageWidth: can.imageWidth.max, imageHeight: can.imageHeight.max };
    } catch { /* Fall back to the browser's own choice of size. */ }
  },

  /** Starts over, for when an iPhone comes back from the background with a camera that only gives small pictures. */
  async reopen() {
    const { video, front, lens, whiteBalanceLocked } = this;
    await this.open(video, front, lens);
    if (whiteBalanceLocked) await this.lock();
  },

  /** Keeps colors the same all the way around, where Safari allows it. */
  async lock() {
    const track = this.stream?.getVideoTracks()[0];
    this.whiteBalanceLocked = false;
    try {
      if (track?.getCapabilities?.().whiteBalanceMode?.includes("manual")) {
        await track.applyConstraints({ advanced: [{ whiteBalanceMode: "manual", ...(this.torch ? { torch: true } : {}) }] });
        this.whiteBalanceLocked = track.getSettings().whiteBalanceMode === "manual";
      }
    } catch { /* Not offered on this iPhone. */ }
  },

  async shoot() {
    // One failed photo must not turn all later ones into small video frames, so every photo gets a new chance at full size.
    for (let n = 0; this.still?.takePhoto && n < (this.weak ? 1 : 3); n += 1) {
      if (n) {
        await new Promise((ok) => setTimeout(ok, 200 * n));
        await this.prepare();
      } else if (!this.options) await this.prepare();
      try {
        // Safari can also never answer.
        const photo = await Promise.race([this.still.takePhoto(n < 2 ? this.options : undefined), new Promise((_, no) => setTimeout(() => no(new Error("No photo")), 5000))]);
        this.weak = false;
        // Switching to full size for the photo can undo the color lock.
        if (this.light && this.whiteBalanceLocked && this.stream?.getVideoTracks()[0]?.getSettings().whiteBalanceMode !== "manual") await this.lock();
        return photo;
      } catch { /* Try again. */ }
    }
    this.weak = true;
    const c = h("canvas", { width: this.video.videoWidth, height: this.video.videoHeight });
    c.getContext("2d").drawImage(this.video, 0, 0);
    return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("The photo failed. Try again."))), "image/jpeg", 0.97));
  },

  close() {
    this.turn += 1;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  },
};

/** Sounds and spoken directions, for when you can't see the screen. Never used while recording. */
const cue = {
  context: null,
  open() {
    // Without this, an iPhone switched to silent plays nothing.
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch { /* Older Safari. */ }
    this.context ??= new AudioContext();
    this.context.resume().catch(() => {});
  },
  notes(list, level = 0.3) {
    if (!this.context) return;
    for (const [note, after, length] of list) {
      const at = this.context.currentTime + after, g = new GainNode(this.context, { gain: 0 });
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(level, at + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, at + length);
      g.connect(this.context.destination);
      for (const [times, loud] of [[1, 1], [2, 0.25]]) {
        const o = new OscillatorNode(this.context, { frequency: 440 * 2 ** ((note - 69) / 12) * times });
        o.connect(new GainNode(this.context, { gain: loud })).connect(g);
        o.start(at);
        o.stop(at + length);
      }
    }
  },
  took() { this.notes([[81, 0, 0.16], [88, 0.09, 0.32]]); },
  again() { this.notes([[62, 0, 0.14], [57, 0.12, 0.26]], 0.2); },
  finished() { this.notes([[74, 0, 0.3], [78, 0.12, 0.3], [81, 0.24, 0.3], [86, 0.36, 0.9]]); },
  get speaks() { try { return localStorage.getItem("epic-voice") !== "off"; } catch { return true; } },
  set speaks(on) { try { localStorage.setItem("epic-voice", on ? "on" : "off"); } catch { /* Not remembered next time. */ } if (!on) this.hush(); },
  get talking() { return performance.now() < this.until || !!globalThis.speechSynthesis?.speaking; },
  until: 0, line: null, turn: 0, speaker: null,
  hush() { this.turn += 1; this.until = 0; try { this.line?.stop(); } catch { /* It had ended already. */ } this.line = null; globalThis.speechSynthesis?.cancel(); },

  /** Says a line in the recorded voice, see brand/make_voice.py. Resolves when it has been said. */
  async say(text) {
    this.hush();
    if (!this.context || !this.speaks) return;
    const turn = this.turn, context = this.context;
    this.until = performance.now() + 1500; // Nothing else starts while it loads.
    try {
      const { default: lines } = await import("./voice.js");
      if (turn !== this.turn) return;
      if (!lines[text]) { this.until = 0; return this.device(text); }
      const sound = this.made[text] ??= await context.decodeAudioData(Uint8Array.from(atob(lines[text]), (c) => c.charCodeAt(0)).buffer);
      if (turn !== this.turn || context !== this.context) return;
      this.line = new AudioBufferSourceNode(context, { buffer: sound });
      this.line.connect(context.destination);
      this.line.start();
      this.until = performance.now() + sound.duration * 1000 + 150;
      await new Promise((ok) => setTimeout(ok, sound.duration * 1000 + 150));
    } catch { if (turn === this.turn) this.until = 0; }
  },
  made: {},

  /** For the few texts without a recording. Only voices stored on the device: some browsers have others that send the text to a server. */
  device(text) {
    const voice = globalThis.speechSynthesis?.getVoices().filter((v) => v.localService && v.lang.startsWith("en")).sort((a, b) => b.default - a.default)[0];
    if (!voice) return;
    const u = new SpeechSynthesisUtterance(text);
    Object.assign(u, { voice, lang: voice.lang });
    speechSynthesis.speak(u);
  },

  /** Says this now, and `follow` doesn't say it again. */
  order(text) { const at = performance.now(); Object.assign(this.speaker ??= new Speaker(), { text, said: text, since: at, saidAt: at }); return this.say(text); },

  /** Called with what the screen says, many times a second. */
  follow(text) { const line = (this.speaker ??= new Speaker()).next(text, performance.now(), this.talking); if (line) this.say(line); },
  close() {
    this.hush();
    this.speaker = null;
    this.context?.close().catch(() => {});
    this.context = null;
    try { if (navigator.audioSession) navigator.audioSession.type = "auto"; } catch { /* Older Safari. */ }
  },
};

/** Turns the spoken instructions on and off. */
function voiceButton() {
  const label = () => `Voice guide: ${cue.speaks ? "on" : "off"}`;
  return h("button", { class: "wide quiet", onclick: (e) => { cue.speaks = !cue.speaks; e.target.textContent = label(); } }, label());
}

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
    if (cover.ringCount(cell.ring) < cover.bins) return "Got it. One small step to your right, then stop";
    const next = cover.rings.findIndex((_, i) => cover.ringCount(i) < cover.bins);
    return next > cell.ring ? "This circle is done. Raise the phone, point it down at them" : "This circle is done. Lower the phone, point it up at them";
  }

  const manual = h("button", { class: "wide", hidden: true, onclick: () => shoot(null) }, "Take photo");

  show(
    top(body ? "Body scan" : "Head scan", toSteps(s)),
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
    if (closed) return;
    main.disabled = false;
    say.textContent = "Tap Start, then take the first photo from the front";
  }).catch((e) => { say.textContent = e.name === "NotAllowedError" ? "Camera access was refused. Reload the page and tap Allow." : e.message; });
}

function drawDial(canvas, cover, now) {
  const g = canvas.getContext("2d");
  g.clearRect(0, 0, 260, 260);
  const here = now && cover.cell(now.heading, now.elevation);
  const step = 2 * Math.PI / cover.bins;
  const band = 120 / (cover.rings.length + 1);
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
      try {
        send(await camera.shoot());
      } finally { busy = false; }
    }),
  }, "Take photo");
  const move = (by) => () => { current = Math.max(0, Math.min(list.length - 1, current + by)); refresh(); };

  show(
    top(section === "portraits" ? "Portraits" : "Expressions", toSteps(s)),
    h("p", { class: "dim" }, section === "portraits"
      ? "Step back: about 2.5 m for whole body, 1 m for the head. Too close bends proportions."
      : "Fill most of the frame with the head from about 60 cm. Keep the head in the same place for all of them."),
    stage, info, warn, take, picker("Take it with the iPhone Camera", {}, (files) => files.forEach(send)),
    h("div", { class: "row" }, h("button", { onclick: move(-1) }, "Previous"), h("button", { onclick: move(1) }, "Next")),
  );
  leave = () => { closed = true; outbox.listeners.delete(refresh); camera.close(); };
  refresh();
  camera.open(video).then(() => { take.disabled = false; })
    .catch((e) => e.outdated || toast(e.name === "NotAllowedError" ? "Camera access was refused. Reload the page and tap Allow." : e.message));
}

// ---------- scanning someone who sits still ----------

const looking = document.createElement("canvas");

/** Measures a finished photo: the face's size, how sharp it is, the eyes and mouth, and the light on the skin. */
async function inspect(landmarker, blob, near, looks = 1) {
  const settings = await store.readPhoto(blob), lens = camera.front ? "front" : camera.lens, picture = await createImageBitmap(blob);
  try {
    let face = null;
    // The tracker eases from one picture to the next. Where the exact points matter it needs a few looks to arrive.
    for (let n = 0; landmarker && n < looks; n += 1) face = tracker.look(landmarker, picture, performance.now(), true);
    const pose = face && headAngles(face.matrix), side = Math.min(picture.width, picture.height), long = Math.max(picture.width, picture.height);
    const pixels = (pose ? faceShare(pose.distance, picture.width, picture.height) : near ?? 0.35) * long;
    // Sharpness is judged on the face alone and always at the same scale. The background is allowed to be soft.
    const size = 490, cut = Math.min(side, pixels * 0.7), x = (picture.width - side) / 2 + (face?.x ?? 0.5) * side - cut / 2, y = (picture.height - side) / 2 + (face?.y ?? 0.5) * side - cut / 2;
    looking.width = looking.height = size;
    const g = looking.getContext("2d", { willReadFrequently: true });
    g.imageSmoothingQuality = "high";
    g.drawImage(picture, x, y, cut, cut, 0, 0, size, size);
    const soft = softnessOf(g.getImageData(0, 0, size, size).data, size), shape = face?.shapes ?? {};
    return {
      ...settings, lens, found: !!face, pose, shapes: face?.shapes ?? null, matrix: face?.matrix ?? null,
      // In pixels of the upright photo. The tracker only looks at the middle square.
      points: face?.points.map((p) => [(picture.width - side) / 2 + p.x * side, (picture.height - side) / 2 + p.y * side, p.z * side].map((v) => Math.round(v * 10) / 10)) ?? null, shown: [picture.width, picture.height], face_px: Math.round(pixels), skin: face?.skin ?? null, soft: Math.round(soft * 1000) / 1000,
      blink: Math.min(shape.eyeBlinkLeft ?? 0, shape.eyeBlinkRight ?? 0), mouth: Math.max(shape.jawOpen ?? 0, ((shape.mouthSmileLeft ?? 0) + (shape.mouthSmileRight ?? 0)) / 2 - 0.25),
    };
  } finally { picture.close(); }
}

/** What is kept of the measurements, beside the photo. */
const kept = (c) => ({ lens: c.lens, found: c.found, face_px: c.face_px, skin_mm_per_px: c.face_px ? Math.round(17800 / c.face_px) / 100 : null, soft: c.soft, skin: c.skin, blink: c.blink });

/** The person sits still and a helper moves the back camera around them. Every photo takes itself and is looked at before it counts. */
function around(s) {
  const steps = WALK_STEPS, numbers = new Map(AROUND_STEPS.map((x, i) => [x.id, i]));
  const got = new Set(s.done.head.map((f) => AROUND_STEPS[f.bin]).filter((x) => steps.includes(x)).map((x) => x.id));
  if (s.done.head.length) {
    const verdict = headVerdict(s.done.head, false);
    if (verdict.good) return verdictScreen(s, verdict);
    if (verdict.over || !sameSitting(s.done.head)) return restartScreen(s);
  }
  const good = s.done.head.filter((f) => f.check).map((f) => ({ ...f.check, iso: f.iso, ms: f.exposure_ms, ...AROUND_STEPS[f.bin] }));
  const skipped = new Set(), tries = new Map(), steady = new Steady(5, 0.8, 220), prompter = new Prompter();
  let landmarker = null, running = false, closed = false, busyNow = false, lit = false, frame = 0, turned = null, still = false, sensors = false, moved = 0;
  let live = null, face = null, zero = null, looks = 0, base = null, strayed = 0, stepSince = 0, seenAt = 0, spoken = "", tookAt = -1e9, note = null, wrote = 0, stillSince = 0, renewing = false, renewedAt = 0, restarts = 0;
  let lastPhoto = lastTaken(s.done.head), lightFails = 0, smallFails = 0, fellBack = false, ticked = 0, tracked = 0;

  const video = h("video", { muted: true, playsInline: true, autoplay: true });
  const oval = h("canvas", { class: "oval", "aria-hidden": "true" }), map = h("canvas", { class: "map", width: 300, height: 300, "aria-hidden": "true" });
  const say = h("div", { class: "say", role: "status" }, "Getting ready"), arrow = h("div", { class: "arrow", "aria-hidden": "true" });
  const stage = h("div", { class: "stage tall" }, video, oval, say, arrow, map);
  const info = h("p", {}), warn = h("p", { class: "bad" }), status = h("p", { class: "dim status" });
  const main = h("button", { class: "go wide", disabled: true, onclick: attempt(async () => (running ? pause() : begin())) }, "Start");
  const now = h("button", { class: "wide", hidden: true, onclick: () => { const c = current(); if (c && running && !busyNow) shoot(c, true); } }, "Take this photo now");
  const skip = h("button", { class: "wide", hidden: true, onclick: () => { const c = current(); if (c) { skipped.add(c.id); next(); } } }, "Skip this photo");

  // In a dark room only: it moves with the phone, so the shadows move too, and it shines in their eyes.
  const lamp = h("button", { class: "wide", hidden: true, onclick: attempt(async () => {
    lamp.disabled = main.disabled = true;
    try {
      camera.torch = !camera.torch;
      camera.light = !camera.torch; // The small live picture switches for every photo, which can turn the light off.
      await camera.reopen();
      lit = false;
      lampLabel();
    } finally { lamp.disabled = main.disabled = false; }
  }) }), lampLabel = () => { lamp.textContent = camera.torch ? "Turn the phone's light off" : "Turn the phone's light on"; };

  /** After a call or another app the phone can measure directions from a new zero, and they may sit differently. */
  const onHide = () => { if (document.hidden) { if (running) pause(); zero = turned = null; looks = strayed = 0; } };
  document.addEventListener("visibilitychange", onHide);

  const setup = h("div", { class: "statement", hidden: got.size > 0 }, h("b", {}, "Set up: "), "they sit in a chair facing a big window in daylight, with room to walk all the way around. No direct sun. No glasses, hat, hood or chain. Collar open so the neck shows, long hair behind the ears. They look at one spot straight ahead, not at the phone, mouth closed, and hold still for a minute or two. You move, they don't. Charge the phone first and turn off screen recording, or it gets hot.");

  const clear = h("button", { class: "wide", hidden: true, onclick: attempt(async () => { if (await ask("Delete these photos and start over?", "Delete them")) await startOver(s); }) }, "Delete these photos and start over");
  const current = () => steps.find((x) => !got.has(x.id) && !skipped.has(x.id));
  const refresh = () => { info.textContent = `${got.size} of ${steps.length} photos`; clear.hidden = !got.size || running; lamp.hidden = running || !!got.size || !camera.canShine; lampLabel(); };

  const onTurn = (e) => { if (e.alpha == null) return; sensors = true; turned = cameraDirection(e.alpha, e.beta, e.gamma); };
  const onMove = (e) => {
    const r = e.rotationRate, a = e.acceleration;
    moved = performance.now();
    if (r) still = steady.update(Math.hypot(r.alpha, r.beta, r.gamma), Math.hypot(a?.x ?? 0, a?.y ?? 0, a?.z ?? 0), moved);
  };

  async function begin() {
    // Safari only asks for motion access straight after a tap.
    if (typeof DeviceMotionEvent !== "undefined" && DeviceMotionEvent.requestPermission) {
      if (await DeviceMotionEvent.requestPermission().catch(() => "denied") !== "granted") {
        warn.textContent = "The scan needs motion access to know where you are around them. Close this page completely, open it again and tap Allow.";
        return;
      }
    }
    addEventListener("deviceorientation", onTurn);
    addEventListener("devicemotion", onMove);
    cue.open();
    if (got.size && Date.now() - lastPhoto > SITTING_MS) return restart();
    if (!lit && !await checkLight()) return;
    if (closed) return;
    warn.textContent = "";
    keepAwake(true);
    running = setup.hidden = true;
    scrollTo(0, 0);
    seenAt = performance.now();
    main.textContent = "Pause";
    next();
  }

  const restart = attempt(async () => { await outbox.empty(); restartScreen(await api("GET", `people/${s.id}`)); });

  function pause(text = "Paused") {
    running = false;
    keepAwake(false);
    now.hidden = skip.hidden = true;
    main.textContent = got.size ? "Continue" : "Start";
    say.textContent = text;
    note = null;
  }

  /** Takes a test photo and refuses to start without enough light. The lens that magnifies needs more of it, so the main one gets a try too. */
  async function checkLight() {
    main.disabled = busyNow = true;
    warn.textContent = "";
    say.textContent = "Checking the light. Point the phone at their face";
    cue.say(say.textContent);
    try {
      let test;
      // Back to the better lens, in case there is more light now.
      if (fellBack && !got.size) { await camera.open(video, false, "telephoto"); await new Promise((ok) => setTimeout(ok, 1200)); }
      for (;;) {
        const measure = async () => { const from = performance.now(), blob = await camera.shoot(), took = performance.now() - from; return { ...await store.readPhoto(blob), took, lens: camera.lens }; };
        test = await measure();
        // The small live picture keeps the phone cool. Where it makes photos small or slow, the big one comes back.
        if (area(test.size) < 6e6 || (camera.light && test.took > 2500)) { camera.light = false; await camera.reopen(); await new Promise((ok) => setTimeout(ok, 800)); test = await measure(); }
        if (closed) return false;
        if (camera.lens !== "telephoto" || (area(test.size) >= 6e6 && !lightProblem(test)) || got.size) break;
        await camera.open(video, false, "wide");
        fellBack = true;
        await new Promise((ok) => setTimeout(ok, 1200)); // Let it settle on an exposure.
      }
      const small = area(test.size) < 6e6, dark = lightProblem(test) ?? (test.iso ? null : tooDark(video) ? "Too dark for a sharp face" : null);
      if (small || dark) {
        say.textContent = small ? "The camera only gives small photos" : dark;
        warn.textContent = small ? `${megapixels(test.size)} megapixels instead of about 12. Close every other app that uses the camera, turn off Low Power Mode, swipe this app away and open it again.`
          : `The scan can't start like this, because the phone would smear the skin. Put two or three lamps within 3 feet of their face, or sit them facing a big window in daylight. Then tap Check again.${camera.canShine && !camera.torch ? " If there is no lamp, use the phone's light below." : ""}${lightReading(test)}`;
        cue.say(say.textContent);
        main.textContent = "Check again";
        return false;
      }
      await camera.lock();
      return lit = true;
    } finally { main.disabled = busyNow = false; }
  }

  function next() {
    const step = current();
    stepSince = performance.now();
    stillSince = 0;
    now.hidden = skip.hidden = true;
    refresh();
    if (!step) return finish();
    prompter.clear();
    const words = { level: "Walk around them slowly at eye level. Stop at each photo", back: "Keep going, around the back", above: "Now three from above. Raise the phone and point it down at their face", below: "Last three, from below. Lower the phone and point it up at their face" }[step.pass];
    if (step.pass !== spoken) cue.say(words);
    spoken = step.pass;
  }

  const finish = attempt(async () => {
    pause("Checking the scan");
    main.disabled = true;
    await outbox.empty();
    if (closed) return;
    main.disabled = false;
    if (current()) return; // A photo could not be stored after all.
    const fresh = await api("GET", `people/${s.id}`), verdict = headVerdict(fresh.done.head, false);
    if (verdict.good) { cue.finished(); await cue.say("Good scan"); }
    if (!closed) verdictScreen(fresh, verdict);
  });

  /** Something was wrong with a photo. Says it, and makes sure nobody gets stuck. */
  async function reject(step, problem) {
    const n = (tries.get(step.id) ?? 0) + 1;
    tries.set(step.id, n);
    note = { text: `${problem.text}. Taking it again`, until: performance.now() + 1800 };
    cue.again();
    if (n === 1 || n % 3 === 0) cue.say(problem.text);
    lightFails = problem.kind === "light" ? lightFails + 1 : 0;
    smallFails = problem.kind === "small" ? smallFails + 1 : 0;
    if (problem.kind === "small" && smallFails < 3) { camera.light = false; await camera.reopen(); }
    else if (problem.kind === "small") { pause("The camera only gives small photos"); warn.textContent = "Close this app completely, open it again and carry on within a few minutes. Your photos are kept."; }
    if (lightFails >= 4) { pause("The light changed"); warn.textContent = "The light on the face is different from the first photo. Bring it back to how it was and tap Continue. Or tap Back and send what you have."; lightFails = 0; }
    if (problem.kind === "dark" && n >= 3) { lit = false; pause("Too dark now"); warn.textContent = "The light got weaker. Bring it back, then tap Continue."; }
    skip.hidden = n < 3;
  }

  async function shoot(step, byHand = false) {
    busyNow = true;
    say.textContent = "Hold still";
    const where = view(), want = LENSES[camera.lens];
    try {
      const blob = await camera.shoot();
      if (closed) return;
      const check = await inspect(landmarker, blob, want.size[0]);
      if (closed) return;
      let problem = photoProblem(step, check, { pixels: want.pixels }, good);
      // The tracker's angle in the photo itself: the phone may have moved on while the photo was taken.
      if (!problem && check.pose && step.pitch === 0 && Math.abs(step.yaw) <= 45 && base && Math.abs(wrap(check.pose.yaw - base.yaw - step.yaw)) > 13) problem = { kind: "moved", text: "The phone moved" };
      if (!problem && camera.weak) problem = { kind: "small", text: "The camera didn't give a real photo" };
      if (!problem && byHand && where && (sensors || live) && (Math.abs(wrap(step.yaw - where.yaw)) > 30 || Math.abs(step.pitch - where.pitch) > 28)) problem = { kind: "place", text: "That isn't the spot for this photo. Follow the arrow" };
      const flag = problem && tolerated(step, problem, check, tries.get(step.id) ?? 0) ? problem.kind : null;
      if (problem && !flag) return await reject(step, problem);
      const angles = check.pose ? { yaw: check.pose.yaw - (base?.yaw ?? 0), pitch: check.pose.pitch - (base?.pitch ?? 0) } : where;
      cue.took();
      tookAt = performance.now();
      lastPhoto = Date.now();
      lightFails = smallFails = 0;
      got.add(step.id);
      good.push({ ...{ ...kept(check), flag }, iso: check.iso, ms: check.ms, ...step });
      outbox.add({
        path: `people/${s.id}/photo/head`, blob,
        info: {
          pass: step.pass, bin: numbers.get(step.id), timestamp_s: tookAt / 1000, lens: camera.lens, white_balance_locked: camera.whiteBalanceLocked, torch: camera.torch, heading_deg: turned?.heading, elevation_deg: turned?.elevation, check: { ...kept(check), flag },
          head_pose: angles && { yaw_deg: angles.yaw, pitch_deg: angles.pitch, roll_deg: check.pose?.roll ?? null, matrix: face?.matrix ?? null, exact: !!check.pose && !byHand },
        },
        failed() { got.delete(step.id); pause("That photo could not be stored"); refresh(); },
      });
      if (running) next();
    } catch (e) { if (!e.outdated) toast(e.message); } finally { busyNow = false; stillSince = 0; }
  }

  /**
   * Where the camera sees the head from. The face tells where the front is. After that only the phone's own turning counts: from above
   * and from the side the tracker is far off, and switching between the two made the instructions jump.
   */
  function view() {
    if (turned && zero !== null && looks >= 8) return { yaw: wrap(turned.heading - zero), pitch: -turned.elevation };
    return live ? { yaw: live.yaw, pitch: live.pitch } : turned && zero !== null ? { yaw: wrap(turned.heading - zero), pitch: -turned.elevation } : null;
  }

  /** Decides from the latest look whether to take a photo, and what to say. */
  function judge(at) {
    const step = current(), waited = at - stepSince, hold = { text: "Hold still", arrow: null };
    if (!step) return null;
    const here = view(), want = LENSES[camera.lens], side = Math.abs(step.yaw);
    now.hidden = waited < (sensors ? 6000 : 3000) || (side <= 45 && step.pitch === 0 && !live);
    if (waited > 15000) skip.hidden = false;
    if (!sensors && at - moved > 4000 && waited > 4000 && side > 45) return { text: "This phone gives no motion data. Go there and tap Take this photo now", arrow: null };
    if (!base && step.pass !== "back") return { text: "Start in front of them, at eye level, with their face in the oval", arrow: null };
    if (!here) return { text: "Point the phone at their face from the front", arrow: null };
    if (strayed && at - strayed > 1200) return { text: "They moved their head. Ask them to look at their spot again", arrow: null };
    // Any position still missing counts when passing by, not only the one being asked for.
    const hit = atStep(step, here) ? step : steps.find((x) => !got.has(x.id) && !skipped.has(x.id) && atStep(x, here));
    if (!hit) return walkHint(step, here);
    if (hit.pitch === 0 && Math.abs(hit.yaw) <= 45) {
      if (!live) return { text: "I can't see their face. Put it in the oval", arrow: null };
      const problem = aimProblem(face, faceShare(live.distance, video.videoWidth, video.videoHeight), want.size);
      if (problem) return { text: problem, arrow: null, off: true };
    }
    if (still || (!moved && stillSince && at - stillSince > 350)) shoot(hit);
    return hold;
  }

  function track(at) {
    face = null;
    // Further around there is nothing to track, only faces it imagines in hair or an ear. Not looking also keeps the phone cool.
    if (looks >= 8 && turned && Math.abs(wrap(turned.heading - zero)) > 60) { live = null; strayed = stillSince = 0; seenAt = at; return; }
    try { face = tracker.look(landmarker, video, at); } catch { landmarker.failed = true; }
    if (!face) { live = null; stillSince = 0; strayed = 0; return; }
    const raw = headAngles(face.matrix), elevation = turned?.elevation ?? 0;
    // The first look from the front, at eye level, is the middle that everything else is measured from.
    if (!base && Math.abs(raw.yaw) < 14 && Math.abs(raw.pitch) < 25 && Math.abs(elevation) < 14) base = { yaw: raw.yaw, pitch: raw.pitch + elevation };
    const a = { ...raw, yaw: raw.yaw - (base?.yaw ?? 0), pitch: raw.pitch - (base?.pitch ?? 0), time: at };
    const speed = live ? Math.hypot(a.yaw - live.yaw, a.pitch - live.pitch) / Math.max(0.01, (at - live.time) / 1000) : 999;
    if (speed > 20) stillSince = 0; else stillSince ||= at;
    live = a;
    seenAt = at;
    if (!turned || !base || Math.abs(a.yaw) > 45 || Math.abs(elevation) > 12) { strayed = 0; return; }
    const at0 = wrap(turned.heading - a.yaw);
    if (zero === null) zero = at0;
    const off = wrap(at0 - zero);
    // The phone's turning and the face's turning should agree. If they don't, the head moved.
    if (looks >= 8 && Math.abs(off) > 13) {
      strayed ||= at;
      if (at - strayed > 6000) { zero = at0; strayed = 0; } // They sit differently now, or the sensor drifted. Carry on from here.
      return;
    }
    strayed = 0;
    looks += 1;
    zero = wrap(zero + off * (looks < 8 ? 0.3 : 0.02));
  }

  function renew(at) {
    if (renewing || !landmarker || at - renewedAt < 4000) return;
    if (!landmarker.failed && !landmarker.broken() && !(at - seenAt > 5000 && Math.abs(view()?.yaw ?? 0) < 30)) return;
    renewing = true;
    restarts += 1;
    tracker.again(landmarker).then((x) => { landmarker = x; }).catch(() => { pause("Face tracking stopped"); warn.textContent = "Close this app completely and open it again."; }).finally(() => { renewing = false; renewedAt = performance.now(); });
  }

  function loop() {
    if (closed) return;
    frame = requestAnimationFrame(loop);
    const at = performance.now();
    // Ten times a second is enough for the screen, five for the tracker. Every frame of both made the phone overheat.
    if (at - ticked < 95) return;
    ticked = at;
    if (running && video.paused) video.play().catch(() => {});
    let order_ = null;
    if (landmarker && !renewing && !busyNow && video.readyState >= 2) {
      if (at - tracked >= 190) { tracked = at; track(at); }
      if (running) { renew(at); order_ = judge(at); if (order_) order_ = prompter.update(order_, at); }
    }
    if (order_) {
      if (note && at < note.until) say.textContent = note.text;
      else if (!busyNow) { say.textContent = order_.text; cue.follow(order_.text); }
      arrow.className = `arrow ${order_.arrow ?? ""}`;
    } else if (!running) arrow.className = "arrow";
    const green = at - tookAt < 450, step = current();
    stage.classList.toggle("took", green);
    drawOval(oval, video, LENSES[camera.lens ?? "wide"], step, green || (running && order_ && !order_.off && live), Math.abs(view()?.yaw ?? 0) > 38);
    drawMap(map, steps, got, running ? step : null, view());
    if (at - wrote > 500) {
      wrote = at;
      const v = view();
      status.textContent = [`Version ${VERSION}`, camera.lens ? `${camera.lens} lens` : "no camera", `picture ${video.videoWidth}x${video.videoHeight}`, v ? `turn ${Math.round(v.yaw)}, tilt ${Math.round(v.pitch)}` : "no position", live ? `face ${Math.round(faceShare(live.distance, video.videoWidth, video.videoHeight) * 100)}%` : "no face", `next ${step?.id ?? "none"}`, `color ${camera.whiteBalanceLocked ? "locked" : "not locked"}`, `restarts ${restarts}`, camera.light ? "small stream" : "big stream"].join(" · ");
    }
  }

  show(
    top("Head scan", toSteps(s)),
    setup,
    stage, info, warn, main, lamp, now, skip,
    clear, voiceButton(),
    status,
  );
  leave = () => {
    closed = true;
    running = false;
    cancelAnimationFrame(frame);
    removeEventListener("deviceorientation", onTurn);
    removeEventListener("devicemotion", onMove);
    document.removeEventListener("visibilitychange", onHide);
    camera.close();
    camera.light = camera.torch = false;
    cue.close();
    keepAwake(false);
  };
  refresh();
  camera.light = true;
  const lens = s.done.head.length ? s.done.lens : "telephoto"; // All photos of a scan come from one lens.
  Promise.all([camera.open(video, false, lens), tracker.open().then((x) => { landmarker = x; })]).then(() => {
    if (closed) return;
    seenAt = performance.now();
    main.disabled = false;
    refresh();
    loop();
    say.textContent = `Stand in front of them, ${LENSES[camera.lens].away} away. Face in the oval, then tap Start`;
  }).catch((e) => { say.textContent = e.name === "NotAllowedError" ? "Camera access was refused. Reload the page and tap Allow." : camera.stream ? "Face tracking didn't load. Close this app completely and open it again." : e.message; });
}

async function startOver(s) {
  await outbox.empty();
  await api("DELETE", `people/${s.id}/photo/head/all`);
  const fresh = await api("GET", `people/${s.id}`);
  return s.self ? guided(fresh, "head") : around(fresh);
}

/** How a finished scan turned out. A good one goes straight on to the next step. */
function verdictScreen(s, { good, over, problems }) {
  if (good) return person(s.id, s.done.head.some(isBehind) ? "Got the back of your head too" : `Good scan. All ${s.done.head.length} photos are sharp`);
  const again = h("button", { class: "wide", onclick: attempt(async () => { if (await ask(`Delete these ${s.done.head.length} photos and start over?`, "Delete them")) await startOver(s); }) }, "Scan again from the start");
  const fix = !over && sameSitting(s.done.head);
  menu(top("Almost", () => person(s.id)), h("p", {}, "The photos are saved. This is what's wrong with them:"), h("ul", {}, problems.map((x) => h("li", {}, x))), again,
    h("button", { class: "wide", onclick: busy(() => sendScreen(s)) }, "Send it anyway"),
    fix ? dock(h("button", { class: "go wide", onclick: () => (s.self ? guided(s, "head") : around(s)) }, "Take the missing photos")) : null);
}

/** Nine quick faces, with or without a face scan. The person looks at the front camera, also when somebody else did their head scan. */
function expressions(s) {
  if (posePhotos(s.done.expressions).length < POSE_STEPS.length) return guided(s, "expressions");
  return expressionsDone(s);
}

function expressionsDone(s) {
  const photos = posePhotos(s.done.expressions), weak = photos.filter((f) => f.reached === false || f.check?.flag).length;
  menu(top("Expressions", () => person(s.id)),
    h("p", {}, `All ${photos.length} photos are saved.${weak ? ` ${weak} of them came out weaker or less sharp than hoped. That's fine, the file says which.` : ""}`),
    h("button", { class: "wide", onclick: attempt(async () => {
      if (!await ask("Delete the expression photos and do them again?", "Delete them")) return;
      await api("DELETE", `people/${s.id}/photo/expressions/all`);
      guided(await api("GET", `people/${s.id}`), "expressions");
    }) }, "Do them again"), dock(h("button", { class: "go wide", onclick: () => person(s.id) }, "Keep them")));
}

/** Half a scan from another time never fits the other half. */
function restartScreen(s) {
  menu(top("Start over", () => person(s.id)),
    h("p", {}, "A head scan has to be done in one go. After a break the light, the hair or the way they sit is different, and the photos no longer fit together."),
    h("button", { class: "wide", onclick: busy(() => sendScreen(s)) }, "Send it as it is"),
    h("button", { class: "wide", onclick: attempt(async () => { if (await ask("Delete the photos and start over?", "Delete them")) await startOver(s); }) }, `Delete ${s.done.head.length === 1 ? "the old photo" : `the ${s.done.head.length} old photos`} and start over`));
}

function drawOval(canvas, video, lens, step, ok, wide) {
  const w = canvas.clientWidth, hgt = canvas.clientHeight, ratio = Math.min(2, devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(hgt * ratio); }
  const g = canvas.getContext("2d");
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, w, hgt);
  if (!video.videoWidth) return;
  const scale = Math.min(w / video.videoWidth, hgt / video.videoHeight) * Math.max(video.videoWidth, video.videoHeight);
  const [least, most] = step?.pass === "close" ? lens.close : lens.size, tall = (least + most) / 2 * scale;
  g.lineWidth = 3;
  g.setLineDash([12, 9]);
  g.strokeStyle = ok ? "#3df0a0" : "#ffb52e";
  g.beginPath();
  // From the side a head is as deep as it is tall.
  g.ellipse(w / 2, hgt / 2, tall * (wide ? 0.56 : 0.37), tall * (wide ? 0.6 : 0.52), 0, 0, 2 * Math.PI);
  g.stroke();
}

/** The photos seen from above. The person faces down, toward where the helper starts. */
function drawMap(canvas, steps, got, next, here) {
  const g = canvas.getContext("2d"), at = (yaw, r) => [150 - Math.sin(yaw * Math.PI / 180) * r, 150 + Math.cos(yaw * Math.PI / 180) * r];
  const far = (x) => (x.pitch < -10 ? 62 : x.pitch > 10 ? 136 : 100);
  g.clearRect(0, 0, 300, 300);
  g.fillStyle = "#000b";
  g.beginPath(); g.arc(150, 150, 150, 0, 7); g.fill();
  g.fillStyle = "#f2f6ff";
  g.beginPath(); g.ellipse(150, 150, 20, 25, 0, 0, 7); g.moveTo(143, 172); g.lineTo(150, 188); g.lineTo(157, 172); g.fill();
  for (const x of steps.filter(inPassing)) {
    const [px, py] = at(x.yaw, far(x)), target = next?.id === x.id;
    g.fillStyle = got.has(x.id) ? "#3df0a0" : target ? "#ffb52e" : "#ffffff55";
    g.beginPath(); g.arc(px, py, target ? 12 : 8, 0, 7); g.fill();
  }
  if (!here) return;
  const [px, py] = at(here.yaw, far(here));
  g.strokeStyle = "#3aa8ff";
  g.lineWidth = 6;
  g.beginPath(); g.arc(px, py, 15, 0, 7); g.stroke();
}

// ---------- scanning your own face ----------

/** A 3D head shows each move, the tracker watches for it, and the photo takes itself. */
function guided(s, section) {
  const faces = section === "expressions";
  if (!faces && s.done.head.length) {
    const verdict = headVerdict(s.done.head, true);
    if (verdict.good) return verdictScreen(s, verdict);
    if (verdict.over || !sameSitting(s.done.head)) return restartScreen(s);
  }
  const steps = faces ? [...POSE_STEPS] : [...FACE_STEPS]; // Skip changes the order, so it needs its own list.
  const got = new Set(faces ? posePhotos(s.done.expressions).map((f) => `${f.pass}_${f.view}`) : s.done.head.filter((f) => f.pass === "turn").map((f) => steps[f.bin]?.id));
  const tries = new Map();
  const good = faces ? [] : s.done.head.filter((f) => f.check).map((f) => ({ ...f.check, iso: f.iso, ms: f.exposure_ms, ...steps[f.bin] }));
  let landmarker = null, running = false, closed = false, shooting = false, spoken = "", frame = 0;
  let live = null, last = null, lostAt = 0, base = null, rest = null, stillSince = 0, stepSince = 0, shown = { yaw: 0, pitch: 0 }, tookAt = -1e9, dark = false, checkedLight = 0, placed = false;
  let turnedAt = -1e9, seenAt = 0, timed = false, renewing = false, renewedAt = 0, renewals = 0, straight = true, wrote = 0, restarts = 0, lit = false, checking = false, small = 0, lastPrint = "", changedAt = 0, briefing = false;
  // Only for expressions: whether the face was asked for, how long it's being held, its strongest moment and the photos taken of it so far.
  let asked = false, heldSince = 0, strength = 0, peak = 0, peakAt = 0, takes = [];
  if (faces) rest = posePhotos(s.done.expressions).find((f) => f.pass === "neutral" && f.view === "front")?.shapes ?? null;

  const video = h("video", { muted: true, playsInline: true, autoplay: true });
  const model = h("canvas", { class: "guide", "aria-hidden": "true" }), ring = h("canvas", { class: "ring", width: 520, height: 520, "aria-hidden": "true" });
  const arrow = h("div", { class: "arrow", "aria-hidden": "true" }), say = h("div", { class: "order", role: "status" }, "Getting ready");
  const stage = h("div", { class: "face" }, h("div", { class: "shape" }, model, arrow), say, h("div", { class: "mirrorbox" }, h("div", { class: "lens" }, video), ring));
  const info = h("p", { class: "dim count" }), warn = h("p", { class: "bad" });
  const main = h("button", { class: "go wide", disabled: true, onclick: attempt(async () => (running ? stop() : lit ? begin() : checkLight())) }, "Start");
  const skip = h("button", { class: "wide", hidden: true, onclick: () => {
      const c = current();
      if (!c || shooting) return;
      if (faces) for (const x of steps.filter((x) => x.pose === c.pose)) steps.splice(steps.indexOf(x), 1);
      else steps.push(...steps.splice(steps.indexOf(c), 1));
      next();
    },
  }, faces ? "Skip this face" : "Skip this one for now");
  const timer = h("button", { class: "wide", hidden: true, onclick: () => { timed = true; stepSince = performance.now(); } }, "Take this one on a timer");
  const status = h("p", { class: "dim status" });
  const clear = h("button", {
      class: "wide", hidden: true, onclick: attempt(async () => {
        if (!await ask("Delete these photos and start over?", "Delete them")) return;
        await outbox.empty();
        await api("DELETE", `people/${s.id}/photo/${section}/all`);
        guided(await api("GET", `people/${s.id}`), section);
      }),
  }, "Delete these photos and start over");
  const flash = flashLight(), flashButton = flash.button;
  const guide = guideHead(model);
  // The order can change with Skip, but a photo's number always means the same position.
  const numbers = new Map(steps.map((x, i) => [x.id, i]));

  const current = () => steps.find((x) => !got.has(x.id));
  const refresh = () => { info.textContent = `${got.size} of ${steps.length} done`; clear.hidden = !got.size; };

  /** Takes a test photo. The camera's own numbers say how much light there is, which the picture itself hides. */
  async function checkLight() {
    if (checking) return;
    checking = main.disabled = true;
    cue.open();
    say.textContent = "Checking the light. Look at the phone";
    cue.say(say.textContent);
    warn.textContent = "";
    try {
      let test = await store.readPhoto(await camera.shoot());
      if (area(test.size) < 6e6) {
        await camera.reopen();
        test = await store.readPhoto(await camera.shoot());
      }
      if (closed) return;
      // Every iPhone this runs on has a front camera of 7 megapixels or more.
      const soft = area(test.size) < 6e6, problem = soft ? "The camera only gives small photos" : lightProblem(test) ?? (!test.iso && tooDark(video) ? "Too dark for a sharp face" : null);
      if (!problem) {
        lit = true;
        if (faces) await camera.lock();
        return begin();
      }
      say.textContent = problem;
      warn.textContent = soft ? `${megapixels(test.size)} megapixels instead of about 12. Close every other app that uses the camera, turn off Low Power Mode, swipe this app away and open it again.` : `Turn the screen brightness all the way up and hold the phone closer. If that's not enough, face a window in daylight, or turn on every lamp in front of you. In dim light the phone smears the skin away.${lightReading({ ...test, lens: "front" })}`;
      main.textContent = "Check again";
      cue.say(problem);
    } finally { checking = main.disabled = false; }
  }

  function begin() {
    warn.textContent = "";
    cue.open();
    keepAwake(true);
    running = true;
    skip.hidden = false;
    seenAt = performance.now();
    main.textContent = "Pause";
    spoken = "";
    flashButton.hidden = true; // The light has to stay the same from here on.
    document.body.classList.add("running");
    if (faces && current()?.view === "side") got.delete(`${current().pose}_front`); // The face was let go, so it starts again from the front.
    if (got.size) return next();
    // How it works comes first. The photos wait for it.
    briefing = true;
    say.textContent = faces ? "Copy each face strongly and hold it until the chime" : "Keep the phone still. Move only your head";
    cue.say(faces ? "intro faces" : "intro self").finally(() => { briefing = false; if (!closed && running) next(); });
  }

  function stop() {
    running = briefing = false;
    document.body.classList.remove("running");
    flashButton.hidden = !!got.size;
    keepAwake(false);
    skip.hidden = timer.hidden = true;
    main.textContent = got.size ? "Continue" : "Start";
    say.textContent = "Paused";
  }

  function next() {
    const step = current();
    stepSince = performance.now();
    stillSince = 0;
    renewals = 0;
    refresh();
    if (!step) return finish();
    if (faces) {
      heldSince = peak = 0;
      takes = [];
      asked = step.view === "side";
      if (asked) cue.order(step.say);
      return;
    }
    if (step.say !== spoken) { spoken = step.say; cue.say(step.say); }
  }

  const finish = attempt(async () => {
    stop();
    say.textContent = faces ? "All done" : "Checking the scan";
    main.disabled = true;
    await outbox.empty();
    if (closed) return;
    main.disabled = false;
    if (current()) { say.textContent = "Paused"; return; } // A photo could not be stored after all.
    const fresh = await api("GET", `people/${s.id}`), verdict = headVerdict(fresh.done.head, true);
    if (faces || verdict.good) { cue.finished(); await cue.say(faces ? "All faces done" : "Good scan"); }
    if (closed) return;
    return faces ? person(s.id, "Nine faces done") : verdictScreen(fresh, verdict);
  });

  /** A photo that isn't good enough is never kept. Says why and tries again, and after three tries offers to move on. */
  async function reject(step, problem) {
    const n = (tries.get(step.id) ?? 0) + 1;
    tries.set(step.id, n);
    stepSince = performance.now();
    small = problem.kind === "small" ? small + 1 : 0;
    cue.again();
    toast(`${problem.text}, so it takes it again.`);
    if (n === 1) cue.say(problem.text);
    if (small >= 3) {
      stop();
      warn.textContent = "The camera now only gives small, soft photos. Close this app completely, open it again and continue here within a few minutes. Your photos are kept.";
    } else if (small) await camera.reopen();
    else if (n >= 4 && problem.kind === "face") {
      stop();
      warn.textContent = "The photos don't show your face clearly enough to use. Face the light, fit your face in the oval and take off anything that covers it, then tap Continue.";
      tries.delete(step.id);
    }
    else if (n >= 3 && ["dark", "light"].includes(problem.kind)) {
      stop();
      lit = false;
      warn.textContent = problem.kind === "dark" ? "There isn't enough light any more. Bring it back, then tap Continue." : "The light on your face is different from the first photo. Bring it back to how it was and tap Continue, or delete these photos and start over.";
    }
  }

  /**
   * Takes a photo of an expression. Nobody gets stuck on a face: after three photos the best one is kept, whatever is wrong with it,
   * and the file says so.
   */
  async function shootFace(step) {
    shooting = true;
    const aim = peak;
    try {
      const blob = await camera.shoot();
      if (closed) return;
      const check = await inspect(landmarker, blob, 0.25, 4);
      if (closed) return;
      if (camera.weak || area(check.size) < 6e6) {
        small += 1;
        cue.again();
        if (small < 3) return await camera.reopen();
        stop();
        warn.textContent = "The camera now only gives small, soft photos. Close this app completely, open it again and continue here. Your photos are kept.";
        return;
      }
      small = 0;
      const made = check.shapes && (step.pose === "neutral" || rest) ? poseStrength(step.pose, check.shapes, rest) : null;
      let problem = landmarker ? photoProblem({ ...step, pass: "hairline" }, check, { pixels: 900 }, []) : null;
      if (!problem && step.pose !== "eyes_closed_lips_pressed" && check.blink > (["smile", "angry"].includes(step.pose) ? 0.7 : 0.5)) problem = { kind: "eyes", text: "The eyes were closed" };
      if (!problem && made !== null && aim >= 1 && made < 0.8 * Math.min(aim, 1.2)) problem = { kind: "weak", text: "Keep holding it" };
      takes.push({ blob, check, made, problem, at: performance.now() });
      if (problem && takes.length < 3 && !timed) {
        cue.again();
        cue.order(problem.text);
        stepSince = performance.now();
        heldSince = peak = 0;
        return;
      }
      const usable = (x) => !x.problem || x.problem.kind === "weak";
      const best = takes.reduce((a, b) => (usable(b) - usable(a) || (b.made ?? 0) - (a.made ?? 0)) > 0 ? b : a), pose = best.check.pose;
      cue.took();
      tookAt = performance.now();
      got.add(step.id);
      if (step.id === "neutral_front" && best.check.shapes) rest = best.check.shapes;
      outbox.add({
        path: `people/${s.id}/photo/${section}`, blob: best.blob,
        info: {
          pass: step.pose, view: step.view, bin: null, lens: "front", timestamp_s: best.at / 1000, white_balance_locked: camera.whiteBalanceLocked,
          check: { ...kept(best.check), flag: best.problem?.kind ?? null },
          reached: best.made === null ? null : best.made >= 1, strength: best.made === null ? null : Math.round(best.made * 100) / 100,
          shapes: best.check.shapes && Object.fromEntries(Object.entries(best.check.shapes).map(([k, v]) => [k, Math.round(v * 1e4) / 1e4])),
          points: best.check.points, points_image_size: best.check.shown,
          head_pose: pose && { yaw_deg: pose.yaw - (base?.yaw ?? 0), pitch_deg: pose.pitch - (base?.pitch ?? 0), roll_deg: pose.roll, matrix: best.check.matrix, exact: true },
        },
        failed() { got.delete(step.id); stop(); refresh(); },
      });
      if (running) next();
    } catch (e) { if (!e.outdated) toast(e.message); } finally { shooting = false; }
  }

  async function shoot(step) {
    if (faces) return shootFace(step);
    shooting = true;
    const pose = live ?? last;
    try {
      const blob = await camera.shoot();
      if (closed) return;
      const check = await inspect(landmarker, blob, 0.25);
      if (closed) return;
      let problem = photoProblem(step, check, { pixels: 900 }, good);
      if (!problem && camera.weak) problem = { kind: "small", text: "The camera didn't give a real photo" };
      if (!problem && !check.iso && tooDark(video)) problem = { kind: "dark", text: "Too dark for a sharp face" };
      const flag = problem && tolerated(step, problem, check, tries.get(step.id) ?? 0) ? problem.kind : null;
      if (problem && !flag) return await reject(step, problem);
      cue.took();
      tookAt = performance.now();
      got.add(step.id);
      good.push({ ...{ ...kept(check), flag }, iso: check.iso, ms: check.ms, ...step });
      outbox.add({
        path: `people/${s.id}/photo/${section}`, blob,
        info: {
          pass: "turn", bin: numbers.get(step.id), timestamp_s: tookAt / 1000, check: { ...kept(check), flag },
          head_pose: pose && { yaw_deg: pose.yaw, pitch_deg: pose.pitch, roll_deg: pose.roll, matrix: pose.matrix, exact: !!live && !step.profile },
        },
        failed() { got.delete(step.id); stop(); refresh(); },
      });
    } catch (e) { if (!e.outdated) toast(e.message); } finally { shooting = false; }
    if (!closed && running) next();
  }

  /** Decides from the latest look at the face whether to take a photo and what to say. */
  function judge(now, face) {
    const step = current(), waited = now - stepSince;
    if (!step) return null;
    if (!landmarker || timed) { // No tracker, or it can't see this person: a slow countdown instead.
      const left = Math.ceil((4500 - waited) / 1000);
      if (faces && !asked) { asked = true; cue.order(step.say); }
      if (left <= 0) shoot(step);
      return { text: `${step.say}${step.profile ? ", all the way to the side" : ""}. Photo in ${Math.max(1, left)}`, arrow: null };
    }
    if (dark) return { text: "Too dark. Face a window or a lamp", arrow: null, straight: true };
    if (!live) {
      // Sideways, the tracker loses the face. That is the signal that the turn is complete.
      if (step.profile && now - turnedAt < 6000) {
        if (now - lostAt > 900) shoot(step);
        return { text: "Hold still", arrow: null };
      }
      if (last && Math.abs(last.yaw) > 38 && now - lostAt < 5000) return { text: "Turn back toward the phone", arrow: null, straight: true };
      return { text: "I can't see your face. Look straight at the phone", arrow: null, straight: true };
    }
    const problem = Math.abs(live.yaw) < 35 ? framing(face, live.distance) : null;
    placed = !problem;
    if (problem) { stillSince = 0; return { text: problem, arrow: null, straight: true }; }
    const still = now - stillSince;
    if (faces) {
      if (!atPose(step, live)) {
        heldSince = peak = 0;
        if (step.view === "front") return { text: "Look straight at the phone", arrow: null, straight: true };
        return live.yaw < step.yaw && (waited < 3000 || cue.talking) ? { text: step.say, arrow: "left" } : headHint(step, live);
      }
      if (!asked) { asked = true; stepSince = now; cue.order(step.say); }
      strength = poseStrength(step.pose, face.shapes, rest);
      if (strength > peak * 1.03) { peak = strength; peakAt = now; }
      if (!heldSince && cue.talking) return { text: step.view === "side" ? "Hold it" : step.say, arrow: null };
      heldSince ||= now;
      // The photo is for the strongest moment: the face is there and doesn't get any stronger. Someone who can't make it gets a photo of their best try.
      const held = now - heldSince, strong = strength >= 1 && strength >= peak * 0.9;
      if ((strong && now - peakAt > 450 && held > 600 && still > 300 && stillSince) || (held > 6000 && strength >= peak * 0.85) || held > 8000) { shoot(step); return { text: "Hold it", arrow: null }; }
      return { text: strong ? "Hold it" : held > 2500 && step.pose !== "neutral" ? "Stronger. As much as you can" : step.view === "side" ? "Hold it" : step.say, arrow: null };
    }
    if (step.profile) {
      if (Math.abs(live.yaw) > 72 && still > 400 && stillSince) { shoot(step); return { text: "Hold still", arrow: null }; }
      return headHint(step, live);
    }
    // Any position still missing counts, not only the one being shown.
    const hit = steps.find((x) => !got.has(x.id) && !x.profile && inPosition(x, live));
    if (hit && stillSince && still > 260) { shoot(hit); return { text: "Hold still", arrow: null }; }
    return headHint(step, live);
  }

  /** On a phone the tracker can stop seeing anything without an error. A new one gets it going again. */
  function renew(now) {
    if (!landmarker || renewing) return;
    // Broken, nobody seen for a while, or no photo for a long while.
    const due = landmarker.broken() || now - seenAt > 3000 || now - stepSince > 12000;
    if (!due || (renewals && now - renewedAt < 3000 * Math.min(8, 2 ** renewals))) return;
    renewing = true;
    renewals += 1;
    restarts += 1;
    tracker.again(landmarker).then((x) => { landmarker = x; }).catch(() => { landmarker = null; stepSince = performance.now(); })
      .finally(() => { renewing = false; renewedAt = performance.now(); });
  }

  function loop() {
    if (closed) return;
    frame = requestAnimationFrame(loop);
    const now = performance.now(), step = current();
    let order = null;
    if (running && !checking && video.paused) video.play().catch(() => {});
    if (running && !briefing && !shooting && !checking && !renewing && video.readyState >= 2) {
      let face = null;
      if (landmarker && !renewing) {
        try { face = tracker.look(landmarker, video, now); } catch { landmarker = null; stepSince = now; }
        if (now - checkedLight > 1000) { checkedLight = now; dark = tooDark(video); }
        // A broken tracker can also repeat its last answer forever. Real looks are never exactly the same.
        const print = face?.matrix.join();
        if (print !== lastPrint) { lastPrint = print; changedAt = now; }
        if (face && now - changedAt > 1500) face = null;
        if (face) {
          const raw = headAngles(face.matrix);
          // Phones are held a bit low or tilted. The first look straight ahead becomes the middle.
          if (!base && Math.abs(raw.yaw) < 14 && Math.abs(raw.pitch) < 25 && !framing(face, raw.distance)) base = { yaw: raw.yaw, pitch: raw.pitch };
          const a = { ...raw, yaw: raw.yaw - (base?.yaw ?? 0), pitch: raw.pitch - (base?.pitch ?? 0), matrix: face.matrix, time: now };
          const speed = live ? Math.hypot(a.yaw - live.yaw, a.pitch - live.pitch) / Math.max(0.01, (now - live.time) / 1000) : 999;
          if (speed > 30) stillSince = 0;
          else stillSince ||= now;
          live = last = a;
          if (step?.profile && a.yaw * Math.sign(step.yaw) > 38) turnedAt = now;
          seenAt = now;
          timed = false;
        } else {
          if (live) lostAt = now;
          live = null;
          stillSince = 0;
        }
        renew(now);
      }
      order = judge(now, face);
      straight = !!order?.straight;
      // Nobody should be stuck: after a while without a photo there is always another way.
      timer.hidden = timed || !landmarker || now - stepSince < 8000;
    }
    if (now - wrote > 500) {
      wrote = now;
      status.textContent = [`Version ${VERSION}`, `picture ${video.videoWidth}x${video.videoHeight}`, !landmarker ? "no tracking" : live ? `turn ${Math.round(live.yaw)}, tilt ${Math.round(live.pitch)}, distance ${Math.round(live.distance)}` : "no face", `position ${step?.id ?? "none"}${faces ? ` ${strength.toFixed(2)}` : ""}`, `restarts ${restarts}`].join(" · ");
    }
    if (order) {
      say.textContent = order.text;
      if (!shooting) cue.follow(order.text);
      arrow.className = `arrow ${order.arrow ?? ""}`;
    } else if (!running) arrow.className = "arrow";
    // The guide head repeats the move from where the person is now to where they should be.
    const green = now - tookAt < 450;
    if (step && running && straight) {
      for (const k of ["yaw", "pitch"]) shown[k] *= 0.8;
      guide.draw({ ...shown, expression: null, amount: 0, done: green });
    } else if (step) {
      const from = running && live && !step.profile ? live : step.profile ? { yaw: step.yaw * 0.6, pitch: 0 } : { yaw: 0, pitch: 0 };
      const t = Math.min(1, ((now - stepSince) % 2400) / 1100), ease = t * t * (3 - 2 * t);
      const goal = { yaw: from.yaw + (step.yaw - from.yaw) * ease, pitch: from.pitch + (step.pitch - from.pitch) * ease };
      for (const k of ["yaw", "pitch"]) shown[k] += (goal[k] - shown[k]) * 0.25;
      guide.draw({ ...shown, expression: faces ? step.pose : null, amount: !faces ? 0 : step.view === "side" ? 1 : ease, done: green });
    } else guide.draw({ done: true });
    stage.classList.toggle("took", green);
    drawRing(ring, got.size / steps.length, green, !running ? (step ? false : null) : live ? (Math.abs(live.yaw) < 35 ? placed : null) : straight ? false : null);
  }

  show(
    top(faces ? "Expressions" : "Face scan", toSteps(s)),
    flash.layer, stage, info, warn, main, flashButton, timer, skip,
    h("p", { class: "dim center" }, faces ? "Copy the 3D head strongly and hold it until the chime." : "Move only your head and copy the 3D head. You hear a chime for each photo."),
    h("div", { class: "setup" }, voiceButton(), clear),
    status,
  );
  document.body.className = "lamp";
  flashButton.hidden = !!got.size;
  leave = () => { closed = true; running = false; cancelAnimationFrame(frame); guide.close(); flash.close(); camera.close(); cue.close(); keepAwake(false); };
  refresh();
  loop();
  Promise.all([camera.open(video, true), tracker.open().then((x) => { landmarker = x; }).catch(() => { toast("Face tracking doesn't work in this browser, so photos use a countdown."); })]).then(() => {
    if (closed) return;
    main.disabled = false;
    if (current()) say.textContent = "Fit your face in the oval, then tap Start";
    else { say.textContent = "All done"; main.textContent = "Next"; main.replaceWith(h("button", { class: "go wide", onclick: () => person(s.id) }, "Next")); }
  }).catch((e) => { say.textContent = e.name === "NotAllowedError" ? "Camera access was refused. Reload the page and tap Allow." : e.message; });
}

/** The white screen as a lamp. HDR white is brighter than a normal page's, on phones that have it. */
function flashLight() {
  const saved = () => { try { return localStorage.getItem("epic-flash") !== "off"; } catch { return true; } };
  const video = h("video", { class: "flash", muted: true, playsInline: true, loop: true, "aria-hidden": "true" });
  let on = saved(), url = null, closed = false;
  const set = attempt(async () => {
    button.textContent = `Screen flash: ${on ? "on" : "off"}`;
    video.hidden = !on;
    if (!on) return video.pause();
    if (!url) {
      const { default: data } = await import("./flash.js");
      if (closed) return;
      video.src = url = URL.createObjectURL(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: "video/mp4" }));
    }
    await video.play().catch(() => {}); // Then the screen is plain white, which is fine too.
  });
  const button = h("button", { class: "wide", onclick: () => { on = !on; try { localStorage.setItem("epic-flash", on ? "on" : "off"); } catch { /* Not remembered next time. */ } set(); } });
  set();
  return { layer: video, button, close() { closed = true; video.pause(); if (url) URL.revokeObjectURL(url); } };
}

/** The back of the head and the ears from behind. Nobody can see the screen then, so the voice leads and the photos run on a clock. */
function behind(s) {
  let closed = false, running = false;
  const video = h("video", { muted: true, playsInline: true, autoplay: true }), say = h("div", { class: "order", role: "status" }, "Getting ready");
  const info = h("p", { class: "dim" }, `0 of ${BACK_STEPS.length} photos`), flash = flashLight();
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const tell = async (line, text) => { say.textContent = text; await cue.say(line); };
  const main = h("button", { class: "go wide", disabled: true, onclick: attempt(async () => {
    if (running) return;
    running = main.disabled = true;
    cue.open();
    cue.speaks = true; // Without the voice this can't be done.
    keepAwake(true);
    try {
      await tell("back start", "Turn your whole body to the left until your right shoulder points at the phone");
      await wait(1500);
      for (const [i, step] of BACK_STEPS.entries()) {
        await tell("back more", "Turn a little more to the left, and hold still");
        await wait(1100);
        if (closed) return;
        const blob = await camera.shoot(), check = await inspect(null, blob, 0.25);
        if (closed) return;
        cue.took();
        outbox.add({ path: `people/${s.id}/photo/head`, blob, info: {
          pass: "turn", bin: FACE_STEPS.length + i, timestamp_s: performance.now() / 1000, check: kept(check),
          head_pose: { yaw_deg: step.yaw, pitch_deg: 0, roll_deg: null, matrix: null, exact: false },
        }, failed() { toast("That photo could not be stored."); } });
        info.textContent = `${i + 1} of ${BACK_STEPS.length} photos`;
        await wait(450);
      }
      cue.finished();
      await tell("back end", "Done. You can turn around");
      await outbox.empty();
      if (!closed) { const fresh = await api("GET", `people/${s.id}`); verdictScreen(fresh, headVerdict(fresh.done.head, true)); }
    } finally { running = false; main.disabled = false; keepAwake(false); }
  }) }, "Start");
  show(top("Back of the head", toSteps(s)), flash.layer,
    h("div", { class: "face" }, say, h("div", { class: "mirrorbox" }, h("div", { class: "lens" }, video))), info,
    h("p", {}, "Stand the phone up at head height so it stays by itself, about 2 feet (60 cm) from you, with your whole head in the circle. Turn the sound up. The voice tells you when to turn, and a chime follows every photo. It takes about 40 seconds."),
    main);
  document.body.className = "lamp";
  leave = () => { closed = true; flash.close(); camera.close(); cue.close(); keepAwake(false); };
  camera.open(video, true).then(() => { if (!closed) { main.disabled = false; say.textContent = "Stand the phone up, then tap Start"; } })
    .catch((e) => { if (!e.outdated) say.textContent = e.name === "NotAllowedError" ? "Camera access was refused. Reload the page and tap Allow." : e.message; });
}

function drawRing(canvas, part, green, placed) {
  const g = canvas.getContext("2d"), count = 72;
  g.clearRect(0, 0, 520, 520);
  // How big the face should be. Gone while turning, when it no longer applies.
  if (placed !== null) {
    g.lineWidth = 5;
    g.setLineDash([16, 12]);
    g.strokeStyle = placed ? "#3df0a0" : "#ffb52e";
    g.beginPath();
    g.ellipse(260, 260, 118, 164, 0, 0, 2 * Math.PI);
    g.stroke();
    g.setLineDash([]);
  }
  g.lineWidth = 6;
  g.lineCap = "round";
  for (let i = 0; i < count; i += 1) {
    const a = i / count * 2 * Math.PI - Math.PI / 2, on = i < part * count;
    g.strokeStyle = green || on ? "#3df0a0" : "#4a6ba088";
    g.beginPath();
    g.moveTo(260 + Math.cos(a) * 236, 260 + Math.sin(a) * 236);
    g.lineTo(260 + Math.cos(a) * (on ? 254 : 248), 260 + Math.sin(a) * (on ? 254 : 248));
    g.stroke();
  }
}

const lightCheck = document.createElement("canvas");
function tooDark(video) {
  lightCheck.width = lightCheck.height = 24;
  const g = lightCheck.getContext("2d", { willReadFrequently: true });
  g.drawImage(video, 0, 0, 24, 24);
  const d = g.getImageData(4, 4, 16, 16).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
  return sum / 256 < 38;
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
    show(top("Check the room", () => person(s.id)),
      h("p", {}, "Pick the quietest room, with carpet, curtains or clothes around. Turn off fans and AC. Hold the phone about 20 cm from the mouth, a little to one side. Then record five seconds of silence."),
      status, go, next);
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

    show(top("Voice", () => person(s.id)), bar, count, style, direction, text, h("div", { class: "meter" }, level), verdict, go,
      h("div", { class: "row wide" }, prev, play, next), h("p", { class: "dim center" }, "Stop whenever you like. Every line is saved."));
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
  menu(brand("3D Capture Studio", "Private beta"),
  h("form", { onsubmit: (e) => { e.preventDefault(); open(); } }, box, h("button", { class: "go wide" }, "Open")));
}

if (PHONE) {
  navigator.serviceWorker?.register("./offline.js").catch(() => {});
  const lock = document.querySelector('meta[name="epic-lock"]')?.content;
  try {
    invite = JSON.parse(localStorage.getItem("epic-invite"));
  } catch { /* Storage is off. The first save will say so. */ }
  if (!lock || localStorage.getItem("epic-lock") === lock) home();
  else lockScreen(lock);
} else if (code) home();
else menu(top("3D Capture Studio"), h("p", {}, "Scan the QR code on your PC to open this page."));
