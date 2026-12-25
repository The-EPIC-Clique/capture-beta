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

  /** The face in this video frame, or null. Positions are parts of the middle square. */
  look(landmarker, video, timeMs) {
    const side = Math.min(video.videoWidth, video.videoHeight);
    small.getContext("2d").drawImage(video, (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side, 0, 0, 512, 512);
    const r = landmarker.detectForVideo(small, timeMs);
    if (!r.faceLandmarks.length || !r.facialTransformationMatrixes.length) return null;
    let x = 0, y = 0;
    for (const p of r.faceLandmarks[0]) { x += p.x; y += p.y; }
    const n = r.faceLandmarks[0].length;
    return {
      matrix: [...r.facialTransformationMatrixes[0].data], x: x / n, y: y / n,
      shapes: Object.fromEntries((r.faceBlendshapes[0]?.categories ?? []).map((c) => [c.categoryName, c.score])),
    };
  },
};
