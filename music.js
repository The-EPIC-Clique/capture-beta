// Plays the menu music. It is a song made with ElevenLabs, see brand/make_menu_music.py.
// It never overlaps a recording: stop() closes the audio engine, and the microphone waits for it.

/** The page's rules block every download made by code, so the MP3 travels inside a script file. */
async function load(context) {
  const { data, start, end } = await import("./menu-music.js");
  const buffer = await context.decodeAudioData(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer);
  return { buffer, loopStart: start, loopEnd: end };
}

let made, context = null, gain = null, wanted = false, closing = Promise.resolve();

const saved = () => { try { return localStorage.getItem("epic-music") !== "off"; } catch { return true; } };

export const music = {
  get on() { return saved(); },
  get playing() { return context?.state === "running"; },

  /** Starts or keeps playing. Browsers allow sound only after a tap, so the first tap in a menu calls this again. */
  async play() {
    if (!saved()) return;
    wanted = true;
    if (context) { if (context.state !== "running") context.resume().catch(() => {}); return; }
    const mine = context = new AudioContext();
    mine.resume().catch(() => {});
    try {
      const tune = await (made ??= load(mine));
      if (context !== mine) return;
      gain = new GainNode(mine, { gain: 0 });
      gain.gain.setTargetAtTime(0.5, mine.currentTime, 0.5);
      const source = new AudioBufferSourceNode(mine, { ...tune, loop: true });
      source.connect(gain).connect(mine.destination);
      source.start(); // From the quiet beginning. Only the main part repeats.
    } catch {
      made = undefined;
      if (context === mine) this.stop(); // The app works the same without music.
    }
  },

  /** Resolves once the audio engine is fully closed. */
  stop() {
    wanted = false;
    const old = context, level = gain;
    context = gain = null;
    if (old) {
      closing = (async () => {
        if (level && old.state === "running") {
          level.gain.cancelScheduledValues(old.currentTime);
          level.gain.setTargetAtTime(0, old.currentTime, 0.03);
          await new Promise((r) => setTimeout(r, 150));
        }
        await old.close().catch(() => {});
      })();
    }
    return closing;
  },

  toggle() {
    const on = !saved();
    try { localStorage.setItem("epic-music", on ? "on" : "off"); } catch { /* Not remembered next time. */ }
    if (on) this.play();
    else this.stop();
    return on;
  },
};

addEventListener("click", () => { if (wanted) music.play(); });
document.addEventListener("visibilitychange", () => {
  if (!context) return;
  if (document.hidden) context.suspend().catch(() => {});
  else if (wanted) context.resume().catch(() => {});
});
