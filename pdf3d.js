/* pdf3d.js — 3D PDF → GLB converter for Toolbox ni Irish.
 * Finds U3D / PRC models inside a PDF, decodes U3D (ECMA-363) and writes glTF 2.0 binary (GLB).
 * The U3D decoding logic is a JavaScript port of the reference U3D library
 * (Intel / github.com/ningfei/u3d, Apache License 2.0). Runs fully in the browser; nothing is uploaded.
 */
(function (G) {
'use strict';

/* ------------------------------------------------------------------ errors */
class P3Error extends Error { constructor(msg, code) { super(msg); this.code = code || 'error'; } }
const fail = (m, c) => { throw new P3Error(m, c); };

/* ------------------------------------------------------- arithmetic coding */
const SF = 0x400, MAXR = 0x43FF, ELEPHANT = 0x1FFF;
const REV8 = new Uint8Array(256);
for (let i = 0; i < 256; i++) { let r = 0; for (let b = 0; b < 8; b++) if (i & (1 << b)) r |= 1 << (7 - b); REV8[i] = r; }

/* Adaptive histogram (Fenwick tree) matching IFXHistogramDynamic */
function Hist() { this.n = 128; this.c = new Uint32Array(128); this.f = new Uint32Array(129); this.t = 0; this.inc(0, 1); }
Hist.prototype.inc = function (s, d) { this.c[s] += d; this.t += d; const f = this.f, n = this.n; for (let i = s + 1; i <= n; i += i & -i) f[i] += d; };
Hist.prototype.build = function () { const n = this.n, c = this.c, f = new Uint32Array(n + 1); let t = 0; for (let i = 1; i <= n; i++) { f[i] += c[i - 1]; t += c[i - 1]; const j = i + (i & -i); if (j <= n) f[j] += f[i]; } this.f = f; this.t = t; };
Hist.prototype.cum = function (s) { let r = 0; const f = this.f; for (let i = Math.min(s, this.n); i > 0; i -= i & -i) r += f[i]; return r; };
Hist.prototype.find = function (q) { let p = 0; const f = this.f, n = this.n; for (let st = n; st; st >>= 1) { const k = p + st; if (k <= n && f[k] <= q) { p = k; q -= f[k]; } } return p; };
Hist.prototype.add = function (s) {
  if (s > 0xFFFF) return;
  if (this.t >= ELEPHANT) { const c = this.c; for (let i = 0; i < this.n; i++) c[i] >>= 1; c[0] += 1; this.build(); }
  if (s >= this.n) { let n = this.n; while (n <= s) n *= 2; const c = new Uint32Array(n); c.set(this.c); this.c = c; this.n = n; this.build(); }
  this.inc(s, 1);
};

/* Bit stream reader matching CIFXBitStreamX (reads past the end return zeros) */
const F32V = new DataView(new ArrayBuffer(8));
function BR(u8, noComp) { this.d = u8; this.nb = u8.length * 8; this.p = 0; this.lo = 0; this.hi = 0xFFFF; this.uf = 0; this.h = new Map(); this.nc = !!noComp; }
const BP = BR.prototype;
BP.bit = function () { const p = this.p++; return p < this.nb ? (this.d[p >> 3] >> (p & 7)) & 1 : 0; };
BP.code = function () { const s = this.p; let c = this.bit(); this.p += this.uf; for (let i = 0; i < 15; i++) c = (c << 1) | this.bit(); this.p = s; return c; };
BP.norm = function () {
  let lo = this.lo, hi = this.hi, bc = 0, g = 0;
  while ((lo & 0x8000) === (hi & 0x8000)) { lo = (lo & 0x7FFF) << 1; hi = ((hi & 0x7FFF) << 1) | 1; bc++; if (++g > 40) fail('The 3D data is damaged (coder state).', 'corrupt'); }
  if (bc > 0) { bc += this.uf; this.uf = 0; }
  while ((lo & 0x4000) && !(hi & 0x4000)) { lo = (lo & 0x3FFF) << 1; hi = ((hi & 0x3FFF) << 1) | 1; this.uf++; if (++g > 80) fail('The 3D data is damaged (coder state).', 'corrupt'); }
  this.lo = lo; this.hi = hi | 0x8000; this.p += bc;
};
BP.stat = function (N) {
  const code = this.code(), lo = this.lo, r = this.hi + 1 - lo;
  let cf = Math.floor((N * (1 + code - lo) - 1) / r); if (cf < 0) cf = 0; if (cf >= N) cf = N - 1;
  this.hi = lo - 1 + Math.floor(r * (cf + 1) / N); this.lo = lo + Math.floor(r * cf / N); this.norm(); return cf + 1;
};
BP.hist = function (ctx) { let h = this.h.get(ctx); if (!h) { h = new Hist(); this.h.set(ctx, h); } return h; };
BP.dyn = function (ctx) {
  const h = this.hist(ctx), code = this.code(), lo = this.lo, r = this.hi + 1 - lo, T = h.t;
  const cf = Math.floor((T * (1 + code - lo) - 1) / r);
  const v = cf >= 0 && cf < T ? h.find(cf) : 0;
  const vc = h.cum(v), vf = h.c[v];
  this.hi = lo - 1 + Math.floor(r * (vc + vf) / T); this.lo = lo + Math.floor(r * vc / T);
  h.add(v); this.norm(); return v;
};
BP.sym = function (ctx) { return ctx === 0 ? this.stat(256) : ctx > SF ? this.stat(ctx - SF) : this.dyn(ctx); };
BP.u8 = function () {
  if (this.lo === 0 && this.hi === 0xFFFF && this.uf === 0) { let v = 0; for (let i = 0; i < 8; i++) v |= this.bit() << i; return v; }
  return REV8[this.stat(256) - 1];
};
BP.u16 = function () { return this.u8() | (this.u8() << 8); };
BP.u32 = function () { return (this.u16() | (this.u16() << 16)) >>> 0; };
BP.i32 = function () { return this.u32() | 0; };
BP.f32 = function () { F32V.setUint32(0, this.u32(), true); return F32V.getFloat32(0, true); };
BP.f64 = function () { const a = this.u32(), b = this.u32(); F32V.setUint32(0, a, true); F32V.setUint32(4, b, true); return F32V.getFloat64(0, true); };
BP.str = function () { const n = this.u16(), b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = this.u8(); return utf8(b); };
BP.cu32 = function (ctx) {
  if (this.nc) return this.u32();
  if (ctx && ctx < MAXR) { const v = this.sym(ctx); if (v) return v - 1; const r = this.u32(); if (ctx <= SF) this.hist(ctx).add(r + 1); return r; }
  return this.u32();
};
BP.cu16 = function (ctx) {
  if (this.nc) return this.u16();
  if (ctx && ctx < MAXR) { const v = this.sym(ctx); if (v) return v - 1; const r = this.u16(); if (ctx <= SF) this.hist(ctx).add(r + 1); return r; }
  return this.u16();
};
BP.cu8 = function (ctx) {
  if (this.nc) return this.u8();
  if (ctx && ctx < MAXR) { const v = this.sym(ctx); if (v) return v - 1; const r = this.u8(); if (ctx <= SF) this.hist(ctx).add(r + 1); return r; }
  return this.u8();
};
const TD = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;
function utf8(b) { if (TD) return TD.decode(b); let s = ''; for (const x of b) s += String.fromCharCode(x); return s; }

/* context ids (IFXACContext.h) */
const C = {
  BaseShadingID: 1, NumNewFaces: 1, ShadingID: 65, OrientationType: 2, ThirdIndexType: 3, Local3rdPosition: 4, StayMove: 15,
  PosSigns: 20, PosX: 21, PosY: 22, PosZ: 23, NewDiffCount: 99, DiffSign: 100, NewSpecCount: 101, SpecSign: 102, TexSign: 103,
  DiffKeep: 104, DiffChType: 105, DiffChNew: 106, DiffChLocal: 107, DiffChGlobal: 108,
  SpecKeep: 109, SpecChType: 110, SpecChNew: 111, SpecChLocal: 112, SpecChGlobal: 113,
  TexKeep: 114, TexChType: 115, TexChNew: 116, TexChLocal: 117, TexChGlobal: 118,
  ColSplitLocal: 119, ColSplitGlobal: 120, TexSplitLocal: 121, TexSplitGlobal: 122, NewTexCount: 123,
  TexSplitType: 29, TexU: 33, TexV: 34, TexS: 35, TexT: 36, TexDupType: 39,
  NumLocalNormals: 40, NormSigns: 41, NormX: 42, NormY: 43, NormZ: 44, NormLocalIndex: 45,
  ColSplitType: 55, ColDupType: 56, ColR: 60, ColG: 61, ColB: 62, ColA: 63
};

/* Sorted (descending) integer set, matching CIFXSetX ordering */
function sAdd(a, v) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] > v) lo = m + 1; else hi = m; } if (a[lo] !== v) a.splice(lo, 0, v); }
function sDel(a, v) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] > v) lo = m + 1; else hi = m; } if (a[lo] === v) a.splice(lo, 1); }
function sHas(a, v) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] > v) lo = m + 1; else hi = m; } return a[lo] === v; }

/* ------------------------------------------------------- CLOD mesh model */
function grow(arr, need) { if (need <= arr.length) return arr; let n = Math.max(16, arr.length); while (n < need) n *= 2; const b = new arr.constructor(n); b.set(arr); return b; }

class ClodMesh {
  constructor(name) {
    this.name = name; this.declared = false; this.excludeNormals = false;
    this.max = null; this.mats = []; this.minRes = 0; this.finalMaxRes = 0; this.iq = {};
    this.pos = new Float32Array(48); this.nor = new Float32Array(48); this.dif = new Float32Array(64); this.spe = new Float32Array(64); this.tex = new Float32Array(64);
    this.fp = new Uint32Array(48); this.fn = new Uint32Array(48); this.fd = new Uint32Array(48); this.fs = new Uint32Array(48);
    this.ft = []; this.fm = new Uint32Array(16);
    this.nF = 0; this.nP = 0; this.nN = 0; this.nD = 0; this.nS = 0; this.nT = 0;
    this.adj = []; this.res = 0; this.complete = false; this.baseDone = false; this.progressBlocks = 0;
  }
  ensure(f, p, n, d, s, t) {
    if (f) { this.fp = grow(this.fp, f * 3); this.fn = grow(this.fn, f * 3); this.fd = grow(this.fd, f * 3); this.fs = grow(this.fs, f * 3); this.fm = grow(this.fm, f); for (let l = 0; l < this.ft.length; l++) this.ft[l] = grow(this.ft[l], f * 3); }
    if (p) this.pos = grow(this.pos, p * 3);
    if (n) this.nor = grow(this.nor, n * 3);
    if (d) this.dif = grow(this.dif, d * 4);
    if (s) this.spe = grow(this.spe, s * 4);
    if (t) this.tex = grow(this.tex, t * 4);
  }
  faceSet(p) { let s = this.adj[p]; if (!s) { s = []; this.adj[p] = s; } return s; }
  posSetOfFaces(faces) { const out = [], fp = this.fp; for (const f of faces) { sAdd(out, fp[f * 3]); sAdd(out, fp[f * 3 + 1]); sAdd(out, fp[f * 3 + 2]); } return out; }
  attrSet(kind, layer, p) { // diffuse 'd', specular 's', texcoord 't'
    const out = [], fp = this.fp, faces = this.faceSet(p);
    for (const f of faces) {
      const m = this.mats[this.fm[f]]; if (!m) continue;
      let arr;
      if (kind === 'd') { if (!m.diffuse) continue; arr = this.fd; }
      else if (kind === 's') { if (!m.specular) continue; arr = this.fs; }
      else { if (m.layers <= layer) continue; arr = this.ft[layer]; }
      const b = f * 3;
      if (fp[b] === p) sAdd(out, arr[b]); else if (fp[b + 1] === p) sAdd(out, arr[b + 1]); else if (fp[b + 2] === p) sAdd(out, arr[b + 2]);
    }
    return out;
  }
}

function readClodDecl(br, mesh, blockType, units) {
  mesh.declared = true;
  if (blockType === 0xFFFFFF31) { br.u32(); const attr = br.u32(); mesh.excludeNormals = !!(attr & 1); }
  const m = { F: br.u32(), P: br.u32(), N: br.u32(), D: br.u32(), S: br.u32(), T: br.u32(), M: br.u32() };
  if (m.M > 65536 || m.F > 50e6 || m.P > 50e6) fail('The 3D model header is not valid.', 'corrupt');
  mesh.max = m;
  for (let i = 0; i < m.M; i++) {
    const a = br.u32(), layers = br.u32(), dims = [];
    if (layers > 64) fail('The 3D model header is not valid.', 'corrupt');
    for (let j = 0; j < layers; j++) dims.push(br.u32());
    const orig = br.u32();
    mesh.mats.push({ diffuse: !!(a & 1), specular: !!(a & 2), layers, dims, orig });
  }
  let maxLayers = 0; for (const x of mesh.mats) maxLayers = Math.max(maxLayers, x.layers);
  for (let l = 0; l < maxLayers; l++) mesh.ft.push(new Uint32Array(48));
  mesh.minRes = br.u32(); mesh.finalMaxRes = br.u32();
  br.u32(); br.u32(); br.u32();
  mesh.iq = { pos: br.f32(), nor: br.f32(), tex: br.f32(), dif: br.f32(), spe: br.f32() };
  mesh.normalParams = [br.f32(), br.f32(), br.f32()];
  mesh.ensure(m.F, m.P, m.N, m.D, m.S, m.T);
  mesh.units = units;
}

function readClodBase(br, mesh) {
  br.u32(); // chain index
  const n = { F: br.u32(), P: br.u32(), N: br.u32(), D: br.u32(), S: br.u32(), T: br.u32() };
  mesh.ensure(n.F, n.P, n.N, n.D, n.S, n.T);
  const exN = mesh.excludeNormals;
  for (let i = 0; i < n.P * 3; i++) mesh.pos[i] = br.f32();
  for (let i = 0; i < n.N * 3; i++) mesh.nor[i] = br.f32();
  for (let i = 0; i < n.D; i++) { const R = br.f32(), Gc = br.f32(), B = br.f32(), A = br.f32(); mesh.dif.set([B, Gc, R, A], i * 4); }
  for (let i = 0; i < n.S; i++) { const R = br.f32(), Gc = br.f32(), B = br.f32(), A = br.f32(); mesh.spe.set([B, Gc, R, A], i * 4); }
  for (let i = 0; i < n.T * 4; i++) mesh.tex[i] = br.f32();
  for (let i = 0; i < n.F; i++) {
    const mi = br.cu32(C.BaseShadingID); const mat = mesh.mats[mi];
    if (!mat) fail('The 3D model refers to a material that does not exist.', 'corrupt');
    mesh.fm[i] = mi;
    for (let c = 0; c < 3; c++) {
      const b = i * 3 + c;
      mesh.fp[b] = br.cu32(SF + n.P);
      if (!exN) mesh.fn[b] = br.cu32(SF + n.N);
      if (mat.diffuse) mesh.fd[b] = br.cu32(SF + n.D);
      if (mat.specular) mesh.fs[b] = br.cu32(SF + n.S);
      for (let l = 0; l < mat.layers; l++) mesh.ft[l][b] = br.cu32(SF + n.T);
    }
  }
  mesh.nF = n.F; mesh.nP = n.P; mesh.nN = n.N; mesh.nD = n.D; mesh.nS = n.S; mesh.nT = n.T; mesh.res = n.P;
  for (let i = 0; i < n.F; i++) for (let c = 0; c < 3; c++) { const p = mesh.fp[i * 3 + c]; if (p >= n.P) fail('The 3D model has a face that points outside its vertex list.', 'corrupt'); sAdd(mesh.faceSet(p), i); }
  mesh.baseDone = true;
}

/* quaternion helpers for normal prediction */
function slerpPure(t, a, b) { // a,b: [x,y,z] as pure quaternions; matches IFXQuaternion::Interpolate
  let cos = a[0] * b[0] + a[1] * b[1] + a[2] * b[2], bx = b[0], by = b[1], bz = b[2];
  if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; }
  let s0, s1;
  if (1 - cos > 1e-6) { const om = Math.acos(Math.min(1, cos)), si = Math.sin(om); s0 = Math.sin((1 - t) * om) / si; s1 = Math.sin(t * om) / si; }
  else { s0 = 1 - t; s1 = t; }
  return [s0 * a[0] + s1 * bx, s0 * a[1] + s1 * by, s0 * a[2] + s1 * bz];
}
const fr = Math.fround;

function faceNormal(mesh, f) {
  const fp = mesh.fp, P = mesh.pos, a = fp[f * 3] * 3, b = fp[f * 3 + 1] * 3, c = fp[f * 3 + 2] * 3;
  let d1x = P[b] - P[a], d1y = P[b + 1] - P[a + 1], d1z = P[b + 2] - P[a + 2];
  let d2x = P[c] - P[a], d2y = P[c + 1] - P[a + 1], d2z = P[c + 2] - P[a + 2];
  const E = 1e-7, z = (x, y, w) => Math.abs(x) < E && Math.abs(y) < E && Math.abs(w) < E;
  if (z(d1x, d1y, d1z) || z(d2x, d2y, d2z)) return null;
  let l = Math.hypot(d1x, d1y, d1z); d1x /= l; d1y /= l; d1z /= l;
  l = Math.hypot(d2x, d2y, d2z); d2x /= l; d2y /= l; d2z /= l;
  let nx = d1y * d2z - d1z * d2y, ny = d1z * d2x - d1x * d2z, nz = d1x * d2y - d1y * d2x;
  if (z(nx, ny, nz)) return null;
  l = Math.hypot(nx, ny, nz); return [nx / l, ny / l, nz / l];
}

function readClodProgressive(br, mesh, onProgress) {
  if (!mesh.declared) fail('The 3D file is missing a model header.', 'corrupt');
  br.u32(); // chain index
  const start = br.u32(), end = br.u32();
  if (start !== mesh.res) fail('The 3D model data arrived out of order (resolution ' + start + ' vs ' + mesh.res + ').', 'corrupt');
  if (end > mesh.max.P || end < start) fail('The 3D model data is not valid (resolution range).', 'corrupt');
  const iq = mesh.iq, exN = mesh.excludeNormals;
  let pSD = 0, pUD = 0, pTD = 0, pSS = 0, pUS = 0, pTS = 0, pST = 0, pUT = 0, pTT = 0;
  const total = end - start;
  for (let r = start; r < end; r++) {
    if (onProgress && ((r - start) & 1023) === 0) onProgress((r - start) / Math.max(1, total));
    const split = br.cu32(SF + r);
    if (split >= Math.max(1, r)) { if (r > 0) fail('The 3D model data is not valid (split index).', 'corrupt'); }
    const B = mesh.faceSet(split);
    const Cset = mesh.posSetOfFaces(B); sDel(Cset, split);
    const nF0 = mesh.nF, nD0 = mesh.nD, nS0 = mesh.nS, nT0 = mesh.nT;
    // new diffuse colours
    const nd = br.cu16(C.NewDiffCount);
    if (nd) {
      const set = mesh.attrSet('d', 0, split), pr = [0, 0, 0, 0];
      for (const ci of set) for (let k = 0; k < 4; k++) pr[k] += mesh.dif[ci * 4 + k];
      if (set.length) for (let k = 0; k < 4; k++) pr[k] = fr(pr[k] / set.length);
      mesh.ensure(0, 0, 0, nD0 + nd, 0, 0);
      for (let j = 0; j < nd; j++) {
        const s = br.cu8(C.DiffSign), v = [br.cu32(C.ColR), br.cu32(C.ColG), br.cu32(C.ColB), br.cu32(C.ColA)];
        for (let k = 0; k < 4; k++) mesh.dif[(nD0 + j) * 4 + k] = fr(fr((s & (1 << k)) ? -iq.dif * v[k] : iq.dif * v[k]) + pr[k]);
      }
    }
    const ns = br.cu16(C.NewSpecCount);
    if (ns) {
      const set = mesh.attrSet('s', 0, split), pr = [0, 0, 0, 0];
      for (const ci of set) for (let k = 0; k < 4; k++) pr[k] += mesh.spe[ci * 4 + k];
      if (set.length) for (let k = 0; k < 4; k++) pr[k] = fr(pr[k] / set.length);
      mesh.ensure(0, 0, 0, 0, nS0 + ns, 0);
      for (let j = 0; j < ns; j++) {
        const s = br.cu8(C.SpecSign), v = [br.cu32(C.ColR), br.cu32(C.ColG), br.cu32(C.ColB), br.cu32(C.ColA)];
        for (let k = 0; k < 4; k++) mesh.spe[(nS0 + j) * 4 + k] = fr(fr((s & (1 << k)) ? -iq.spe * v[k] : iq.spe * v[k]) + pr[k]);
      }
    }
    const nt = br.cu16(C.NewTexCount);
    if (nt) {
      const set = mesh.ft.length ? mesh.attrSet('t', 0, split) : [], pr = [0, 0, 0, 0];
      for (const ci of set) for (let k = 0; k < 4; k++) pr[k] += mesh.tex[ci * 4 + k];
      if (set.length) for (let k = 0; k < 4; k++) pr[k] = fr(pr[k] / set.length);
      mesh.ensure(0, 0, 0, 0, 0, nT0 + nt);
      for (let j = 0; j < nt; j++) {
        const s = br.cu8(C.TexSign), v = [br.cu32(C.TexU), br.cu32(C.TexV), br.cu32(C.TexS), br.cu32(C.TexT)];
        for (let k = 0; k < 4; k++) mesh.tex[(nT0 + j) * 4 + k] = fr(fr((s & (1 << k)) ? -iq.tex * v[k] : iq.tex * v[k]) + pr[k]);
      }
    }
    // new faces
    const nf = br.cu32(C.NumNewFaces);
    if (nf > 1e6) fail('The 3D model data is not valid (face count).', 'corrupt');
    mesh.ensure(nF0 + nf, r + 1, 0, 0, 0, 0);
    const left = [], right = [];
    for (let j = 0; j < nf; j++) {
      const sid = br.cu32(C.ShadingID); if (!mesh.mats[sid]) fail('The 3D model refers to a material that does not exist.', 'corrupt');
      mesh.fm[nF0 + j] = sid;
      const ori = br.cu8(C.OrientationType), tt = br.cu8(C.ThirdIndexType);
      let third;
      if (tt === 1) { const li = br.cu32(C.Local3rdPosition); third = Cset[li]; if (third === undefined) fail('The 3D model data is not valid (local index).', 'corrupt'); }
      else { third = br.cu32(SF + r); sAdd(Cset, third); }
      const b = (nF0 + j) * 3;
      if (ori === 1) { sAdd(left, third); mesh.fp[b] = split; mesh.fp[b + 1] = r; mesh.fp[b + 2] = third; }
      else if (ori === 2) { sAdd(right, third); mesh.fp[b] = r; mesh.fp[b + 1] = split; mesh.fp[b + 2] = third; }
      else fail('The 3D model data is not valid (orientation).', 'corrupt');
    }
    // stay / move
    const moveFaces = [], movePos = [], stayPos = [], fp = mesh.fp;
    for (let j = 0; j < B.length; j++) {
      const f = B[j], A = fp[f * 3], Bv = fp[f * 3 + 1], Cv = fp[f * 3 + 2];
      let nx, pv; if (split === A) { nx = Bv; pv = Cv; } else if (split === Bv) { nx = Cv; pv = A; } else if (split === Cv) { nx = A; pv = Bv; }
      let pred = 0;
      if (nx !== undefined) {
        if (sHas(right, nx)) pred = 1; else if (sHas(right, pv)) pred = 2; else if (sHas(left, nx)) pred = 2; else if (sHas(left, pv)) pred = 1;
      }
      if (!pred) { if (sHas(movePos, A) || sHas(movePos, Bv) || sHas(movePos, Cv)) pred = 3; else if (sHas(stayPos, A) || sHas(stayPos, Bv) || sHas(stayPos, Cv)) pred = 4; }
      const sm = br.cu8(C.StayMove + pred);
      if (sm === 1) { sAdd(moveFaces, f); sAdd(movePos, A); sAdd(movePos, Bv); sAdd(movePos, Cv); sDel(movePos, split); }
      else { sAdd(stayPos, A); sAdd(stayPos, Bv); sAdd(stayPos, Cv); sDel(stayPos, split); }
    }
    // move-face attribute updates (applied when the resolution increases)
    const pend = []; // [arrayName, layer, index, value]
    for (const f of moveFaces) {
      const b = f * 3; let corner = fp[b] === split ? 0 : fp[b + 1] === split ? 1 : fp[b + 2] === split ? 2 : 3;
      if (corner === 3) fail('The 3D model data is not valid (move face).', 'corrupt');
      pend.push(['fp', 0, b + corner, r]);
      const mat = mesh.mats[mesh.fm[f]];
      const rd = (kind, keepC, typeC, newC, locC, gloC, layer, base) => {
        const keep = br.cu8(keepC); if (keep !== 1) return;
        const ty = br.cu8(typeC); let idx;
        if (ty === 1) idx = br.cu32(newC) + base;
        else if (ty === 2) { const li = br.cu32(locC); idx = mesh.attrSet(kind, layer, split)[li]; if (idx === undefined) idx = 0; }
        else idx = br.cu32(gloC);
        pend.push([kind === 'd' ? 'fd' : kind === 's' ? 'fs' : 'ft', layer, b + corner, idx]);
      };
      if (mat.diffuse) rd('d', C.DiffKeep, C.DiffChType, C.DiffChNew, C.DiffChLocal, C.DiffChGlobal, 0, nD0);
      if (mat.specular) rd('s', C.SpecKeep, C.SpecChType, C.SpecChNew, C.SpecChLocal, C.SpecChGlobal, 0, nS0);
      for (let l = 0; l < mat.layers; l++) rd('t', C.TexKeep, C.TexChType, C.TexChNew, C.TexChLocal, C.TexChGlobal, l, nT0);
    }
    // new-face attribute indices
    for (let j = 0; j < nf; j++) {
      const f = nF0 + j, b = f * 3;
      let nc, sc, tc;
      if (fp[b] === r) { nc = 0; if (fp[b + 1] === split) { sc = 1; tc = 2; } else { sc = 2; tc = 1; } }
      else if (fp[b + 1] === r) { nc = 1; if (fp[b] === split) { sc = 0; tc = 2; } else { sc = 2; tc = 0; } }
      else { nc = 2; if (fp[b + 1] === split) { sc = 1; tc = 0; } else { sc = 0; tc = 1; } }
      const third = fp[b + tc], mat = mesh.mats[mesh.fm[f]];
      const triple = (kind, layer, dupC, typeC, locC, gloC, prev) => {
        const dup = br.cu8(dupC), sSet = mesh.attrSet(kind, layer, split);
        const one = (flag, set, prv) => {
          if (dup & flag) return prv;
          const ty = br.cu8(typeC);
          // reference quirk: the specular "update" corner takes member 0 of the set, then reads the index
          if (ty === 2) { if (kind === 's' && flag === 2) { const v = set[0]; br.cu32(locC); return v === undefined ? 0 : v; } const li = br.cu32(locC), v = set[li]; return v === undefined ? 0 : v; }
          return br.cu32(gloC);
        };
        const s = one(1, sSet, prev[0]), u = one(2, sSet, prev[1]);
        const tSet = mesh.attrSet(kind, layer, third), t = one(4, tSet, prev[2]);
        return [s, u, t];
      };
      if (mat.diffuse) { const v = triple('d', 0, C.ColDupType, C.ColSplitType, C.ColSplitLocal, C.ColSplitGlobal, [pSD, pUD, pTD]); mesh.fd[b + sc] = v[0]; mesh.fd[b + nc] = v[1]; mesh.fd[b + tc] = v[2]; pSD = v[0]; pUD = v[1]; pTD = v[2]; }
      if (mat.specular) { const v = triple('s', 0, C.ColDupType, C.ColSplitType, C.ColSplitLocal, C.ColSplitGlobal, [pSS, pUS, pTS]); mesh.fs[b + sc] = v[0]; mesh.fs[b + nc] = v[1]; mesh.fs[b + tc] = v[2]; pSS = v[0]; pUS = v[1]; pTS = v[2]; }
      for (let l = 0; l < mat.layers; l++) { const v = triple('t', l, C.TexDupType, C.TexSplitType, C.TexSplitLocal, C.TexSplitGlobal, [pST, pUT, pTT]); const T = mesh.ft[l]; T[b + sc] = v[0]; T[b + nc] = v[1]; T[b + tc] = v[2]; pST = v[0]; pUT = v[1]; pTT = v[2]; }
    }
    // adjacency
    for (const f of moveFaces) { sDel(mesh.faceSet(split), f); sAdd(mesh.faceSet(r), f); }
    for (let j = 0; j < nf; j++) { const b = (nF0 + j) * 3; sAdd(mesh.faceSet(fp[b]), nF0 + j); sAdd(mesh.faceSet(fp[b + 1]), nF0 + j); sAdd(mesh.faceSet(fp[b + 2]), nF0 + j); }
    const newFaceSet = mesh.faceSet(r);
    const J = mesh.posSetOfFaces(newFaceSet);
    // position
    const pp = r > 0 ? [mesh.pos[split * 3], mesh.pos[split * 3 + 1], mesh.pos[split * 3 + 2]] : [0, 0, 0];
    { const s = br.cu8(C.PosSigns), v = [br.cu32(C.PosX), br.cu32(C.PosY), br.cu32(C.PosZ)];
      for (let k = 0; k < 3; k++) mesh.pos[r * 3 + k] = fr(fr((s & (1 << k)) ? -iq.pos * v[k] : iq.pos * v[k]) + pp[k]); }
    // apply this vertex update (resolution r -> r+1)
    for (const u of pend) { if (u[0] === 'ft') mesh.ft[u[1]][u[2]] = u[3]; else mesh[u[0]][u[2]] = u[3]; }
    mesh.nF = nF0 + nf; mesh.nP = r + 1; mesh.nD = nD0 + nd; mesh.nS = nS0 + ns; mesh.nT = nT0 + nt; mesh.res = r + 1;
    // normals
    if (!exN) {
      const nN0 = mesh.nN; let nNew = 0; const newNorms = [];
      for (let j = 0; j < J.length; j++) {
        const p = J[j], faces = mesh.faceSet(p);
        const nl = br.cu32(C.NumLocalNormals);
        if (nl > 100000) fail('The 3D model data is not valid (normals).', 'corrupt');
        const fn = []; for (const f of faces) { const n = faceNormal(mesh, f); if (n) fn.push(n); }
        const pred = [];
        if (fn.length) {
          pred.push(fn[0]);
          while (pred.length < nl) {
            let far = 1, fi = 0;
            for (let k = 0; k < fn.length; k++) { let mn = -2; for (const q of pred) { const d = fn[k][0] * q[0] + fn[k][1] * q[1] + fn[k][2] * q[2]; if (d > mn) mn = d; } if (mn < far) { far = mn; fi = k; } }
            pred.push(fn[fi]);
          }
          const cnt = new Array(pred.length).fill(0);
          for (const n of fn) {
            let mn = -2, ci = 0; for (let l = 0; l < pred.length; l++) { const d = n[0] * pred[l][0] + n[1] * pred[l][1] + n[2] * pred[l][2]; if (d > mn) { mn = d; ci = l; } }
            pred[ci] = slerpPure(1 / (cnt[ci] + 1), pred[ci], n); cnt[ci]++;
          }
        }
        while (pred.length < nl) pred.push([0, 0, 0]);
        const local = [];
        for (let k = 0; k < nl; k++) {
          const s = br.cu8(C.NormSigns), ux = br.cu32(C.NormX), uy = br.cu32(C.NormY), uz = br.cu32(C.NormZ);
          const dx = (s & 2) ? -iq.nor * ux : iq.nor * ux, dy = (s & 4) ? -iq.nor * uy : iq.nor * uy, dz = (s & 8) ? -iq.nor * uz : iq.nor * uz;
          let t = dx * dx + dy * dy + dz * dz; if (t > 1) t = 1;
          const dw = (s & 1) ? -Math.sqrt(1 - t) : Math.sqrt(1 - t);
          const q = pred[k]; // predicted (0,qx,qy,qz) * (dw,dx,dy,dz)
          local.push([q[0] * dw + q[1] * dz - q[2] * dy, -q[0] * dz + q[1] * dw + q[2] * dx, q[0] * dy - q[1] * dx + q[2] * dw]);
        }
        for (let k = 0; k < faces.length; k++) {
          const f = faces[k], best = br.cu32(C.NormLocalIndex), idx = nN0 + nNew + best, b = f * 3;
          if (fp[b] === p) mesh.fn[b] = idx; else if (fp[b + 1] === p) mesh.fn[b + 1] = idx; else if (fp[b + 2] === p) mesh.fn[b + 2] = idx;
        }
        for (const n of local) newNorms.push(n);
        nNew += nl;
      }
      mesh.ensure(0, 0, nN0 + nNew, 0, 0, 0);
      for (let k = 0; k < nNew; k++) { mesh.nor[(nN0 + k) * 3] = newNorms[k][0]; mesh.nor[(nN0 + k) * 3 + 1] = newNorms[k][1]; mesh.nor[(nN0 + k) * 3 + 2] = newNorms[k][2]; }
      mesh.nN = nN0 + nNew;
    }
  }
  mesh.progressBlocks++;
  if (mesh.res >= mesh.finalMaxRes || mesh.res >= mesh.max.P) mesh.complete = true;
}

/* -------------------------------------------------------------- U3D file */
const BT = {
  HEADER: 0x00443355, FILEREF: 0xFFFFFF12, MODCHAIN: 0xFFFFFF14, PRIORITY: 0xFFFFFF15, NEWOBJ: 0xFFFFFF16,
  GROUP: 0xFFFFFF21, MODEL: 0xFFFFFF22, LIGHT: 0xFFFFFF23, VIEW: 0xFFFFFF24,
  CLOD: 0xFFFFFF31, POINTSET: 0xFFFFFF36, LINESET: 0xFFFFFF37, CLODBASE: 0xFFFFFF3B, CLODPROG: 0xFFFFFF3C, POINTCONT: 0xFFFFFF3E, LINECONT: 0xFFFFFF3F,
  SKELETON: 0xFFFFFF41, SHADING: 0xFFFFFF45, ANIM: 0xFFFFFF46, BONEW: 0xFFFFFF47, CLODMOD: 0xFFFFFF42, SUBDIV: 0xFFFFFF43, GLYPH: 0xFFFFFF44,
  LIGHTRES: 0xFFFFFF51, VIEWRES: 0xFFFFFF52, SHADER: 0xFFFFFF53, MATERIAL: 0xFFFFFF54, TEXTURE: 0xFFFFFF55, MOTION: 0xFFFFFF56, TEXCONT: 0xFFFFFF5C
};

function splitBlocks(u8, warnings) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), out = [];
  let p = 0;
  while (p + 12 <= u8.length) {
    const t = dv.getUint32(p, true), ds = dv.getUint32(p + 4, true), ms = dv.getUint32(p + 8, true);
    const d0 = p + 12, m0 = d0 + ((ds + 3) & ~3), next = m0 + ((ms + 3) & ~3);
    if (d0 + ds > u8.length) { warnings.push('The 3D data ends early (the file looks cut off); the last part could not be read.'); out.truncated = true; break; }
    out.push({ t, data: u8.subarray(d0, d0 + ds) });
    p = next;
  }
  return out;
}

function decodeU3D(u8, opts) {
  opts = opts || {};
  const warnings = [], prog = opts.onProgress || null;
  if (u8.length < 24 || u8[0] !== 0x55 || u8[1] !== 0x33 || u8[2] !== 0x44 || u8[3] !== 0) fail('This is not U3D data.', 'notu3d');
  const top = splitBlocks(u8, warnings);
  const S = { warnings, profile: 0, units: 1, nodes: new Map(), gens: new Map(), shaders: new Map(), materials: new Map(), textures: new Map(), chains: [], unsupported: new Map(), truncated: !!top.truncated };
  const hdr = new BR(top[0].data); S.version = hdr.u32(); S.profile = hdr.u32(); hdr.u32(); hdr.u32(); hdr.u32(); const enc = hdr.u32();
  if (S.profile & 8) S.units = hdr.f64();
  if (enc !== 106) warnings.push('Text in the 3D file uses an unusual encoding; names may look odd.');
  const noComp = !!(S.profile & 4);
  const unsup = (what) => S.unsupported.set(what, (S.unsupported.get(what) || 0) + 1);
  const gen = (name) => S.gens.get(name);
  // flatten modifier chains
  const list = [];
  for (const b of top) {
    if (b.t === BT.MODCHAIN) {
      const br = new BR(b.data), name = br.str(), nameLen = new TextEncoder().encode(name).length, type = br.u32(), attr = br.u32();
      let pos = 2 + nameLen + 8;
      if (attr & 1) { for (let i = 0; i < 4; i++) br.f32(); pos += 16; }
      if (attr & 2) { for (let i = 0; i < 6; i++) br.f32(); pos += 24; }
      const pad = (4 - ((2 + nameLen) & 3)) & 3; pos += pad; for (let i = 0; i < pad; i++) br.u8();
      const cnt = br.u32(); pos += 4;
      const chain = { name, type, mods: [] }; S.chains.push(chain);
      const sub = splitBlocks(b.data.subarray(pos), warnings);
      if (sub.length < cnt) warnings.push('A part of the 3D scene "' + name + '" is incomplete.');
      for (const s of sub) { s.chain = chain; list.push(s); chain.mods.push(s); }
    } else list.push(b);
  }
  // count progressive work for progress reporting
  let totalRes = 0, doneRes = 0;
  for (const b of list) if (b.t === BT.CLODPROG) { const br = new BR(b.data); br.str(); br.u32(); const s = br.u32(), e = br.u32(); totalRes += Math.max(0, e - s); }
  for (const b of list) {
    const br = new BR(b.data, noComp);
    try {
      switch (b.t) {
        case BT.HEADER: case BT.PRIORITY: break;
        case BT.GROUP: case BT.MODEL: case BT.LIGHT: case BT.VIEW: {
          const name = br.str(), n = br.u32(), parents = [];
          if (n > 10000) fail('The 3D scene is not valid (parents).', 'corrupt');
          for (let i = 0; i < n; i++) { const pn = br.str(), m = new Float64Array(16); for (let k = 0; k < 16; k++) m[k] = br.f32(); parents.push({ name: pn, m }); }
          const node = { name, type: b.t === BT.GROUP ? 'group' : b.t === BT.MODEL ? 'model' : b.t === BT.LIGHT ? 'light' : 'view', parents, chain: b.chain };
          if (b.t === BT.MODEL) { node.resource = br.str(); node.vis = br.u32(); }
          S.nodes.set(name, node); break;
        }
        case BT.CLOD: {
          const name = br.str(); let mesh = gen(name);
          if (!mesh || mesh.kind !== 'mesh') { mesh = new ClodMesh(name); mesh.kind = 'mesh'; mesh.chain = b.chain; S.gens.set(name, mesh); }
          readClodDecl(br, mesh, b.t, S.units); break;
        }
        case BT.CLODBASE: {
          const name = br.str(), mesh = gen(name);
          if (!mesh || mesh.kind !== 'mesh') { warnings.push('Found model data for "' + name + '" without its header; skipped.'); break; }
          readClodBase(br, mesh); break;
        }
        case BT.CLODPROG: {
          const name = br.str(), mesh = gen(name);
          if (!mesh || mesh.kind !== 'mesh') { warnings.push('Found model data for "' + name + '" without its header; skipped.'); break; }
          const before = mesh.res;
          readClodProgressive(br, mesh, prog ? (f) => prog('Rebuilding the 3D model…', (doneRes + f * (mesh.res - before + 1)) / Math.max(1, totalRes)) : null);
          doneRes += mesh.res - before; if (prog) prog('Rebuilding the 3D model…', doneRes / Math.max(1, totalRes));
          break;
        }
        case BT.POINTSET: case BT.LINESET: {
          const name = br.str(); S.gens.set(name, { kind: b.t === BT.POINTSET ? 'points' : 'lines', name }); unsup(b.t === BT.POINTSET ? 'point sets' : 'line sets'); break;
        }
        case BT.POINTCONT: case BT.LINECONT: break;
        case BT.SHADING: {
          const name = br.str(); br.u32(); const attr = br.u32(), nl = br.u32(), lists = [];
          if (nl > 65536) fail('The 3D scene is not valid (shaders).', 'corrupt');
          for (let i = 0; i < nl; i++) { const ns = br.u32(), l = []; if (ns > 1024) fail('The 3D scene is not valid (shaders).', 'corrupt'); for (let j = 0; j < ns; j++) l.push(br.str()); lists.push(l); }
          const sm = { name, attr, lists };
          if (b.chain) b.chain.shading = sm; else warnings.push('A shading setting outside any object was ignored.');
          break;
        }
        case BT.SHADER: {
          const name = br.str(), attr = br.u32(), alphaRef = br.f32(), alphaFn = br.u32(), blendFn = br.u32(), passFlags = br.u32(), channels = br.u32(), alphaCh = br.u32(), material = br.str();
          const tex = [];
          for (let i = 0; i < 8; i++) if (channels & (1 << i)) {
            const t = { name: br.str(), intensity: br.f32(), blendFn: br.u8(), blendSrc: br.u8(), blendConst: br.f32(), mode: br.u8(), tm: [], wm: [] };
            for (let k = 0; k < 16; k++) t.tm.push(br.f32());
            for (let k = 0; k < 16; k++) t.wm.push(br.f32());
            t.repeat = br.u8(); t.unit = i; tex.push(t);
          }
          S.shaders.set(name, { name, lighting: !!(attr & 1), alphaTest: !!(attr & 2), vertexColors: !!(attr & 4), alphaRef, alphaFn, blendFn, channels, alphaCh, material, tex });
          break;
        }
        case BT.MATERIAL: {
          const name = br.str(), attr = br.u32(), c3 = () => [br.f32(), br.f32(), br.f32()];
          S.materials.set(name, { name, attr, ambient: c3(), diffuse: c3(), specular: c3(), emissive: c3(), reflectivity: br.f32(), opacity: br.f32() });
          break;
        }
        case BT.TEXTURE: {
          const name = br.str(), h = br.u32(), w = br.u32(), type = br.u8(), n = br.u32(), parts = [];
          if (n > 64) fail('The 3D texture header is not valid.', 'corrupt');
          for (let i = 0; i < n; i++) {
            const pt = { comp: br.u8(), ch: br.u8(), attr: br.u16() };
            if (pt.attr & 1) { const k = br.u32(); pt.urls = []; for (let j = 0; j < k; j++) pt.urls.push(br.str()); }
            else pt.size = br.u32();
            parts.push(pt);
          }
          S.textures.set(name, { name, w, h, type, parts, data: [] }); break;
        }
        case BT.TEXCONT: {
          const name = br.str(), idx = br.u32(), t = S.textures.get(name);
          const off = 2 + new TextEncoder().encode(name).length + 4;
          if (t) t.data[idx] = b.data.subarray(off); else warnings.push('Picture data for an unknown texture "' + name + '" was ignored.');
          break;
        }
        case BT.FILEREF: warnings.push('This 3D file links to other files that are not inside the PDF; those parts are missing.'); break;
        case BT.LIGHTRES: case BT.VIEWRES: case BT.MOTION: case BT.NEWOBJ: break;
        case BT.SKELETON: case BT.ANIM: case BT.BONEW: unsup('animation'); break;
        case BT.SUBDIV: case BT.CLODMOD: case BT.GLYPH: unsup(b.t === BT.GLYPH ? '3D text (glyphs)' : 'level-of-detail settings'); break;
        default: unsup('unknown parts'); break;
      }
    } catch (e) {
      if (e instanceof P3Error) throw e;
      throw new P3Error('Could not read the 3D data (' + (e && e.message || e) + ').', 'corrupt');
    }
  }
  for (const m of S.gens.values()) if (m.kind === 'mesh') {
    if (m.declared && m.max.F && !m.complete && m.res < Math.min(m.finalMaxRes, m.max.P)) warnings.push('The model "' + (m.name || 'unnamed') + '" is stored only partly in the PDF (' + m.res + ' of ' + m.max.P + ' points).');
  }
  return S;
}

/* ===================================================================== GLB */
const IDM = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function mmul(a, b) { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; }
function isId(m) { for (let i = 0; i < 16; i++) if (Math.abs(m[i] - IDM[i]) > 1e-7) return false; return true; }
function xf(m, x, y, z) { return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]; }
const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : (v === v ? v : 0);
/* U3D colours are display (sRGB) values; glTF colour factors and vertex colours are linear */
const lin = v => { v = clamp01(v); return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };

function sniffImage(b) {
  if (!b || b.length < 8) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xFF && b[1] === 0xD8) return 'image/jpeg';
  return null;
}

/* Builder collects binary data and JSON */
class GLBBuilder {
  constructor() { this.bin = []; this.len = 0; this.j = { asset: { version: '2.0', generator: 'Toolbox ni Irish — 3D PDF to GLB' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [] }; }
  view(bytes, target) {
    const pad = (4 - (this.len % 4)) % 4; if (pad) { this.bin.push(new Uint8Array(pad)); this.len += pad; }
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const v = { buffer: 0, byteOffset: this.len, byteLength: u8.length }; if (target) v.target = target;
    this.bin.push(u8); this.len += u8.length; this.j.bufferViews.push(v); return this.j.bufferViews.length - 1;
  }
  acc(arr, type, comp, target, minmax) {
    const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type];
    const a = { bufferView: this.view(arr, target), componentType: comp, count: arr.length / n, type };
    if (minmax) { const mn = new Array(n).fill(Infinity), mx = new Array(n).fill(-Infinity); for (let i = 0; i < arr.length; i++) { const k = i % n; if (arr[i] < mn[k]) mn[k] = arr[i]; if (arr[i] > mx[k]) mx[k] = arr[i]; } a.min = mn.map(x => Math.fround(x)); a.max = mx.map(x => Math.fround(x)); }
    this.j.accessors.push(a); return this.j.accessors.length - 1;
  }
  finish() {
    const J = this.j;
    for (const k of ['meshes', 'materials', 'accessors', 'bufferViews', 'textures', 'images', 'samplers', 'extensionsUsed']) if (J[k] && !J[k].length) delete J[k];
    J.buffers = [{ byteLength: this.len }];
    if (!this.len) { delete J.buffers; }
    let js = new TextEncoder().encode(JSON.stringify(J));
    const jpad = (4 - js.length % 4) % 4, bpad = (4 - this.len % 4) % 4;
    const total = 12 + 8 + js.length + jpad + (this.len ? 8 + this.len + bpad : 0);
    const out = new Uint8Array(total), dv = new DataView(out.buffer);
    dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
    dv.setUint32(12, js.length + jpad, true); dv.setUint32(16, 0x4E4F534A, true); out.set(js, 20); out.fill(0x20, 20 + js.length, 20 + js.length + jpad);
    if (this.len) {
      let p = 20 + js.length + jpad; dv.setUint32(p, this.len + bpad, true); dv.setUint32(p + 4, 0x004E4942, true); p += 8;
      for (const b of this.bin) { out.set(b, p); p += b.length; }
    }
    return out;
  }
}

function resolveShader(S, name) {
  const sh = S.shaders.get(name);
  if (sh) return sh;
  const def = S.shaders.get('');
  if (def) return def;
  return { name: name || '', implicit: true, lighting: true, vertexColors: false, material: '', tex: [], channels: 0 };
}
function resolveMaterial(S, name) { return S.materials.get(name) || S.materials.get('') || null; }

async function buildGLB(S, opts) {
  opts = opts || {};
  const B = new GLBBuilder(), J = B.j, notes = [], stats = { triangles: 0, vertices: 0, meshes: 0, nodes: 0, materials: 0, textures: 0, skippedFaces: 0 };
  const matCache = new Map(), texCache = new Map(), meshCache = new Map();
  const vcNote = { used: false };
  // textures
  async function texIndex(name, repeat) {
    const key = name + '|' + repeat; if (texCache.has(key)) return texCache.get(key);
    let idx = -1; const t = S.textures.get(name);
    if (!t) { notes.push('Texture "' + name + '" is missing from the file, so that surface uses its plain colour.'); texCache.set(key, -1); return -1; }
    let bytes = null, mime = null;
    const parts = t.parts.map((p, i) => ({ ...p, bytes: t.data[i] }));
    if (parts.some(p => p.urls)) notes.push('Texture "' + name + '" is stored outside the PDF and could not be included.');
    else if (parts.length === 1 && parts[0].bytes && sniffImage(parts[0].bytes)) { bytes = parts[0].bytes; mime = sniffImage(bytes); }
    else if (parts.length && parts.every(p => p.bytes) && opts.composeImage) {
      try { const r = await opts.composeImage(parts, t); if (r) { bytes = r; mime = 'image/png'; } } catch (e) { /* reported below */ }
    }
    if (!bytes) {
      if (!parts.some(p => p.urls)) notes.push('Texture "' + name + '" uses a picture format that could not be converted, so that surface uses its plain colour.');
      texCache.set(key, -1); return -1;
    }
    J.images = J.images || []; J.textures = J.textures || []; J.samplers = J.samplers || [];
    J.images.push({ bufferView: B.view(bytes), mimeType: mime, name });
    const ws = (repeat & 1) ? 10497 : 33071, wt = (repeat & 2) ? 10497 : 33071;
    let si = J.samplers.findIndex(s => s.wrapS === ws && s.wrapT === wt);
    if (si < 0) { J.samplers.push({ magFilter: 9729, minFilter: 9987, wrapS: ws, wrapT: wt }); si = J.samplers.length - 1; }
    J.textures.push({ source: J.images.length - 1, sampler: si });
    idx = J.textures.length - 1; stats.textures++; texCache.set(key, idx); return idx;
  }
  async function material(shaderName, doubleSided, useVC, allowTex) {
    const key = shaderName + '|' + doubleSided + '|' + useVC + '|' + allowTex; if (matCache.has(key)) return matCache.get(key);
    const sh = resolveShader(S, shaderName), m = resolveMaterial(S, sh.material);
    const out = { name: shaderName || (m && m.name) || 'default', pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.6 }, doubleSided: !!doubleSided };
    let base = [0.8, 0.8, 0.8], alpha = 1;
    if (m) {
      base = m.diffuse.slice();
      if (base[0] + base[1] + base[2] < 1e-6 && m.ambient[0] + m.ambient[1] + m.ambient[2] > 1e-6) base = m.ambient.slice();
      alpha = clamp01(m.opacity);
      const em = m.emissive.map(lin); if (em[0] + em[1] + em[2] > 0) out.emissiveFactor = em;
      const sp = Math.max(...m.specular); if (sp > 0.05) out.pbrMetallicRoughness.roughnessFactor = Math.max(0.15, Math.min(0.9, 1 - clamp01(m.reflectivity) * 0.8));
    }
    out.pbrMetallicRoughness.baseColorFactor = [lin(base[0]), lin(base[1]), lin(base[2]), alpha];
    if (alpha < 0.999) out.alphaMode = 'BLEND';
    const t0 = sh.tex && sh.tex.find(t => t.mode === 0);
    if (sh.tex && sh.tex.length > 1 && allowTex) notes.push('The surface "' + (shaderName || 'default') + '" mixes ' + sh.tex.length + ' texture layers in the PDF; GLB keeps only the first one.');
    out._tex = null;
    if (t0 && allowTex) { const ti = await texIndex(t0.name, t0.repeat); if (ti >= 0) { out.pbrMetallicRoughness.baseColorTexture = { index: ti }; out._tex = t0; const tx = S.textures.get(t0.name); if (tx && (tx.type === 0x0F || tx.type === 0x11 || tx.type === 0x01)) out.alphaMode = out.alphaMode || 'BLEND'; } }
    if (!sh.lighting) { out.extensions = { KHR_materials_unlit: {} }; J.extensionsUsed = J.extensionsUsed || []; if (!J.extensionsUsed.includes('KHR_materials_unlit')) J.extensionsUsed.push('KHR_materials_unlit'); }
    const tex = out._tex; delete out._tex;
    J.materials.push(out); stats.materials++;
    const r = { index: J.materials.length - 1, tex, useVC: useVC };
    matCache.set(key, r); return r;
  }
  function shaderListFor(node) {
    const sm = (node && node.chain && node.chain.shading) || null;
    const g = S.gens.get(node.resource);
    const gs = g && g.chain && g.chain.shading;
    return (sm || gs || { lists: [] }).lists;
  }
  async function buildMesh(g, lists, doubleSided) {
    const key = g.name + '|' + JSON.stringify(lists) + '|' + doubleSided; if (meshCache.has(key)) return meshCache.get(key);
    const prims = [];
    const nF = g.nF, nP = g.nP, nN = g.nN, nD = g.nD, nT = g.nT, hasN = !g.excludeNormals && nN > 0;
    const byMat = new Map();
    for (let f = 0; f < nF; f++) { const m = g.fm[f]; let a = byMat.get(m); if (!a) { a = []; byMat.set(m, a); } a.push(f); }
    for (const [mi, faces] of [...byMat.entries()].sort((a, b) => a[0] - b[0])) {
      const am = g.mats[mi] || { diffuse: false, layers: 0 };
      const shName = (lists[mi] && lists[mi][0] !== undefined) ? lists[mi][0] : (lists.length ? lists[lists.length - 1][0] : '');
      const sh = resolveShader(S, shName);
      const useVC = am.diffuse && nD > 0 && (sh.vertexColors || sh.implicit);
      const canT = am.layers > 0 && nT > 0 && g.ft.length > 0;
      const mat = await material(shName, doubleSided, useVC, canT);
      const useT = !!mat.tex && canT;
      if (useVC) vcNote.used = true;
      const map = new Map(); const P = [], N = [], Cc = [], T = [], I = [];
      const tm = useT ? mat.tex.tm : null;
      for (const f of faces) {
        const b = f * 3; let ok = true;
        for (let c = 0; c < 3; c++) { if (g.fp[b + c] >= nP) ok = false; if (hasN && g.fn[b + c] >= nN) ok = false; if (useVC && g.fd[b + c] >= nD) ok = false; if (useT && g.ft[0][b + c] >= nT) ok = false; }
        if (!ok) { stats.skippedFaces++; continue; }
        if (g.fp[b] === g.fp[b + 1] || g.fp[b + 1] === g.fp[b + 2] || g.fp[b] === g.fp[b + 2]) { stats.skippedFaces++; continue; }
        for (let c = 0; c < 3; c++) {
          const p = g.fp[b + c], n = hasN ? g.fn[b + c] : -1, d = useVC ? g.fd[b + c] : -1, t = useT ? g.ft[0][b + c] : -1;
          const k = p + ',' + n + ',' + d + ',' + t;
          let vi = map.get(k);
          if (vi === undefined) {
            vi = P.length / 3; map.set(k, vi);
            P.push(g.pos[p * 3], g.pos[p * 3 + 1], g.pos[p * 3 + 2]);
            if (hasN) { let x = g.nor[n * 3], y = g.nor[n * 3 + 1], z = g.nor[n * 3 + 2], l = Math.hypot(x, y, z); if (!(l > 1e-12)) { x = 0; y = 0; z = 1; l = 1; } N.push(x / l, y / l, z / l); }
            if (useVC) { const q = d * 4; Cc.push(lin(g.dif[q + 2]), lin(g.dif[q + 1]), lin(g.dif[q]), clamp01(g.dif[q + 3])); }
            if (useT) { let u = g.tex[t * 4], v = g.tex[t * 4 + 1]; if (tm && !isId(tm)) { const u2 = tm[0] * u + tm[4] * v + tm[12], v2 = tm[1] * u + tm[5] * v + tm[13]; u = u2; v = v2; } T.push(u, 1 - v); }
          }
          I.push(vi);
        }
      }
      if (!I.length) continue;
      for (const x of P) if (!isFinite(x)) fail('The model contains invalid coordinates, so it was not converted.', 'corrupt');
      const attrs = { POSITION: B.acc(new Float32Array(P), 'VEC3', 5126, 34962, true) };
      if (hasN) attrs.NORMAL = B.acc(new Float32Array(N), 'VEC3', 5126, 34962);
      if (useVC) attrs.COLOR_0 = B.acc(new Float32Array(Cc), 'VEC4', 5126, 34962);
      if (useT) attrs.TEXCOORD_0 = B.acc(new Float32Array(T), 'VEC2', 5126, 34962);
      const nv = P.length / 3;
      const ind = nv < 65536 ? B.acc(new Uint16Array(I), 'SCALAR', 5123, 34963) : B.acc(new Uint32Array(I), 'SCALAR', 5125, 34963);
      prims.push({ attributes: attrs, indices: ind, material: mat.index, mode: 4 });
      stats.triangles += I.length / 3; stats.vertices += nv;
    }
    let idx = -1;
    if (prims.length) { J.meshes.push({ name: g.name || 'mesh', primitives: prims }); idx = J.meshes.length - 1; stats.meshes++; }
    meshCache.set(key, idx); return idx;
  }

  // scene graph
  const children = new Map(), isRoot = n => n === '' || n === '<NULL>';
  for (const n of S.nodes.values()) for (const p of n.parents) { const k = isRoot(p.name) ? '' : p.name; if (k && !S.nodes.has(k)) { notes.push('"' + n.name + '" was attached to the scene root because its parent is missing.'); } const kk = k && S.nodes.has(k) ? k : ''; if (!children.has(kk)) children.set(kk, []); children.get(kk).push({ node: n, m: p.m }); }
  // orientation
  let up = 'z', upSrc = 'default';
  if (opts.orientation === 'keep') { up = 'y'; upSrc = 'keep'; }
  else if (opts.orientation === 'zup') { up = 'z'; upSrc = 'zup'; }
  else {
    const views = [...S.nodes.values()].filter(n => n.type === 'view' && n.parents.length);
    if (views.length) {
      let m = views[0].parents[0].m.slice(), cur = views[0].parents[0].name, guard = 0;
      while (!isRoot(cur) && S.nodes.has(cur) && guard++ < 64) { const pn = S.nodes.get(cur); if (!pn.parents.length) break; m = mmul(pn.parents[0].m, m); cur = pn.parents[0].name; }
      const y = [m[4], m[5], m[6]], ax = [Math.abs(y[0]), Math.abs(y[1]), Math.abs(y[2])];
      const i = ax.indexOf(Math.max(...ax)); up = (y[i] < 0 ? '-' : '') + 'xyz'[i]; upSrc = 'view';
    }
  }
  const s2 = Math.SQRT1_2, ROT = { 'y': null, 'z': [-s2, 0, 0, s2], '-z': [s2, 0, 0, s2], '-y': [1, 0, 0, 0], 'x': [0, 0, s2, s2], '-x': [0, 0, -s2, s2] };
  const root = { name: (S.sourceFormat || 'U3D') + ' scene', children: [] };
  if (ROT[up]) root.rotation = ROT[up];
  const units = S.units && isFinite(S.units) && S.units > 0 && Math.abs(S.units - 1) > 1e-9 ? S.units : 1;
  if (units !== 1) root.scale = [units, units, units];
  J.nodes.push(root); J.scenes[0].nodes.push(0);
  let made = 0;
  async function inst(entry, parentIdx, depth, path) {
    if (depth > 64 || path.has(entry.node.name)) { notes.push('Skipped a looping part of the scene graph.'); return; }
    if (++made > 20000) fail('The 3D scene is too large to convert here.', 'toolarge');
    const n = entry.node, gn = { name: n.name || n.type };
    const m = Array.from(entry.m);
    if (Math.abs(m[3]) > 1e-6 || Math.abs(m[7]) > 1e-6 || Math.abs(m[11]) > 1e-6 || Math.abs(m[15] - 1) > 1e-6) notes.push('"' + n.name + '" has an unusual transform that was simplified.');
    m[3] = 0; m[7] = 0; m[11] = 0; m[15] = 1;
    if (!isId(m)) gn.matrix = m.map(x => Math.fround(x));
    if (n.type === 'model') {
      const g = S.gens.get(n.resource);
      if (n.vis === 0) notes.push('"' + n.name + '" is hidden in the PDF and was left out.');
      else if (!g) notes.push('"' + n.name + '" refers to model data "' + n.resource + '" that is not in the file.');
      else if (g.kind === 'mesh' && g.declared) { const mi = await buildMesh(g, shaderListFor(n), !!(n.vis & 2) || !!opts.doubleSided || g.excludeNormals); if (mi >= 0) gn.mesh = mi; }
    }
    if (n.type === 'light' || n.type === 'view') { if (!(children.get(n.name) || []).length) return; }
    J.nodes.push(gn); const idx = J.nodes.length - 1; stats.nodes++;
    const par = J.nodes[parentIdx]; (par.children = par.children || []).push(idx);
    const np = new Set(path); np.add(n.name);
    for (const c of children.get(n.name) || []) await inst(c, idx, depth + 1, np);
  }
  for (const c of children.get('') || []) await inst(c, 0, 0, new Set());
  // meshes not referenced by any model node
  if (!stats.meshes) {
    for (const g of S.gens.values()) if (g.kind === 'mesh' && g.declared && g.nF) { const mi = await buildMesh(g, (g.chain && g.chain.shading && g.chain.shading.lists) || [], true); if (mi >= 0) { J.nodes.push({ name: g.name || 'mesh', mesh: mi }); root.children.push(J.nodes.length - 1); } }
    if (stats.meshes) notes.push('The scene layout was missing, so the model parts were placed at the origin.');
  }
  if (!root.children.length) delete root.children;
  if (!stats.triangles) {
    const other = [...S.unsupported.keys()].filter(k => /point|line/.test(k));
    if (other.length) fail('This model is made only of ' + other.join(' and ') + ', which the converter cannot turn into GLB yet. No file was made.', 'unsupported');
    fail('No 3D surfaces were found in this model, so no GLB was made.', 'empty');
  }
  if (vcNote.used) notes.push('Vertex colours from the PDF were kept.');
  if (stats.skippedFaces) notes.push(stats.skippedFaces + ' damaged or zero-size triangles were skipped.');
  for (const [k, v] of S.unsupported) notes.push('This file also contains ' + k + ' (' + v + '), which GLB conversion does not include yet.');
  // bounds (in final, Y-up space)
  const world = computeBounds(J, B);
  // watermark
  if (opts.copyright) { J.asset.copyright = String(opts.copyright).slice(0, 500); }
  if (opts.label && opts.label.png) addLabel(J, B, world, opts.label);
  J.asset.extras = { source: 'Converted from a 3D PDF (' + (S.sourceFormat || 'U3D') + ') with Toolbox ni Irish', upAxis: up, upAxisSource: upSrc };
  if (opts.copyright) J.asset.extras.copyright = J.asset.copyright;
  const glb = B.finish();
  return { glb, stats, notes, up, upSrc, bounds: world };
}

function computeBounds(J, B) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  function local(n) { if (n.matrix) return n.matrix; let m = IDM.slice(); if (n.scale) m = mmul(m, [n.scale[0], 0, 0, 0, 0, n.scale[1], 0, 0, 0, 0, n.scale[2], 0, 0, 0, 0, 1]); if (n.rotation) { const [x, y, z, w] = n.rotation; const r = [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0, 2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0, 2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0, 0, 0, 0, 1]; m = mmul(r, m); } if (n.translation) { m[12] += n.translation[0]; m[13] += n.translation[1]; m[14] += n.translation[2]; } return m; }
  function walk(i, pm, d) {
    if (d > 80) return; const n = J.nodes[i], m = mmul(pm, local(n));
    if (n.mesh !== undefined) for (const p of J.meshes[n.mesh].primitives) { const a = J.accessors[p.attributes.POSITION]; if (!a || !a.min || !a.max) continue; for (let k = 0; k < 8; k++) { const q = xf(m, k & 1 ? a.max[0] : a.min[0], k & 2 ? a.max[1] : a.min[1], k & 4 ? a.max[2] : a.min[2]); for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], q[c]); mx[c] = Math.max(mx[c], q[c]); } } }
    for (const c of n.children || []) walk(c, m, d + 1);
  }
  for (const r of (J.scenes[J.scene || 0] || { nodes: [] }).nodes) walk(r, IDM, 0);
  return { min: mn, max: mx };
}

/* visible watermark: a textured label quad (front and back) */
function addLabel(J, B, bb, L) {
  const size = [bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]];
  if (!size.every(isFinite)) return;
  const big = Math.max(size[0], size[1], size[2]) || 1;
  const w = Math.max(size[0], big * 0.35) * (L.scale || 0.6), h = w * (L.h / L.w);
  const cx = (bb.min[0] + bb.max[0]) / 2, gap = big * 0.04;
  let cy; const place = L.place || 'below';
  if (place === 'above') cy = bb.max[1] + gap + h / 2; else if (place === 'center') cy = (bb.min[1] + bb.max[1]) / 2; else cy = bb.min[1] - gap - h / 2;
  const zf = bb.max[2] + gap * 0.5, zb = bb.min[2] - gap * 0.5;
  const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2;
  const P = new Float32Array([x0, y0, zf, x1, y0, zf, x1, y1, zf, x0, y1, zf, x1, y0, zb, x0, y0, zb, x0, y1, zb, x1, y1, zb]);
  const N = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1]);
  const T = new Float32Array([0, 1, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0]);
  const I = new Uint16Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  J.images = J.images || []; J.textures = J.textures || []; J.samplers = J.samplers || [];
  J.images.push({ bufferView: B.view(L.png), mimeType: 'image/png', name: 'watermark' });
  J.samplers.push({ magFilter: 9729, minFilter: 9729, wrapS: 33071, wrapT: 33071 });
  J.textures.push({ source: J.images.length - 1, sampler: J.samplers.length - 1 });
  J.materials.push({ name: 'Watermark', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, Math.max(0.05, Math.min(1, L.opacity == null ? 0.85 : L.opacity))], baseColorTexture: { index: J.textures.length - 1 }, metallicFactor: 0, roughnessFactor: 1 }, alphaMode: 'BLEND', doubleSided: false, extensions: { KHR_materials_unlit: {} } });
  J.extensionsUsed = J.extensionsUsed || []; if (!J.extensionsUsed.includes('KHR_materials_unlit')) J.extensionsUsed.push('KHR_materials_unlit');
  J.meshes.push({ name: 'Watermark', primitives: [{ attributes: { POSITION: B.acc(P, 'VEC3', 5126, 34962, true), NORMAL: B.acc(N, 'VEC3', 5126, 34962), TEXCOORD_0: B.acc(T, 'VEC2', 5126, 34962) }, indices: B.acc(I, 'SCALAR', 5123, 34963), material: J.materials.length - 1, mode: 4 }] });
  J.nodes.push({ name: 'Watermark', mesh: J.meshes.length - 1, extras: { watermark: L.text || '' } });
  J.scenes[J.scene || 0].nodes.push(J.nodes.length - 1);
}

/* ============================================================ validation */
function validateGLB(u8, only) {
  const errs = [], dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const E = m => { errs.push(m); };
  if (u8.length < 20 || dv.getUint32(0, true) !== 0x46546C67) return ['not a GLB'];
  if (dv.getUint32(4, true) !== 2) E('version'); if (dv.getUint32(8, true) !== u8.length) E('length');
  const jl = dv.getUint32(12, true); if (dv.getUint32(16, true) !== 0x4E4F534A || jl % 4) E('json chunk');
  let J; try { J = JSON.parse(new TextDecoder().decode(u8.subarray(20, 20 + jl))); } catch (e) { return ['json parse']; }
  let bin = null; const bo = 20 + jl;
  if (bo < u8.length) { const bl = dv.getUint32(bo, true); if (dv.getUint32(bo + 4, true) !== 0x004E4942 || bl % 4 || bo + 8 + bl !== u8.length) E('bin chunk'); bin = u8.subarray(bo + 8, bo + 8 + bl); }
  if (J.asset?.version !== '2.0') E('asset');
  const bvs = J.bufferViews || [], accs = J.accessors || [];
  if (J.buffers && (!bin || J.buffers[0].byteLength > bin.length)) E('buffer size');
  for (const v of bvs) if (v.buffer === 0 && (v.byteOffset || 0) + v.byteLength > (J.buffers ? J.buffers[0].byteLength : 0)) E('bufferView bounds');
  const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }, CS = { 5126: 4, 5125: 4, 5123: 2, 5121: 1 };
  const read = (ai) => { const a = accs[ai], v = bvs[a.bufferView]; const n = NC[a.type] * a.count, cs = CS[a.componentType]; if (!v || !cs || n * cs > v.byteLength) { E('accessor ' + ai + ' bounds'); return null; } const off = bin.byteOffset + v.byteOffset; if (off % cs) { E('accessor alignment'); return null; } const T = a.componentType === 5126 ? Float32Array : a.componentType === 5125 ? Uint32Array : a.componentType === 5123 ? Uint16Array : Uint8Array; return new T(bin.buffer, off, n); };
  let tris = 0;
  for (const [mi, m] of (J.meshes || []).entries()) for (const p of m.primitives) {
    if (only && !only.has(mi)) { tris++; continue; }
    const pa = accs[p.attributes.POSITION]; if (!pa || !pa.min || !pa.max) { E('POSITION min/max'); continue; }
    const pos = read(p.attributes.POSITION); if (!pos) continue;
    for (const x of pos) if (!isFinite(x)) { E('non-finite position'); break; }
    for (const k in p.attributes) { const a = accs[p.attributes[k]]; if (!a || a.count !== pa.count) E('attribute count ' + k); const d = read(p.attributes[k]); if (d && k === 'NORMAL') for (let i = 0; i < d.length; i += 3) { const l = Math.hypot(d[i], d[i + 1], d[i + 2]); if (Math.abs(l - 1) > 1e-3) { E('normal not unit'); break; } } }
    const ix = read(p.indices); if (!ix) continue; if (ix.length % 3) E('index count');
    for (const i of ix) if (i >= pa.count) { E('index out of range'); break; }
    tris += ix.length / 3;
    if (p.material !== undefined && !(J.materials || [])[p.material]) E('material ref');
  }
  for (const n of J.nodes || []) { if (n.mesh !== undefined && !(J.meshes || [])[n.mesh]) E('mesh ref'); for (const c of n.children || []) if (!J.nodes[c]) E('child ref'); if (n.matrix && (n.matrix.length !== 16 || n.matrix.some(x => !isFinite(x)))) E('matrix'); }
  for (const t of J.textures || []) if (!(J.images || [])[t.source]) E('image ref');
  for (const im of J.images || []) { if (im.uri) continue; const v = bvs[im.bufferView]; if (!v) { E('image view'); continue; } const b = bin.subarray(v.byteOffset, v.byteOffset + v.byteLength); if (sniffImage(b) !== im.mimeType) E('image type'); }
  if (!tris) E('no triangles');
  return errs;
}

/* ============================================================ PDF access */
const MD5 = (function () {
  const K = new Uint32Array(64), S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
  return function (data) {
    const n = data.length, tot = ((n + 8) >> 6) + 1, w = new Uint32Array(tot * 16), b = new Uint8Array(w.buffer);
    b.set(data); b[n] = 0x80; w[tot * 16 - 2] = (n * 8) >>> 0; w[tot * 16 - 1] = Math.floor(n / 536870912);
    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    for (let o = 0; o < w.length; o += 16) {
      let A = a0, B2 = b0, Cc = c0, D = d0;
      for (let i = 0; i < 64; i++) {
        let F, g; const r = i >> 4;
        if (r === 0) { F = (B2 & Cc) | (~B2 & D); g = i; } else if (r === 1) { F = (D & B2) | (~D & Cc); g = (5 * i + 1) & 15; } else if (r === 2) { F = B2 ^ Cc ^ D; g = (3 * i + 5) & 15; } else { F = Cc ^ (B2 | ~D); g = (7 * i) & 15; }
        F = (F + A + K[i] + w[o + g]) >>> 0; A = D; D = Cc; Cc = B2; const s = S[r * 4 + (i & 3)]; B2 = (B2 + ((F << s) | (F >>> (32 - s)))) >>> 0;
      }
      a0 = (a0 + A) >>> 0; b0 = (b0 + B2) >>> 0; c0 = (c0 + Cc) >>> 0; d0 = (d0 + D) >>> 0;
    }
    return new Uint8Array(new Uint32Array([a0, b0, c0, d0]).buffer);
  };
})();
function rc4(key, data) { const s = new Uint8Array(256); for (let i = 0; i < 256; i++) s[i] = i; for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; const t = s[i]; s[i] = s[j]; s[j] = t; } const out = new Uint8Array(data.length); for (let k = 0, i = 0, j = 0; k < data.length; k++) { i = (i + 1) & 255; j = (j + s[i]) & 255; const t = s[i]; s[i] = s[j]; s[j] = t; out[k] = data[k] ^ s[(s[i] + s[j]) & 255]; } return out; }
const PADS = new Uint8Array([0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41, 0x64, 0x00, 0x4E, 0x56, 0xFF, 0xFA, 0x01, 0x08, 0x2E, 0x2E, 0x00, 0xB6, 0xD0, 0x68, 0x3E, 0x80, 0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A]);
const cat = (...a) => { const n = a.reduce((s, x) => s + x.length, 0), o = new Uint8Array(n); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const subtle = () => (G.crypto && G.crypto.subtle) || null;
async function aesCbcDecrypt(key, data) {
  if (data.length < 32 || data.length % 16) return new Uint8Array(0);
  const k = await subtle().importKey('raw', key, 'AES-CBC', false, ['decrypt']);
  return new Uint8Array(await subtle().decrypt({ name: 'AES-CBC', iv: data.subarray(0, 16) }, k, data.subarray(16)));
}
async function aesCbcNoPad(key, iv, data, encrypt) {
  const k = await subtle().importKey('raw', key, 'AES-CBC', false, ['encrypt', 'decrypt']);
  if (encrypt) return new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv }, k, data)).subarray(0, data.length);
  // decrypt without padding: append a crafted block that decrypts to valid padding
  const pad = new Uint8Array(16).fill(16), last = data.subarray(data.length - 16);
  const extra = new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv: last }, k, pad)).subarray(0, 16);
  return new Uint8Array(await subtle().decrypt({ name: 'AES-CBC', iv }, k, cat(data, extra)));
}
async function sha(n, d) { return new Uint8Array(await subtle().digest('SHA-' + n, d)); }
async function hashR6(pw, salt, udata) {
  let K = await sha(256, cat(pw, salt, udata)), round = 0, E;
  while (true) {
    const K1 = cat(pw, K, udata); const rep = new Uint8Array(K1.length * 64); for (let i = 0; i < 64; i++) rep.set(K1, i * K1.length);
    E = await aesCbcNoPad(K.subarray(0, 16), K.subarray(16, 32), rep, true);
    let s = 0; for (let i = 0; i < 16; i++) s += E[i]; const m = s % 3;
    K = await sha(m === 0 ? 256 : m === 1 ? 384 : 512, E);
    round++; if (round >= 64 && E[E.length - 1] <= round - 32) break;
    if (round > 2000) break;
  }
  return K.subarray(0, 32);
}

function pdfBytesOfString(o, PDFLib) {
  if (!o) return new Uint8Array(0);
  if (o instanceof PDFLib.PDFHexString) { const h = o.asString ? null : null; }
  try { return o.asBytes(); } catch (e) { return new Uint8Array(0); }
}

async function makeDecryptor(doc, PDFLib) {
  const ctx = doc.context, enc = ctx.lookup(ctx.trailerInfo.Encrypt);
  if (!enc) return null;
  const N = k => enc.get(PDFLib.PDFName.of(k)), num = k => { const v = N(k); return v ? v.asNumber() : 0; };
  const filt = N('Filter'); if (!filt || filt.toString() !== '/Standard') fail('This PDF uses a special protection that cannot be opened here (' + (filt ? filt.toString() : 'unknown') + ').', 'encrypted');
  const V = num('V'), R = num('R'), P = num('P') | 0;
  const O = pdfBytesOfString(N('O'), PDFLib), U = pdfBytesOfString(N('U'), PDFLib);
  let idArr = ctx.trailerInfo.ID; idArr = idArr ? ctx.lookup(idArr) : null;
  const id0 = idArr && idArr.size && idArr.size() ? pdfBytesOfString(idArr.get(0), PDFLib) : new Uint8Array(0);
  const encMeta = N('EncryptMetadata') ? N('EncryptMetadata').toString() !== 'false' : true;
  let method = 'rc4', keyLen = V === 1 ? 5 : Math.max(5, Math.min(16, (num('Length') || 40) / 8)), key;
  if (V === 4 || V === 5) {
    const cf = N('CF') && ctx.lookup(N('CF')), stmf = N('StmF') ? N('StmF').toString().slice(1) : 'Identity';
    if (stmf === 'Identity') method = 'none';
    else { const d = cf && cf.get(PDFLib.PDFName.of(stmf)); const cfm = d && ctx.lookup(d).get(PDFLib.PDFName.of('CFM')); const m = cfm ? cfm.toString() : '/V2'; method = m === '/AESV2' ? 'aes128' : m === '/AESV3' ? 'aes256' : m === '/None' ? 'none' : 'rc4'; const ln = d && ctx.lookup(d).get(PDFLib.PDFName.of('Length')); if (ln && V === 4) { let L = ln.asNumber(); keyLen = L > 32 ? L / 8 : L; } if (V === 4 && method !== 'rc4') keyLen = 16; }
  }
  if (R >= 5) {
    if (!subtle()) fail('This browser cannot open this protected PDF.', 'encrypted');
    const UE = pdfBytesOfString(N('UE'), PDFLib), vs = U.subarray(32, 40), ks = U.subarray(40, 48), pw = new Uint8Array(0);
    const h = R === 5 ? await sha(256, cat(pw, vs)) : await hashR6(pw, vs, new Uint8Array(0));
    let ok = true; for (let i = 0; i < 32; i++) if (h[i] !== U[i]) { ok = false; break; }
    if (!ok) fail('This PDF needs a password to open, so its 3D model cannot be read. Remove the password and try again.', 'password');
    const ik = R === 5 ? await sha(256, cat(pw, ks)) : await hashR6(pw, ks, new Uint8Array(0));
    key = await aesCbcNoPad(ik, new Uint8Array(16), UE.subarray(0, 32), false);
    method = method === 'none' ? 'none' : 'aes256';
  } else {
    const p = new Uint8Array(4); new DataView(p.buffer).setInt32(0, P, true);
    let h = MD5(cat(PADS, O.subarray(0, 32), p, id0, (R >= 4 && !encMeta) ? new Uint8Array([255, 255, 255, 255]) : new Uint8Array(0)));
    if (R >= 3) for (let i = 0; i < 50; i++) h = MD5(h.subarray(0, keyLen));
    key = h.subarray(0, keyLen);
    // verify empty user password
    let ok;
    if (R === 2) { const u = rc4(key, PADS); ok = u.every((x, i) => x === U[i]); }
    else { let u = MD5(cat(PADS, id0)); u = rc4(key, u); for (let i = 1; i <= 19; i++) { const k2 = key.map(x => x ^ i); u = rc4(k2, u); } ok = u.subarray(0, 16).every((x, i) => x === U[i]); }
    if (!ok) fail('This PDF needs a password to open, so its 3D model cannot be read. Remove the password and try again.', 'password');
  }
  return async (bytes, ref) => {
    if (method === 'none') return bytes;
    if (method === 'aes256') return aesCbcDecrypt(key, bytes);
    const o = ref.objectNumber, g = ref.generationNumber;
    const ek = MD5(cat(key, new Uint8Array([o & 255, (o >> 8) & 255, (o >> 16) & 255, g & 255, (g >> 8) & 255]), method === 'aes128' ? new Uint8Array([0x73, 0x41, 0x6C, 0x54]) : new Uint8Array(0))).subarray(0, Math.min(16, key.length + 5));
    return method === 'aes128' ? aesCbcDecrypt(ek, bytes) : rc4(ek, bytes);
  };
}

async function decodeStream(PDFLib, obj, ref, decrypt) {
  let raw = obj.contents || (obj.getContents && obj.getContents());
  if (decrypt) {
    raw = await decrypt(raw, ref);
    obj = PDFLib.PDFRawStream.of(obj.dict, raw);
  }
  try { return PDFLib.decodePDFRawStream(obj).decode(); }
  catch (e) { if (!obj.dict.get(PDFLib.PDFName.of('Filter'))) return raw; throw e; }
}

function kindOf(b) {
  if (!b || b.length < 4) return null;
  if (b[0] === 0x55 && b[1] === 0x33 && b[2] === 0x44 && b[3] === 0) return 'U3D';
  if (b[0] === 0x50 && b[1] === 0x52 && b[2] === 0x43) return 'PRC';
  return null;
}

async function extractFromPDF(bytes, PDFLib, onProgress) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!(u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46)) {
    if (kindOf(u8)) return { models: [{ kind: kindOf(u8), bytes: u8, label: 'model', page: null, how: 'file' }], encrypted: false, pages: 0 };
    let i = 0; for (; i < Math.min(1024, u8.length - 4); i++) if (u8[i] === 0x25 && u8[i + 1] === 0x50 && u8[i + 2] === 0x44 && u8[i + 3] === 0x46) break;
    if (i >= Math.min(1024, u8.length - 4)) fail('This file is not a PDF.', 'notpdf');
  }
  let doc;
  // Object streams are parsed after loading, so that encrypted ones can be decrypted first.
  const stash = []; let lastRef = null;
  const PP = PDFLib.PDFParser.prototype, oHdr = PP.parseIndirectObjectHeader, OSP = PDFLib.PDFObjectStreamParser, oFor = OSP.forStream;
  PP.parseIndirectObjectHeader = function () { const r = oHdr.apply(this, arguments); lastRef = r; return r; };
  OSP.forStream = function (s) { const ref = lastRef; return { parseIntoContext: async () => { stash.push([ref, s]); } }; };
  let context = null;
  try { context = await PDFLib.PDFParser.forBytesWithOptions(u8, 500, false, false).parseDocument(); }
  catch (e) { context = null; }
  finally { PP.parseIndirectObjectHeader = oHdr; OSP.forStream = oFor; }
  if (!context) return rawScan(u8, 'This PDF is damaged, so it was searched byte by byte.');
  let decrypt = null;
  if (context.trailerInfo.Encrypt) decrypt = await makeDecryptor({ context }, PDFLib);
  for (const [ref, s] of stash) {
    try { const s2 = decrypt && ref ? PDFLib.PDFRawStream.of(s.dict, await decrypt(s.contents, ref)) : s; await oFor.call(OSP, s2).parseIntoContext(); } catch (e) { /* skip a broken object stream */ }
  }
  try { doc = new PDFLib.PDFDocument(context, true, false); } catch (e) { doc = null; }
  const ctx = context, Nm = k => PDFLib.PDFName.of(k);
  // annotations: which streams are 3D and where they are
  const info = new Map(); let pageNo = 0, n3d = 0;
  const refKey = r => r && r.objectNumber !== undefined ? r.objectNumber + ' ' + r.generationNumber : null;
  let pages = []; try { pages = doc ? doc.getPages() : []; } catch (e) { pages = []; }
  for (const page of pages) {
    pageNo++;
    let annots; try { annots = page.node.get(Nm('Annots')); annots = annots && ctx.lookup(annots); } catch (e) { annots = null; }
    if (!annots || !annots.size) continue;
    for (let i = 0; i < annots.size(); i++) try {
      const a = ctx.lookup(annots.get(i)); if (!a || !a.get) continue;
      const st = a.get(Nm('Subtype')); if (!st) continue;
      const s = st.toString(), title = (() => { for (const k of ['NM', 'T', 'Contents']) { const v = a.get(Nm(k)); if (v && v.decodeText) { try { const t = v.decodeText(); if (t && t.trim()) return t.trim().slice(0, 80); } catch (e) { } } } return ''; })();
      if (s === '/3D') {
        n3d++;
        let d = a.get(Nm('3DD')), dObj = ctx.lookup(d);
        if (dObj && dObj.dict && dObj.dict.get(Nm('Type')) && dObj.dict.get(Nm('Type')).toString() === '/3DRef') { d = dObj.dict.get(Nm('3DD')); }
        else if (dObj && dObj.get && dObj.get(Nm('Type')) && dObj.get(Nm('Type')).toString() === '/3DRef') { d = dObj.get(Nm('3DD')); }
        const k = refKey(d); if (k && !info.has(k)) info.set(k, { page: pageNo, title, how: '3D annotation' });
      } else if (s === '/RichMedia') {
        n3d++;
        const rc = ctx.lookup(a.get(Nm('RichMediaContent'))); const assets = rc && ctx.lookup(rc.get(Nm('Assets')));
        const names = assets && ctx.lookup(assets.get(Nm('Names')));
        if (names && names.size) for (let j = 1; j < names.size(); j += 2) { const fs = ctx.lookup(names.get(j)); const ef = fs && ctx.lookup(fs.get(Nm('EF'))); const f = ef && (ef.get(Nm('F')) || ef.get(Nm('UF'))); const k = refKey(f); if (k && !info.has(k)) info.set(k, { page: pageNo, title, how: 'RichMedia annotation' }); }
      }
    } catch (e) { /* skip a broken annotation */ }
  }
  // scan every stream for U3D / PRC content
  const models = [], seen = new Set(), objs = ctx.enumerateIndirectObjects();
  let idx = 0;
  for (const [ref, obj] of objs) {
    idx++; if (onProgress && idx % 200 === 0) onProgress('Looking for 3D models…', idx / objs.length);
    if (!(obj instanceof PDFLib.PDFRawStream)) continue;
    const d = obj.dict, ty = d.get(Nm('Type')), sub = d.get(Nm('Subtype')), key = refKey(ref);
    const tys = ty ? ty.toString() : '', subs = sub ? sub.toString() : '';
    if (tys === '/XRef' || tys === '/ObjStm' || subs === '/Image' || tys === '/Metadata') continue;
    const likely = info.has(key) || subs === '/U3D' || subs === '/PRC' || tys === '/3D' || tys === '/EmbeddedFile' || subs === '/model#2Fu3d' || subs === '/model#2Fprc';
    if (!likely && obj.contents.length < 64) continue;
    let data;
    try {
      if (!likely) {
        // cheap peek: only fully decode streams that are clearly not page content
        if (d.get(Nm('Length1')) || d.get(Nm('FontFile')) || subs === '/Form' || subs === '/Type1C' || subs === '/CIDFontType0C' || subs === '/OpenType') continue;
        if (d.get(Nm('Filter')) && !(d.get(Nm('Filter')).toString().includes('Flate'))) continue;
      }
      data = await decodeStream(PDFLib, obj, ref, decrypt);
    } catch (e) {
      if (likely) models.push({ kind: subs === '/PRC' ? 'PRC' : subs === '/U3D' ? 'U3D' : '?', bytes: null, error: 'Could not unpack this 3D stream (' + (e.message || e) + ').', page: info.get(key)?.page ?? null, label: info.get(key)?.title || '' });
      continue;
    }
    const k = kindOf(data);
    if (!k) { if (subs === '/U3D' || subs === '/PRC') models.push({ kind: subs.slice(1), bytes: null, error: 'The 3D stream is marked as ' + subs.slice(1) + ' but its contents are not valid.', page: info.get(key)?.page ?? null, label: info.get(key)?.title || '' }); continue; }
    if (seen.has(key)) continue; seen.add(key);
    const inf = info.get(key) || {};
    models.push({ kind: k, bytes: data, page: inf.page ?? null, label: inf.title || '', how: inf.how || (tys === '/EmbeddedFile' ? 'attached file' : 'embedded stream') });
  }
  // de-duplicate identical model data (same model reused by several annotations)
  const out = [], sigs = new Set();
  for (const m of models) { if (!m.bytes) { out.push(m); continue; } let h = m.bytes.length; for (let i = 0; i < m.bytes.length; i += Math.max(1, m.bytes.length >> 12)) h = (h * 31 + m.bytes[i]) >>> 0; const s = m.kind + h + ':' + m.bytes.length; if (sigs.has(s)) continue; sigs.add(s); out.push(m); }
  if (!out.length && !decrypt) { const r = await rawScan(u8, null); if (r.models.length) { r.pages = pageNo; r.annotations = n3d; return r; } }
  return { models: out, encrypted: !!decrypt, pages: pageNo, annotations: n3d };
}


/* Fallback for damaged PDFs: find streams directly in the bytes */
async function inflatePartial(data) {
  if (typeof DecompressionStream === 'undefined') return { bytes: null, partial: true };
  const ds = new DecompressionStream('deflate'), w = ds.writable.getWriter(), r = ds.readable.getReader(), parts = []; let partial = false, n = 0;
  w.write(data).catch(() => { partial = true; }); w.close().catch(() => { partial = true; });
  try { for (;;) { const x = await r.read(); if (x.done) break; parts.push(x.value); n += x.value.length; if (n > 600e6) break; } } catch (e) { partial = true; }
  return { bytes: cat(...parts), partial };
}
function findBytes(u8, pat, from) { const p0 = pat.charCodeAt(0), L = pat.length; outer: for (let i = from; i <= u8.length - L; i++) { if (u8[i] !== p0) continue; for (let k = 1; k < L; k++) if (u8[i + k] !== pat.charCodeAt(k)) continue outer; return i; } return -1; }
async function rawScan(u8, note) {
  const models = [], sigs = new Set(); let pos = 0, count = 0;
  while ((pos = findBytes(u8, 'stream', pos)) >= 0 && count < 20000) {
    count++;
    if (pos >= 3 && u8[pos - 1] === 0x64 && u8[pos - 2] === 0x6E && u8[pos - 3] === 0x65) { pos += 6; continue; } // "endstream"
    let d0 = pos + 6; if (u8[d0] === 13) d0++; if (u8[d0] === 10) d0++;
    const hs = Math.max(0, pos - 4096); let head = ''; for (let i = hs; i < pos; i++) head += String.fromCharCode(u8[i]);
    const oi = head.lastIndexOf(' obj'); head = oi >= 0 ? head.slice(oi) : head;
    let end = findBytes(u8, 'endstream', d0), cut = false; if (end < 0) { end = u8.length; cut = true; }
    pos = end;
    if (/\/Type\s*\/(XRef|ObjStm|XObject)|\/Subtype\s*\/Image|\/Length1|\/FontFile/.test(head)) continue;
    let data = u8.subarray(d0, end), partial = cut;
    if (/\/Filter/.test(head)) { if (!/FlateDecode/.test(head) || /\/Filter\s*\[[^\]]*\/\w+[^\]]*\/\w+/.test(head)) continue; const r = await inflatePartial(data); if (!r.bytes) continue; data = r.bytes; partial = partial || r.partial; }
    const k = kindOf(data); if (!k) continue;
    const sig = k + data.length + ':' + data[100] + data[data.length >> 1]; if (sigs.has(sig)) continue; sigs.add(sig);
    models.push({ kind: k, bytes: data, page: null, label: '', how: 'recovered from a damaged PDF', partial });
  }
  return { models, encrypted: false, pages: 0, annotations: 0, damaged: !!note, note };
}

/* ---------------------------------------------------------- textures */
async function defaultCompose(parts, t) {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return null;
  const W = t.w, H = t.h; if (!(W > 0 && H > 0 && W * H <= 64e6)) return null;
  const out = new Uint8ClampedArray(W * H * 4); for (let i = 3; i < out.length; i += 4) out[i] = 255;
  for (const p of parts) {
    const mime = sniffImage(p.bytes); if (!mime) return null;
    const bmp = await createImageBitmap(new Blob([p.bytes], { type: mime }));
    const c = new OffscreenCanvas(W, H), x = c.getContext('2d'); x.drawImage(bmp, 0, 0, W, H);
    const d = x.getImageData(0, 0, W, H).data, bits = [];
    if (p.ch & 8) bits.push([0, 0]); if (p.ch & 4) bits.push([1, 1]); if (p.ch & 2) bits.push([2, 2]); if (p.ch & 1) bits.push([3, 3]);
    if (p.ch & 16) bits.push([0, 0], [1, 1], [2, 2]);
    const single = [8, 4, 2, 1].filter(b => p.ch & b).length === 1 && !(p.ch & 16);
    for (const [dst, src] of bits) { const sc = single ? 0 : src; for (let i = 0; i < W * H; i++) out[i * 4 + dst] = d[i * 4 + sc]; }
  }
  const c = new OffscreenCanvas(W, H); c.getContext('2d').putImageData(new ImageData(out, W, H), 0, 0);
  const b = await c.convertToBlob({ type: 'image/png' }); return new Uint8Array(await b.arrayBuffer());
}

/* ------------------------------------------------- watermark existing GLB */
function readGLB(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (u8.length < 20 || dv.getUint32(0, true) !== 0x46546C67) {
    if (u8[0] === 0x7B) fail('This is a .gltf text file. Please use the single-file .glb version.', 'notglb');
    fail('This file is not a GLB model.', 'notglb');
  }
  if (dv.getUint32(4, true) !== 2) fail('Only glTF 2.0 GLB files are supported.', 'notglb');
  const jl = dv.getUint32(12, true); if (dv.getUint32(16, true) !== 0x4E4F534A || 20 + jl > u8.length) fail('This GLB file is damaged.', 'corrupt');
  let J; try { J = JSON.parse(utf8(u8.subarray(20, 20 + jl))); } catch (e) { fail('This GLB file is damaged.', 'corrupt'); }
  let bin = new Uint8Array(0); const bo = 20 + jl;
  if (bo + 8 <= u8.length && dv.getUint32(bo + 4, true) === 0x004E4942) { const bl = dv.getUint32(bo, true); if (bo + 8 + bl > u8.length) fail('This GLB file is damaged (cut off).', 'corrupt'); bin = u8.subarray(bo + 8, bo + 8 + bl); }
  return { J, bin };
}
function watermarkGLB(u8, opts) {
  opts = opts || {};
  const { J, bin } = readGLB(u8);
  if ((J.buffers || []).some((b, i) => i === 0 ? b.uri : true)) fail('This GLB uses outside data files, so it cannot be watermarked here.', 'external');
  if (!J.scenes || !J.scenes.length) fail('This GLB has no scene to watermark.', 'empty');
  const B = new GLBBuilder(); B.j = J; J.bufferViews = J.bufferViews || []; J.accessors = J.accessors || []; J.meshes = J.meshes || []; J.materials = J.materials || []; J.nodes = J.nodes || [];
  const old = J.buffers && J.buffers[0] ? J.buffers[0].byteLength : 0;
  if (old) { B.bin.push(bin.subarray(0, old)); B.len = old; }
  const before = J.meshes.length, notes = [];
  J.asset = J.asset || { version: '2.0' };
  if (opts.copyright) { J.asset.copyright = String(opts.copyright).slice(0, 500); J.asset.extras = Object.assign({}, J.asset.extras, { copyright: J.asset.copyright }); }
  if (opts.label && opts.label.png) {
    const bb = computeBounds(J, B);
    if (!bb.min.every(isFinite)) notes.push('The model size could not be measured (it may be compressed), so the label was placed at the centre with a default size.');
    addLabel(J, B, bb.min.every(isFinite) ? bb : { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] }, opts.label);
  }
  const glb = B.finish();
  const only = new Set(); for (let i = before; i < (J.meshes || []).length; i++) only.add(i);
  const errs = validateGLB(glb, only).filter(e => e !== 'no triangles');
  if (errs.length) fail('The watermarked file did not pass the safety check (' + errs.slice(0, 3).join(', ') + '), so it was not offered for download.', 'invalid');
  return { glb, notes };
}

/* ============================================================ top level */
async function convertU3D(u3dBytes, opts) {
  opts = opts || {};
  if (!opts.composeImage) opts.composeImage = defaultCompose;
  const S = decodeU3D(u3dBytes, opts);
  const partial = [...S.gens.values()].filter(m => m.kind === 'mesh' && m.declared && m.max.F && m.res < Math.min(m.finalMaxRes, m.max.P));
  if ((S.truncated || partial.length || opts.partialSource) && !opts.allowPartial)
    fail('This 3D model is incomplete in the PDF (its data is cut off or only partly stored). No GLB was made, so you do not get a broken file.', 'incomplete');
  if (opts.onProgress) opts.onProgress('Writing the GLB file…', 1);
  const r = await buildGLB(S, opts);
  const errs = validateGLB(r.glb);
  if (errs.length) fail('The converted file did not pass the safety check (' + errs.slice(0, 3).join(', ') + '), so it was not offered for download.', 'invalid');
  r.notes = S.warnings.concat(r.notes);
  r.truncated = S.truncated;
  return r;
}

/* PRC models: prc3d.js reads the file into the same scene description, then the same builder and checks run */
function getPRC(url) {
  if (G.PRC3D) return G.PRC3D;
  if (typeof module !== 'undefined' && module.exports && typeof require === 'function') return require('./prc3d.js');
  if (typeof importScripts === 'function' && url) { importScripts(url); if (G.PRC3D) return G.PRC3D; }
  fail('The PRC reader could not be loaded. Check your internet connection once, then try again.', 'error');
}
async function convertPRC(bytes, opts) {
  opts = opts || {};
  if (!opts.composeImage) opts.composeImage = defaultCompose;
  if (opts.onProgress) opts.onProgress('Reading the PRC model…', 0.02);
  let S;
  try { S = await getPRC(opts.prcUrl).decodePRC(bytes, opts); }
  catch (e) { if (e instanceof P3Error) throw e; if (e && e.code) throw new P3Error(e.message, e.code); throw e; }
  if (opts.partialSource && !opts.allowPartial)
    fail('This 3D model is incomplete in the PDF (its data is cut off or only partly stored). No GLB was made, so you do not get a broken file.', 'incomplete');
  if (opts.onProgress) opts.onProgress('Writing the GLB file…', 0.97);
  const r = await buildGLB(S, opts);
  const errs = validateGLB(r.glb);
  if (errs.length) fail('The converted file did not pass the safety check (' + errs.slice(0, 3).join(', ') + '), so it was not offered for download.', 'invalid');
  r.notes = S.warnings.concat(r.notes);
  r.truncated = false;
  return r;
}

const API = { extractFromPDF, decodeU3D, buildGLB, validateGLB, convertU3D, convertPRC, watermarkGLB, readGLB, kindOf, P3Error, version: '1.0' };

/* Web Worker mode: the page sends work here so the screen stays responsive */
if (typeof WorkerGlobalScope !== 'undefined' && G instanceof WorkerGlobalScope) {
  G.onmessage = async (ev) => {
    const m = ev.data, id = m.id, post = (o, t) => G.postMessage(Object.assign({ id }, o), t || []);
    const onProgress = (text, f) => post({ progress: { text, f } });
    try {
      if (m.cmd === 'extract') {
        if (!G.PDFLib) importScripts(m.pdflib);
        const r = await extractFromPDF(m.bytes, G.PDFLib, onProgress);
        post({ ok: r });
      } else if (m.cmd === 'convert') {
        const o = Object.assign({}, m.opts, { onProgress, prcUrl: m.prc });
        const r = m.kind === 'PRC' ? await convertPRC(m.bytes, o) : await convertU3D(m.bytes, o);
        post({ ok: r }, [r.glb.buffer]);
      } else if (m.cmd === 'watermark') {
        const r = watermarkGLB(m.bytes, m.opts);
        post({ ok: r }, [r.glb.buffer]);
      }
    } catch (e) { post({ err: { message: e.message || String(e), code: e.code || 'error' } }); }
  };
}
if (typeof module !== 'undefined' && module.exports) module.exports = API; else G.PDF3D = API;
})(typeof self !== 'undefined' ? self : globalThis);
