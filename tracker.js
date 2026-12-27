// Finds which way the face points, on this device. The tracker's files come with the page and nothing is sent anywhere.

let ready;
// The middle square of the picture, which is also what the round preview shows, made small. A phone's full
// camera picture is far bigger than the tracker needs and can make Safari drop its graphics memory.
const small = document.createElement("canvas");
small.width = small.height = 512;

const blobUrl = (text, type) => URL.createObjectURL(new Blob([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))], { type }));

async function load() {
  const [{ FaceLandmarker }, engine, model] = await Promise.all([import("./tracker/vision_bundle.js"), import("./tracker/engine.js"), import("./tracker/model.js")]);
  const wasm = blobUrl(engine.default, "application/wasm");
  // The browser can take a page's graphics away at any time. The tracker doesn't notice and keeps giving wrong answers.
  const canvas = document.createElement("canvas");
  let lost = false;
  canvas.addEventListener("webglcontextlost", () => { lost = true; });
  try {
    const made = await FaceLandmarker.createFromOptions({ wasmLoaderPath: new URL("./tracker/loader.js", import.meta.url).href, wasmBinaryPath: wasm }, {
      baseOptions: { modelAssetBuffer: Uint8Array.from(atob(model.default), (c) => c.charCodeAt(0)), delegate: "CPU" },
      canvas,
      runningMode: "VIDEO", numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
    });
    return Object.assign(made, { broken: () => lost });
  } finally { URL.revokeObjectURL(wasm); }
}

/** The skin's color on the forehead and both cheeks: the middle value of each channel. */
function skinOf(g, points) {
  const all = [[], [], []];
  for (const i of [151, 205, 425]) {
    const x = Math.round(points[i].x * 512) - 6, y = Math.round(points[i].y * 512) - 6;
    if (x < 0 || y < 0 || x > 500 || y > 500) continue;
    const d = g.getImageData(x, y, 12, 12).data;
    for (let k = 0; k < d.length; k += 4) for (const c of [0, 1, 2]) all[c].push(d[k + c]);
  }
  return all[0].length ? all.map((v) => v.sort((a, b) => a - b)[v.length >> 1]) : null;
}

export const tracker = {
  /** Loads once. If it fails, the next call tries again. */
  open() { return ready ??= load().catch((e) => { ready = undefined; throw e; }); },

  /** A fresh tracker in place of one that has stopped seeing anything. */
  async again(old) {
    ready = undefined;
    const fresh = await this.open();
    try { old.close(); } catch { /* It was broken already. */ }
    return fresh;
  },

  /** The face in this video frame or picture, or null. Positions are parts of the middle square. */
  look(landmarker, picture, timeMs, withSkin = false) {
    const width = picture.videoWidth ?? picture.width, height = picture.videoHeight ?? picture.height, side = Math.min(width, height);
    const g = small.getContext("2d", { willReadFrequently: true });
    g.drawImage(picture, (width - side) / 2, (height - side) / 2, side, side, 0, 0, 512, 512);
    const r = landmarker.detectForVideo(small, timeMs);
    if (!r.faceLandmarks.length || !r.facialTransformationMatrixes.length) return null;
    let x = 0, y = 0;
    for (const p of r.faceLandmarks[0]) { x += p.x; y += p.y; }
    const n = r.faceLandmarks[0].length;
    return {
      skin: withSkin ? skinOf(g, r.faceLandmarks[0]) : null,
      points: r.faceLandmarks[0], matrix: [...r.facialTransformationMatrixes[0].data], x: x / n, y: y / n,
      shapes: Object.fromEntries((r.faceBlendshapes[0]?.categories ?? []).map((c) => [c.categoryName, c.score])),
    };
  },
};
