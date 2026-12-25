// The 3D guide head. A small WebGL renderer for one mesh, drawn as a glowing hologram.

import head from "./guide-head.js";

const VERTEX = `
attribute vec3 position, normal, offset, offsetNormal; attribute float eye;
uniform mat3 turn; uniform float face, aspect;
varying vec3 n; varying float e, h;
void main() {
  vec3 p = turn * (position + offset * face);
  n = turn * normalize(normal + offsetNormal * face);
  e = eye; h = p.y;
  float w = 5.2 - p.z;
  gl_Position = vec4(p.x * 6.2 / aspect, p.y * 6.2 - 0.12, (6.8 - w) * -0.5 * w, w);
}`;
const FRAGMENT = `
precision mediump float;
uniform vec3 color; uniform float time;
varying vec3 n; varying float e, h;
void main() {
  vec3 m = normalize(n);
  float rim = pow(1.0 - abs(m.z), 1.6), light = max(dot(m, normalize(vec3(-0.35, 0.55, 0.75))), 0.0);
  float line = 0.86 + 0.14 * sin(h * 130.0 - time * 3.0);
  vec3 c = color * (0.10 + 0.62 * light * light + 0.95 * rim) * line + vec3(e * 0.55);
  gl_FragColor = vec4(c, 1.0);
}`;

function unpack() {
  const bytes = Uint8Array.from(atob(head.data), (c) => c.charCodeAt(0)).buffer, n = head.count;
  let at = 0;
  const take = (Type, count) => { const part = new Type(bytes.slice(at, at + count * Type.BYTES_PER_ELEMENT)); at += part.byteLength; return part; };
  const position = Float32Array.from(take(Int16Array, n * 3), (v) => v / 32767), eye = Float32Array.from(take(Uint8Array, n), (v) => v / 255);
  const faces = {};
  for (const [name, size] of Object.entries(head.faces)) faces[name] = Float32Array.from(take(Int8Array, n * 3), (v) => v / 127 * size);
  return { position, eye, faces, triangles: take(Uint16Array, head.triangles * 3) };
}

function normals(position, triangles) {
  const out = new Float32Array(position.length);
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = [triangles[i] * 3, triangles[i + 1] * 3, triangles[i + 2] * 3];
    const u = [0, 1, 2].map((k) => position[b + k] - position[a + k]), v = [0, 1, 2].map((k) => position[c + k] - position[a + k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const p of [a, b, c]) for (let k = 0; k < 3; k += 1) out[p + k] += n[k];
  }
  for (let i = 0; i < out.length; i += 3) {
    const l = Math.hypot(out[i], out[i + 1], out[i + 2]) || 1;
    for (let k = 0; k < 3; k += 1) out[i + k] /= l;
  }
  return out;
}

let mesh;

/** Draws on the canvas. Angles are the person's own: yaw is toward their left, pitch is chin up. It moves like a mirror. */
export function guideHead(canvas) {
  const gl = canvas.getContext("webgl", { alpha: true, antialias: true, premultipliedAlpha: true });
  if (!gl) return { draw() {}, close() {} };
  mesh ??= unpack();
  const program = gl.createProgram();
  for (const [kind, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const s = gl.createShader(kind);
    gl.shaderSource(s, text);
    gl.compileShader(s);
    gl.attachShader(program, s);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return { draw() {}, close() {} };
  gl.useProgram(program);
  const buffer = (name, size, data) => {
    const b = gl.createBuffer(), where = gl.getAttribLocation(program, name);
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(where);
    gl.vertexAttribPointer(where, size, gl.FLOAT, false, 0, 0);
    return (next) => { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, next, gl.STATIC_DRAW); };
  };
  const base = normals(mesh.position, mesh.triangles), none = new Float32Array(mesh.position.length);
  buffer("position", 3, mesh.position);
  buffer("normal", 3, base);
  buffer("eye", 1, mesh.eye);
  const setOffset = buffer("offset", 3, none), setNormal = buffer("offsetNormal", 3, none);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.triangles, gl.STATIC_DRAW);
  gl.enable(gl.DEPTH_TEST);
  const at = (name) => gl.getUniformLocation(program, name);
  const [turn, face, aspect, color, time] = ["turn", "face", "aspect", "color", "time"].map(at);
  let shown = null;

  return {
    draw({ yaw = 0, pitch = 0, expression = null, amount = 0, done = false }) {
      const ratio = Math.min(2, devicePixelRatio || 1), w = Math.round(canvas.clientWidth * ratio), hgt = Math.round(canvas.clientHeight * ratio);
      if (!w || !hgt) return;
      if (canvas.width !== w || canvas.height !== hgt) { canvas.width = w; canvas.height = hgt; }
      if (expression !== shown) {
        const offset = mesh.faces[expression];
        setOffset(offset ?? none);
        setNormal(offset ? normals(mesh.position.map((v, i) => v + offset[i]), mesh.triangles).map((v, i) => v - base[i]) : none);
        shown = expression;
      }
      // Like a mirror: the person's left is on the left of the screen.
      const y = -yaw * Math.PI / 180, x = -pitch * Math.PI / 180, [cy, sy, cx, sx] = [Math.cos(y), Math.sin(y), Math.cos(x), Math.sin(x)];
      gl.viewport(0, 0, w, hgt);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix3fv(turn, false, [cy, 0, -sy, sy * sx, cx, cy * sx, sy * cx, -sx, cy * cx]);
      gl.uniform1f(face, mesh.faces[expression] ? amount : 0);
      gl.uniform1f(aspect, w / hgt);
      gl.uniform3fv(color, done ? [0.24, 0.94, 0.63] : [0.25, 0.72, 1.0]);
      gl.uniform1f(time, performance.now() / 1000 % 1000);
      gl.drawElements(gl.TRIANGLES, mesh.triangles.length, gl.UNSIGNED_SHORT, 0);
    },
    close() { gl.getExtension("WEBGL_lose_context")?.loseContext(); },
  };
}
