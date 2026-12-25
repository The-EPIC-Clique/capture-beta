// Finds which way the face points, on this device. The tracker's files come with the page and nothing is sent anywhere.

let ready;

const blobUrl = (text, type) => URL.createObjectURL(new Blob([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))], { type }));

async function load() {
  const [{ FaceLandmarker }, engine, model] = await Promise.all([import("./tracker/vision_bundle.js"), import("./tracker/engine.js"), import("./tracker/model.js")]);
  const wasm = blobUrl(engine.default, "application/wasm");
  try {
    return await FaceLandmarker.createFromOptions({ wasmLoaderPath: new URL("./tracker/loader.js", import.meta.url).href, wasmBinaryPath: wasm }, {
      baseOptions: { modelAssetBuffer: Uint8Array.from(atob(model.default), (c) => c.charCodeAt(0)), delegate: "CPU" },
      runningMode: "VIDEO", numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
    });
  } finally { URL.revokeObjectURL(wasm); }
}

export const tracker = {
  /** Loads once. If it fails, the next call tries again. */
  open() { return ready ??= load().catch((e) => { ready = undefined; throw e; }); },

  /** The face in this video frame, or null. */
  look(landmarker, video, timeMs) {
    const r = landmarker.detectForVideo(video, timeMs);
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
