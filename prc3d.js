/* prc3d.js — PRC (ISO 14739-1) reader for Toolbox ni Irish.
 * Reads the PRC models stored in 3D PDFs and turns them into the same scene description that
 * pdf3d.js builds GLB files from. Handles ready-made triangle meshes (TESS_3D) and, for files that
 * carry no mesh, untrimmed B-rep surfaces (NURBS, plane, cylinder, cone, sphere, torus).
 * Everything else is reported clearly instead of being converted wrongly.
 *
 * The PRC file layout was worked out from the Asymptote PRC writer and describer
 * (github.com/vectorgraphics/asymptote, prc/ and prc/PRCTools, GNU LGPL v3). The bit-stream double
 * coding table below is derived from that source. This file is therefore offered under the
 * GNU Lesser General Public License v3 or later, separately from the rest of the site.
 */
(function (G) {
'use strict';

class PRCError extends Error { constructor(m, c) { super(m); this.code = c || 'error'; } }
const fail = (m, c) => { throw new PRCError(m, c); };
// a stop is something we know we cannot read; it is reported, never ignored
class Stop extends Error { constructor(what) { super(what); this.what = what; } }

/* ------------------------------------------------------------- zlib inflate */
const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LE = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DE = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CLORD = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
function huff(lens, n) {
  const count = new Uint16Array(16), symbol = new Uint16Array(n);
  for (let i = 0; i < n; i++) count[lens[i]]++;
  count[0] = 0;
  const offs = new Uint16Array(16);
  for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
  for (let s = 0; s < n; s++) if (lens[s]) symbol[offs[lens[s]]++] = s;
  return { count, symbol };
}
let FIXL = null, FIXD = null;
function inflate(src, pos) {
  if (pos + 2 > src.length) fail('A compressed part of the PRC file is cut off.', 'corrupt');
  const cmf = src[pos], flg = src[pos + 1];
  if ((cmf & 15) !== 8 || ((cmf << 8) | flg) % 31) fail('A compressed part of the PRC file is damaged.', 'corrupt');
  pos += 2; if (flg & 32) pos += 4;
  let out = new Uint8Array(Math.max(4096, (src.length - pos) * 3)), o = 0, bb = 0, bc = 0;
  const bits = n => {
    while (bc < n) { if (pos >= src.length) fail('A compressed part of the PRC file is cut off.', 'corrupt'); bb |= src[pos++] << bc; bc += 8; }
    const v = bb & ((1 << n) - 1); bb >>>= n; bc -= n; return v;
  };
  const dec = h => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1); const c = h.count[len];
      if (code - c < first) return h.symbol[index + (code - first)];
      index += c; first += c; first <<= 1; code <<= 1;
    }
    fail('A compressed part of the PRC file is damaged.', 'corrupt');
  };
  const need = k => { if (o + k > out.length) { const b = new Uint8Array(Math.max(out.length * 2, o + k)); b.set(out.subarray(0, o)); out = b; } };
  if (!FIXL) {
    const l = new Uint8Array(288); for (let i = 0; i < 144; i++) l[i] = 8; for (let i = 144; i < 256; i++) l[i] = 9; for (let i = 256; i < 280; i++) l[i] = 7; for (let i = 280; i < 288; i++) l[i] = 8;
    FIXL = huff(l, 288); const d = new Uint8Array(30).fill(5); FIXD = huff(d, 30);
  }
  let last;
  do {
    last = bits(1); const type = bits(2);
    if (type === 0) {
      bb = 0; bc = 0;
      if (pos + 4 > src.length) fail('A compressed part of the PRC file is cut off.', 'corrupt');
      const len = src[pos] | (src[pos + 1] << 8); pos += 4;
      if (pos + len > src.length) fail('A compressed part of the PRC file is cut off.', 'corrupt');
      need(len); out.set(src.subarray(pos, pos + len), o); o += len; pos += len;
    } else if (type === 1 || type === 2) {
      let hl = FIXL, hd = FIXD;
      if (type === 2) {
        const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4, lens = new Uint8Array(320);
        for (let i = 0; i < nc; i++) lens[CLORD[i]] = bits(3);
        const hc = huff(lens, 19); let i = 0; const all = new Uint8Array(nl + nd);
        while (i < nl + nd) {
          const s = dec(hc);
          if (s < 16) all[i++] = s;
          else { let rep, v = 0; if (s === 16) { if (!i) fail('A compressed part of the PRC file is damaged.', 'corrupt'); v = all[i - 1]; rep = 3 + bits(2); } else if (s === 17) rep = 3 + bits(3); else rep = 11 + bits(7); if (i + rep > nl + nd) fail('A compressed part of the PRC file is damaged.', 'corrupt'); while (rep--) all[i++] = v; }
        }
        hl = huff(all.subarray(0, nl), nl); hd = huff(all.subarray(nl), nd);
      }
      for (;;) {
        const s = dec(hl);
        if (s < 256) { need(1); out[o++] = s; }
        else if (s === 256) break;
        else {
          const si = s - 257; if (si >= 29) fail('A compressed part of the PRC file is damaged.', 'corrupt');
          const len = LB[si] + bits(LE[si]), ds = dec(hd); if (ds >= 30) fail('A compressed part of the PRC file is damaged.', 'corrupt');
          const dist = DB[ds] + bits(DE[ds]); if (dist > o) fail('A compressed part of the PRC file is damaged.', 'corrupt');
          need(len); for (let k = 0; k < len; k++) { out[o] = out[o - dist]; o++; }
        }
      }
    } else fail('A compressed part of the PRC file is damaged.', 'corrupt');
  } while (!last);
  return out.subarray(0, o);
}

/* -------------------------------------------------------------- bit reader */
const EXP = 'm.if5e.0 m.if5f.mh34 m.lqe0.18y68 m.lqe1.1vf9c m.lqe2.2hwcg m.lqe3.34dfk m.lqe4.3quio m.lqe5.4dbls m.lqe6.4zsow m.lqe7.5m9s0 m.lqe8.68qv4 m.lqe9.6v7y8 m.lqea.7hp1c m.lqeb.8464g m.lqec.8qn7k m.lqed.9d4ao m.lqee.9zlds m.lqef.am2gw m.lqeg.b8jk0 m.lqeh.bv0n4 m.lqei.chhq8 m.lqej.d3ytc m.lqek.dqfwg m.lqel.ecwzk m.lqem.eze2o m.lqen.flv5s m.lqeo.g8c8w m.lqep.gutc0 m.lqeq.hhaf4 m.lqer.i3ri8 m.lqes.iq8lc m.lqet.jcpog m.lqeu.jz6rk m.lqev.klnuo m.lqew.l84xs m.lqex.lum0w m.lqey.mh340 m.lqez.n3k74 m.lqf0.nq1a8 m.lqf1.ocidc m.lqf2.oyzgg m.lqf3.plgjk m.2a6tc.q7xmo m.2a6td.queps m.2a6te.rgvsw m.2a6tf.s3cw0 m.2a6tg.sptz4 m.2a6th.tcb28 m.2a6ti.tys5c m.2a6tj.ul98g m.2a6tk.v7qbk m.2a6tl.vu7eo m.2a6tm.wgohs m.2a6tn.x35kw m.2a6to.xpmo0 m.2a6tp.yc3r4 m.2a6tq.yyku8 m.2a6tr.zl1xc m.2a6ts.107j0g m.2a6tt.10u03k m.2a6tu.11gh6o m.2a6tv.122y9s m.2a6tw.12pfcw m.2a6tx.13bwg0 m.2a6ty.13ydj4 m.2a6tz.14kum8 m.2a6u0.157bpc m.2a6u1.15tssg m.2a6u2.16g9vk m.2a6u3.172qyo m.2a6u4.17p81s m.2a6u5.18bp4w m.2a6u6.18y680 m.2a6u7.19knb4 m.2a6u8.1a74e8 m.2a6u9.1atlhc m.2a6ua.1bg2kg m.2a6ub.1c2jnk m.2a6uc.1cp0qo m.2a6ud.1dbhts m.2a6ue.1dxyww m.2a6uf.1ekg00 m.2a6ug.1f6x34 m.2a6uh.1fte68 m.2a6ui.1gfv9c m.2a6uj.1h2ccg m.2a6uk.1hotfk m.2a6ul.1ibaio m.2a6um.1ixrls m.2a6un.1jk8ow m.2a6uo.1k6ps0 m.2a6up.1kt6v4 m.2a6uq.1lfny8 m.2a6ur.1m251c m.2a6us.1mom4g m.2a6ut.1nb37k m.2a6uu.1nxkao m.2a6uv.1ok1ds m.2a6uw.1p6igw m.2a6ux.1pszk0 m.2a6uy.1qfgn4 m.2a6uz.1r1xq8 m.2a6v0.1roetc m.2a6v1.1savwg m.2a6v2.1sxczk m.2a6v3.1tju2o m.2a6v4.1u6b5s m.2a6v5.1uss8w m.2a6v6.1vf9c0 m.2a6v7.1w1qf4 m.2a6v8.1wo7i8 m.2a6v9.1xaolc m.2a6va.1xx5og m.2a6vb.1yjmrk m.2a6vc.1z63uo m.2a6vd.1zskxs m.2a6ve.20f20w m.2a6vf.211j40 m.2a6vg.21o074 m.2a6vh.22aha8 m.2a6vi.22wydc m.2a6vj.23jfgg m.2a6vk.245wjk m.2a6vl.24sdmo m.2a6vm.25eups m.2a6vn.261bsw m.2a6vo.26nsw0 m.2a6vp.27a9z4 m.2a6vq.27wr28 m.2a6vr.28j85c m.2a6vs.295p8g m.2a6vt.29s6bk m.2a6vu.2aeneo m.2a6vv.2b14hs m.2a6vw.2bnlkw m.2a6vx.2ca2o0 m.2a6vy.2cwjr4 m.2a6vz.2dj0u8 m.2a6w0.2e5hxc m.2a6w1.2erz0g m.2a6w2.2feg3k m.2a6w3.2g0x6o m.2a6w4.2gne9s m.2a6w5.2h9vcw m.2a6w6.2hwcg0 m.2a6w7.2iitj4 m.2a6w8.2j5am8 m.2a6w9.2jrrpc m.2a6wa.2ke8sg m.2a6wb.2l0pvk m.2a6wc.2ln6yo m.2a6wd.2m9o1s m.2a6we.2mw54w m.2a6wf.2nim80 m.2a6wg.2o53b4 m.2a6wh.2orke8 m.2a6wi.2pe1hc m.2a6wj.2q0ikg m.2a6wk.2qmznk m.2a6wl.2r9gqo m.2a6wm.2rvxts m.2a6wn.2sieww m.2a6wo.2t4w00 m.2a6wp.2trd34 m.2a6wq.2udu68 m.2a6wr.2v0b9c m.2a6ws.2vmscg m.2a6wt.2w99fk m.2a6wu.2wvqio m.2a6wv.2xi7ls m.2a6ww.2y4oow m.2a6wx.2yr5s0 m.2a6wy.2zdmv4 m.2a6wz.3003y8 m.2a6x0.30ml1c m.2a6x1.31924g m.2a6x2.31vj7k m.2a6x3.32i0ao m.2a6x4.334hds m.2a6x5.33qygw m.2a6x6.34dfk0 m.2a6x7.34zwn4 m.2a6x8.35mdq8 m.2a6x9.368utc m.2a6xa.36vbwg m.2a6xb.37hszk m.2a6xc.384a2o m.2a6xd.38qr5s m.2a6xe.39d88w m.2a6xf.39zpc0 m.2a6xg.3am6f4 m.2a6xh.3b8ni8 m.2a6xi.3bv4lc m.2a6xj.3chlog m.2a6xk.3d42rk m.2a6xl.3dqjuo m.2a6xm.3ed0xs m.2a6xn.3ezi0w m.2a6xo.3flz40 m.2a6xp.3g8g74 m.2a6xq.3guxa8 m.2a6xr.3hhedc m.2a6xs.3i3vgg m.2a6xt.3iqcjk m.2a6xu.3jctmo m.2a6xv.3jzaps m.2a6xw.3klrsw m.2a6xx.3l88w0 m.2a6xy.3lupz4 m.2a6xz.3mh728 m.2a6y0.3n3o5c m.2a6y1.3nq58g m.2a6y2.3ocmbk m.2a6y3.3oz3eo m.2a6y4.3plkhs m.2a6y5.3q81kw m.2a6y6.3quio0 m.2a6y7.3rgzr4 m.2a6y8.3s3gu8 m.2a6y9.3spxxc m.2a6ya.3tcf0g m.2a6yb.3tyw3k m.2a6yc.3uld6o m.2a6yd.3v7u9s m.2a6ye.3vubcw m.2a6yf.3wgsg0 m.2a6yg.3x39j4 m.2a6yh.3xpqm8 m.2a6yi.3yc7pc m.2a6yj.3yyosg m.2a6yk.3zl5vk m.2a6yl.407myo m.2a6ym.40u41s m.2a6yn.41gl4w m.2a6yo.423280 m.2a6yp.42pjb4 m.2a6yq.43c0e8 m.2a6yr.43yhhc m.2a6ys.44kykg m.2a6yt.457fnk m.2a6yu.45twqo m.2a6yv.46gdts m.2a6yw.472uww m.2a6yx.47pc00 m.2a6yy.48bt34 m.2a6yz.48ya68 m.2a6z0.49kr9c m.2a6z1.4a78cg m.2a6z2.4atpfk m.2a6z3.4bg6io m.2a6z4.4c2nls m.2a6z5.4cp4ow m.2a6z6.4dbls0 m.2a6z7.4dy2v4 m.2a6z8.4ekjy8 m.2a6z9.4f711c m.2a6za.4fti4g m.2a6zb.4gfz7k m.2a6zc.4h2gao m.2a6zd.4hoxds m.2a6ze.4ibegw m.2a6zf.4ixvk0 m.2a6zg.4jkcn4 m.2a6zh.4k6tq8 m.2a6zi.4ktatc m.2a6zj.4lfrwg m.2a6zk.4m28zk m.2a6zl.4moq2o m.2a6zm.4nb75s m.2a6zn.4nxo8w m.2a6zo.4ok5c0 m.2a6zp.4p6mf4 m.2a6zq.4pt3i8 m.2a6zr.4qfklc m.2a6zs.4r21og m.2a6zt.4roirk m.2a6zu.4sazuo m.2a6zv.4sxgxs m.2a6zw.4tjy0w m.2a6zx.4u6f40 m.2a6zy.4usw74 m.2a6zz.4vfda8 m.2a700.4w1udc m.2a701.4wobgg m.2a702.4xasjk m.2a703.4xx9mo m.2a704.4yjqps m.2a705.4z67sw m.2a706.4zsow0 m.2a707.50f5z4 m.2a708.511n28 m.2a709.51o45c m.2a70a.52al8g m.2a70b.52x2bk m.2a70c.53jjeo m.2a70d.5460hs m.2a70e.54shkw m.2a70f.55eyo0 m.2a70g.561fr4 m.2a70h.56nwu8 m.2a70i.57adxc m.2a70j.57wv0g m.2a70k.58jc3k m.2a70l.595t6o m.2a70m.59sa9s m.2a70n.5aercw m.2a70o.5b18g0 m.2a70p.5bnpj4 m.2a70q.5ca6m8 m.2a70r.5cwnpc m.2a70s.5dj4sg m.2a70t.5e5lvk m.2a70u.5es2yo m.2a70v.5fek1s m.2a70w.5g114w m.2a70x.5gni80 m.2a70y.5h9zb4 m.2a70z.5hwge8 m.2a710.5iixhc m.2a711.5j5ekg m.2a712.5jrvnk m.2a713.5kecqo m.2a714.5l0tts m.2a715.5lnaww m.2a716.5m9s00 m.2a717.5mw934 m.2a718.5niq68 m.2a719.5o579c m.2a71a.5orocg m.2a71b.5pe5fk m.2a71c.5q0mio m.2a71d.5qn3ls m.2a71e.5r9kow m.2a71f.5rw1s0 m.2a71g.5siiv4 m.2a71h.5t4zy8 m.2a71i.5trh1c m.2a71j.5udy4g m.2a71k.5v0f7k m.2a71l.5vmwao m.2a71m.5w9dds m.2a71n.5wvugw m.2a71o.5xibk0 m.2a71p.5y4sn4 m.2a71q.5yr9q8 m.2a71r.5zdqtc m.2a71s.6007wg m.2a71t.60mozk m.2a71u.61962o m.2a71v.61vn5s m.2a71w.62i48w m.2a71x.634lc0 m.2a71y.63r2f4 m.2a71z.64dji8 m.2a720.6500lc m.2a721.65mhog m.2a722.668yrk m.2a723.66vfuo m.2a724.67hwxs m.2a725.684e0w m.2a726.68qv40 m.2a727.69dc74 m.2a728.69zta8 m.2a729.6amadc m.2a72a.6b8rgg m.2a72b.6bv8jk m.2a72c.6chpmo m.2a72d.6d46ps m.2a72e.6dqnsw m.2a72f.6ed4w0 m.2a72g.6ezlz4 m.2a72h.6fm328 m.2a72i.6g8k5c m.2a72j.6gv18g m.2a72k.6hhibk m.2a72l.6i3zeo m.2a72m.6iqghs m.2a72n.6jcxkw m.2a72o.6jzeo0 m.2a72p.6klvr4 m.2a72q.6l8cu8 m.2a72r.6lutxc m.2a72s.6mhb0g m.2a72t.6n3s3k m.2a72u.6nq96o m.2a72v.6ocq9s m.2a72w.6oz7cw m.2a72x.6plog0 m.2a72y.6q85j4 m.2a72z.6qumm8 m.2a730.6rh3pc m.2a731.6s3ksg m.2a732.6sq1vk m.2a733.6tciyo m.2a734.6tz01s m.2a735.6ulh4w m.2a736.6v7y80 m.2a737.6vufb4 m.2a738.6wgwe8 m.2a739.6x3dhc m.2a73a.6xpukg m.2a73b.6ycbnk m.2a73c.6yysqo m.2a73d.6zl9ts m.2a73e.707qww m.2a73f.70u800 m.2a73g.71gp34 m.2a73h.723668 m.2a73i.72pn9c m.2a73j.73c4cg m.2a73k.73ylfk m.2a73l.74l2io m.2a73m.757jls m.2a73n.75u0ow m.2a73o.76ghs0 m.2a73p.772yv4 m.2a73q.77pfy8 m.2a73r.78bx1c m.2a73s.78ye4g m.2a73t.79kv7k m.2a73u.7a7cao m.2a73v.7attds m.2a73w.7bgagw m.2a73x.7c2rk0 m.2a73y.7cp8n4 m.2a73z.7dbpq8 m.2a740.7dy6tc m.2a741.7eknwg m.2a742.7f74zk m.2a743.7ftm2o m.2a744.7gg35s m.2a745.7h2k8w m.2a746.7hp1c0 m.2a747.7ibif4 m.2a748.7ixzi8 m.2a749.7jkglc m.2a74a.7k6xog m.2a74b.7kterk m.2a74c.7lfvuo m.2a74d.7m2cxs m.2a74e.7mou0w m.2a74f.7nbb40 m.2a74g.7nxs74 m.2a74h.7ok9a8 m.2a74i.7p6qdc m.2a74j.7pt7gg m.2a74k.7qfojk m.2a74l.7r25mo m.2a74m.7romps m.2a74n.7sb3sw m.2a74o.7sxkw0 m.2a74p.7tk1z4 m.2a74q.7u6j28 m.2a74r.7ut05c m.2a74s.7vfh8g m.2a74t.7w1ybk m.2a74u.7wofeo m.2a74v.7xawhs m.2a74w.7xxdkw m.2a74x.7yjuo0 m.2a74y.7z6br4 m.2a74z.7zssu8 m.2a750.80f9xc m.2a751.811r0g m.2a752.81o83k m.2a753.82ap6o m.2a754.82x69s m.2a755.83jncw m.2a756.8464g0 m.2a757.84slj4 m.2a758.85f2m8 m.2a759.861jpc m.2a75a.86o0sg m.2a75b.87ahvk m.2a75c.87wyyo m.2a75d.88jg1s m.2a75e.895x4w m.2a75f.89se80 m.2a75g.8aevb4 m.2a75h.8b1ce8 m.2a75i.8bnthc m.2a75j.8caakg m.2a75k.8cwrnk m.2a75l.8dj8qo m.2a75m.8e5pts m.2a75n.8es6ww m.2a75o.8feo00 m.2a75p.8g1534 m.2a75q.8gnm68 m.2a75r.8ha39c m.2a75s.8hwkcg m.2a75t.8ij1fk m.2a75u.8j5iio m.2a75v.8jrzls m.2a75w.8kegow m.2a75x.8l0xs0 m.2a75y.8lnev4 m.2a75z.8m9vy8 m.2a760.8mwd1c m.2a761.8niu4g m.2a762.8o5b7k m.2a763.8orsao m.2a764.8pe9ds m.2a765.8q0qgw m.2a766.8qn7k0 m.2a767.8r9on4 m.2a768.8rw5q8 m.2a769.8simtc m.2a76a.8t53wg m.2a76b.8trkzk m.2a76c.8ue22o m.2a76d.8v0j5s m.2a76e.8vn08w m.2a76f.8w9hc0 m.2a76g.8wvyf4 m.2a76h.8xifi8 m.2a76i.8y4wlc m.2a76j.8yrdog m.2a76k.8zdurk m.2a76l.900buo m.2a76m.90msxs m.2a76n.919a0w m.2a76o.91vr40 m.2a76p.92i874 m.2a76q.934pa8 m.2a76r.93r6dc m.2a76s.94dngg m.2a76t.9504jk m.2a76u.95mlmo m.2a76v.9692ps m.2a76w.96vjsw m.2a76x.97i0w0 m.2a76y.984hz4 m.2a76z.98qz28 m.2a770.99dg5c m.2a771.99zx8g m.2a772.9amebk m.2a773.9b8veo m.2a774.9bvchs m.2a775.9chtkw m.2a776.9d4ao0 m.2a777.9dqrr4 m.2a778.9ed8u8 m.2a779.9ezpxc m.2a77a.9fm70g m.2a77b.9g8o3k m.2a77c.9gv56o m.2a77d.9hhm9s m.2a77e.9i43cw m.2a77f.9iqkg0 m.2a77g.9jd1j4 m.2a77h.9jzim8 m.2a77i.9klzpc m.2a77j.9l8gsg m.2a77k.9luxvk m.2a77l.9mheyo m.2a77m.9n3w1s m.2a77n.9nqd4w m.2a77o.9ocu80 m.2a77p.9ozbb4 m.2a77q.9plse8 m.2a77r.9q89hc m.2a77s.9quqkg m.2a77t.9rh7nk m.2a77u.9s3oqo m.2a77v.9sq5ts m.2a77w.9tcmww m.2a77x.9tz400 m.2a77y.9ull34 m.2a77z.9v8268 m.2a780.9vuj9c m.2a781.9wh0cg m.2a782.9x3hfk m.2a783.9xpyio m.2a784.9ycfls m.2a785.9yywow m.2a786.9zlds0 m.2a787.a07uv4 m.2a788.a0uby8 m.2a789.a1gt1c m.2a78a.a23a4g m.2a78b.a2pr7k m.2a78c.a3c8ao m.2a78d.a3ypds m.2a78e.a4l6gw m.2a78f.a57nk0 m.2a78g.a5u4n4 m.2a78h.a6glq8 m.2a78i.a732tc m.2a78j.a7pjwg m.2a78k.a8c0zk m.2a78l.a8yi2o m.2a78m.a9kz5s m.2a78n.aa7g8w m.2a78o.aatxc0 m.2a78p.abgef4 m.2a78q.ac2vi8 m.2a78r.acpclc m.2a78s.adbtog m.2a78t.adyark m.2a78u.aekruo m.2a78v.af78xs m.2a78w.aftq0w m.2a78x.agg740 m.2a78y.ah2o74 m.2a78z.ahp5a8 m.2a790.aibmdc m.2a791.aiy3gg m.2a792.ajkkjk m.2a793.ak71mo m.2a794.aktips m.2a795.alfzsw m.2a796.am2gw0 m.2a797.amoxz4 m.2a798.anbf28 m.2a799.anxw5c m.2a79a.aokd8g m.2a79b.ap6ubk m.2a79c.aptbeo m.2a79d.aqfshs m.2a79e.ar29kw m.2a79f.aroqo0 m.2a79g.asb7r4 m.2a79h.asxou8 m.2a79i.atk5xc m.2a79j.au6n0g m.2a79k.aut43k m.2a79l.avfl6o m.2a79m.aw229s m.2a79n.awojcw m.2a79o.axb0g0 m.2a79p.axxhj4 m.2a79q.ayjym8 m.2a79r.az6fpc m.2a79s.azswsg m.2a79t.b0fdvk m.2a79u.b11uyo m.2a79v.b1oc1s m.2a79w.b2at4w m.2a79x.b2xa80 m.2a79y.b3jrb4 m.2a79z.b468e8 m.2a7a0.b4sphc m.2a7a1.b5f6kg m.2a7a2.b61nnk m.2a7a3.b6o4qo m.2a7a4.b7alts m.2a7a5.b7x2ww m.2a7a6.b8jk00 m.2a7a7.b96134 m.2a7a8.b9si68 m.2a7a9.baez9c m.2a7aa.bb1gcg m.2a7ab.bbnxfk m.2a7ac.bcaeio m.2a7ad.bcwvls m.2a7ae.bdjcow m.2a7af.be5ts0 m.2a7ag.besav4 m.2a7ah.bfery8 m.2a7ai.bg191c m.2a7aj.bgnq4g m.2a7ak.bha77k m.2a7al.bhwoao m.2a7am.bij5ds m.2a7an.bj5mgw m.2a7ao.bjs3k0 m.2a7ap.bkekn4 m.2a7aq.bl11q8 m.2a7ar.blnitc m.2a7as.bm9zwg m.2a7at.bmwgzk m.2a7au.bniy2o m.2a7av.bo5f5s m.2a7aw.borw8w m.2a7ax.bpedc0 m.2a7ay.bq0uf4 m.2a7az.bqnbi8 m.2a7b0.br9slc m.2a7b1.brw9og m.2a7b2.bsiqrk m.2a7b3.bt57uo m.2a7b4.btroxs m.2a7b5.bue60w m.2a7b6.bv0n40 m.2a7b7.bvn474 m.2a7b8.bw9la8 m.2a7b9.bww2dc m.2a7ba.bxijgg m.2a7bb.by50jk m.2a7bc.byrhmo m.2a7bd.bzdyps m.2a7be.c00fsw m.2a7bf.c0mww0 m.2a7bg.c19dz4 m.2a7bh.c1vv28 m.2a7bi.c2ic5c m.2a7bj.c34t8g m.2a7bk.c3rabk m.2a7bl.c4dreo m.2a7bm.c508hs m.2a7bn.c5mpkw m.2a7bo.c696o0 m.2a7bp.c6vnr4 m.2a7bq.c7i4u8 m.2a7br.c84lxc m.2a7bs.c8r30g m.2a7bt.c9dk3k m.2a7bu.ca016o m.2a7bv.cami9s m.2a7bw.cb8zcw m.2a7bx.cbvgg0 m.2a7by.cchxj4 m.2a7bz.cd4em8 m.2a7c0.cdqvpc m.2a7c1.cedcsg m.2a7c2.ceztvk m.2a7c3.cfmayo m.2a7c4.cg8s1s m.2a7c5.cgv94w m.2a7c6.chhq80 m.2a7c7.ci47b4 m.2a7c8.ciqoe8 m.2a7c9.cjd5hc m.2a7ca.cjzmkg m.2a7cb.ckm3nk m.2a7cc.cl8kqo m.2a7cd.clv1ts m.2a7ce.cmhiww m.2a7cf.cn4000 m.2a7cg.cnqh34 m.2a7ch.cocy68 m.2a7ci.cozf9c m.2a7cj.cplwcg m.2a7ck.cq8dfk m.2a7cl.cquuio m.2a7cm.crhbls m.2a7cn.cs3sow m.2a7co.csq9s0 m.2a7cp.ctcqv4 m.2a7cq.ctz7y8 m.2a7cr.culp1c m.2a7cs.cv864g m.2a7ct.cvun7k m.2a7cu.cwh4ao m.2a7cv.cx3lds m.2a7cw.cxq2gw m.2a7cx.cycjk0 m.2a7cy.cyz0n4 m.2a7cz.czlhq8 m.2a7d0.d07ytc m.2a7d1.d0ufwg m.2a7d2.d1gwzk m.2a7d3.d23e2o m.2a7d4.d2pv5s m.2a7d5.d3cc8w m.2a7d6.d3ytc0 m.2a7d7.d4laf4 m.2a7d8.d57ri8 m.2a7d9.d5u8lc m.2a7da.d6gpog m.2a7db.d736rk m.2a7dc.d7pnuo m.2a7dd.d8c4xs m.2a7de.d8ym0w m.2a7df.d9l340 m.2a7dg.da7k74 m.2a7dh.dau1a8 m.2a7di.dbgidc m.2a7dj.dc2zgg m.2a7dk.dcpgjk m.2a7dl.ddbxmo m.2a7dm.ddyeps m.2a7dn.dekvsw m.2a7do.df7cw0 m.2a7dp.dfttz4 m.2a7dq.dggb28 m.2a7dr.dh2s5c m.2a7ds.dhp98g m.2a7dt.dibqbk m.2a7du.diy7eo m.2a7dv.djkohs m.2a7dw.dk75kw m.2a7dx.dktmo0 m.2a7dy.dlg3r4 m.2a7dz.dm2ku8 m.2a7e0.dmp1xc m.2a7e1.dnbj0g m.2a7e2.dny03k m.2a7e3.dokh6o m.2a7e4.dp6y9s m.2a7e5.dptfcw m.2a7e6.dqfwg0 m.2a7e7.dr2dj4 m.2a7e8.droum8 m.2a7e9.dsbbpc m.2a7ea.dsxssg m.2a7eb.dtk9vk m.2a7ec.du6qyo m.2a7ed.dut81s m.2a7ee.dvfp4w m.2a7ef.dw2680 m.2a7eg.dwonb4 m.2a7eh.dxb4e8 m.2a7ei.dxxlhc m.2a7ej.dyk2kg m.2a7ek.dz6jnk m.2a7el.dzt0qo m.2a7em.e0fhts m.2a7en.e11yww m.2a7eo.e1og00 m.2a7ep.e2ax34 m.2a7eq.e2xe68 m.2a7er.e3jv9c m.2a7es.e46ccg m.2a7et.e4stfk m.2a7eu.e5faio m.2a7ev.e61rls m.2a7ew.e6o8ow m.2a7ex.e7aps0 m.2a7ey.e7x6v4 m.2a7ez.e8jny8 m.2a7f0.e9651c m.2a7f1.e9sm4g m.2a7f2.eaf37k m.2a7f3.eb1kao m.2a7f4.ebo1ds m.2a7f5.ecaigw m.2a7f6.ecwzk0 m.2a7f7.edjgn4 m.2a7f8.ee5xq8 m.2a7f9.eesetc m.2a7fa.efevwg m.2a7fb.eg1czk m.2a7fc.egnu2o m.2a7fd.ehab5s m.2a7fe.ehws8w m.2a7ff.eij9c0 m.2a7fg.ej5qf4 m.2a7fh.ejs7i8 m.2a7fi.ekeolc m.2a7fj.el15og m.2a7fk.elnmrk m.2a7fl.ema3uo m.2a7fm.emwkxs m.2a7fn.enj20w m.2a7fo.eo5j40 m.2a7fp.eos074 m.2a7fq.epeha8 m.2a7fr.eq0ydc m.2a7fs.eqnfgg m.2a7ft.er9wjk i.1cw7.erwdmo i.15g4.esiups j.aj6n.et5bsw i.588r.etrsw0 j.2psq.eue9z4 l.153px.ev0r28 g.c82.evn85c m.2a7fw.ew9p8g m.2a7fx.eww6bk m.2a7fy.exineo m.2a7fz.ey54hs m.2a7g0.eyrlkw m.2a7g1.eze2o0 m.2a7g2.f00jr4 m.2a7g3.f0n0u8 m.2a7g4.f19hxc m.2a7g5.f1vz0g m.2a7g6.f2ig3k m.2a7g7.f34x6o m.2a7g8.f3re9s l.153q5.f4dvcw m.2a7g9.f50cg0 m.2a7gc.f5mtj4 g.c80.f69am8 i.555q.f6vrpc l.153q7.f7i8sg m.2a7gd.f84pvk m.2a7gg.f8r6yo k.4ls9.f9do1s k.4lsd.fa054w m.2a7gh.famm80 m.2a7gi.fb93b4 m.2a7gj.fbvke8 m.2a7gk.fci1hc m.2a7gl.fd4ikg m.2a7gm.fdqznk m.2a7gn.fedgqo m.2a7go.fezxts m.2a7gp.ffmeww m.2a7gq.fg8w00 m.2a7gr.fgvd34 m.2a7gs.fhhu68 m.2a7gt.fi4b9c m.2a7gu.fiqscg m.2a7gv.fjd9fk m.2a7gw.fjzqio m.2a7gx.fkm7ls m.2a7gy.fl8oow m.2a7gz.flv5s0 m.2a7h0.fmhmv4 m.2a7h1.fn43y8 m.2a7h2.fnql1c m.2a7h3.fod24g m.2a7h4.fozj7k m.2a7h5.fpm0ao m.2a7h6.fq8hds m.2a7h7.fquygw m.2a7h8.frhfk0 m.2a7h9.fs3wn4 l.153qn.fsqdq8 m.2a7hc.ftcutc m.2a7hd.ftzbwg m.2a7he.fulszk l.153qq.fv8a2o i.15g5.fvur5s i.59lm.fwh88w f.n54.fx3pc0 f.n55.fxq6f4 i.555r.fycni8 h.2khg.fyz4lc j.a9xp.fzllog i.54yv.g082rk j.aghp.g0ujuo f.nl0.g1h0xs k.kwzd.g23i0w i.59ln.g2pz40 g.1bef.g3cg74 i.15g6.g3yxa8 m.2a7hf.g4ledc m.2a7hi.g57vgg i.588q.g5ucjk h.2khh.g6gtmo h.2msk.g73aps j.a9y0.g7prsw i.555n.g8c8w0 j.aj6m.g8ypz4 j.a9y1.g9l728 i.15g7.ga7o5c i.588v.gau58g h.2m4c.gbgmbk j.a9y2.gc33eo h.og2.gcpkhs i.59l6.gdc1kw j.2aw5.gdyio0 h.2kks.gekzr4 i.54z2.gf7gu8 h.2khk.gftxxc i.59l7.gggf0g j.2aw7.gh2w3k h.2kku.ghpd6o i.59la.gibu9s i.1cwc.giybcw h.2mss.gjksg0 h.2khl.gk79j4 h.kq0.gktqm8 i.1cw6.glg7pc f.nj2.gm2osg h.2msm.gmp5vk f.np4.gnbmyo e.bsj.gny41s e.bri.gokl4w e.bk2.gp7280 e.brq.gptjb4 d.1an.gqg0e8 c.r8.gr2hhc d.5vu.groykg c.na.gsbfnk c.2xz.gsxwqo c.2y2.gtkdts b.dp.gu6uww c.rj.gutc00 b.bm.gvft34 b.12n.gw2a68 b.55.gwor9c d.1iq.gxb8cg d.5w8.gxxpfk d.4ai.gyk6io c.2xy.gz6nls d.4ag.gzt4ow e.321.h0fls0 e.bk1.h122v4 e.2l8.h1ojy8 f.nl1.h2b11c e.310.h2xi4g d.4ah.h3jz7k d.1ij.h46gao f.n40.h4sxds f.622.h5fegw f.n41.h61vk0 f.623.h6ocn4 e.brr.h7atq8 f.n56.h7xatc f.np6.h8jrwg e.bkj.h968zk d.5vq.h9sq2o d.1j1.haf75s d.5xb.hb1o8w c.2ym.hbo5c0 c.2y5.hcamf4 b.54.hcx3i8 c.rc.hdjklc b.dn.he61og d.5sb.hesirk d.1ir.hfezuo a.2l.hg1gxs c.2y3.hgny0w b.dq.hhaf40 a.2n.hhww74 a.ja.hijda8 9.da.hj5udc 8.6g.hjsbgg 8.4u.hkesjk 7.r.hl19mo 7.3a.hlnqps 7.a.hma7sw 6.8.hmwow0 6.e.hnj5z4 6.4.ho5n28 6.c.hos45c 5.3.hpel8g 4.8.hq12bk 5.j.hqnjeo 5.r.hra0hs 5.n.hrwhkw 5.i.hsiyo0 5.p.ht5fr4 5.q.htrwu8 5.o.huedxc 5.s.hv0v0g 5.k.hvnc3k 5.5.hw9t6o 8.m.hwwa9s c.2xu.hxircw c.2xw.hy58g0 8.4s.hyrpj4 d.4aj.hze6m8 m.2a7hj.i00npc m.2a7ko.i0n4sg m.2a7kp.i19lvk m.2a7kq.i1w2yo h.2m4e.i2ik1s m.2a7kr.i3514w m.2a7ks.i3ri80 m.2a7kt.i4dzb4 m.2a7ku.i50ge8 m.2a7kv.i5mxhc m.2a7lc.i69ekg m.2a7ld.i6vvnk m.2a7le.i7icqo m.2a7lf.i84tts m.2a7lg.i8raww m.2a7lh.i9ds00 m.2a7li.ia0934 m.2a7lj.iamq68 m.2a7lk.ib979c m.2a7ll.ibvocg m.2a7lm.ici5fk m.2a7ln.id4mio m.2a7lo.idr3ls m.2a7lp.iedkow m.2a7lq.if01s0 m.2a7lr.ifmiv4 m.2a7nk.ig8zy8 m.2a7nl.igvh1c m.2a7nm.ihhy4g m.2a7nn.ii4f7k m.2a7no.iiqwao m.2a7np.ijddds m.2a7nq.ijzugw m.2a7nr.ikmbk0 m.2a7ns.il8sn4 m.2a7nt.ilv9q8 m.2a7nu.imhqtc m.2a7nv.in47wg m.2a7nw.inqozk m.2a7nx.iod62o m.2a7ny.iozn5s m.2a7nz.ipm48w m.2a7o0.iq8lc0 m.2a7o1.iqv2f4 m.2a7o2.irhji8 m.2a7o3.is40lc m.2a7o4.isqhog m.2a7o5.itcyrk m.2a7o6.itzfuo m.2a7o7.iulwxs m.2a7o8.iv8e0w f.56j.ivuv40 m.2a7o9.iwhc74 m.2a7oa.ix3ta8 m.2a7ob.ixqadc m.2a7oc.iycrgg m.2a7od.iyz8jk m.2a7oe.izlpmo m.2a7of.j086ps m.2a7og.j0unsw m.2a7oh.j1h4w0 m.2a7oi.j23lz4 m.2a7oj.j2q328 m.2a7ok.j3ck5c m.2a7ol.j3z18g m.2a7om.j4libk m.2a7on.j57zeo m.2a7oo.j5ughs m.2a7op.j6gxkw m.2a7oq.j73eo0 m.2a7or.j7pvr4 m.2a7os.j8ccu8 m.2a7ot.j8ytxc m.2a7ou.j9lb0g m.2a7ov.ja7s3k m.2a7ow.jau96o m.2a7ox.jbgq9s m.2a7oy.jc37cw m.2a7oz.jcpog0 m.2a7p0.jdc5j4 m.2a7p1.jdymm8 m.2a7p2.jel3pc m.2a7p3.jf7ksg m.2a7p4.jfu1vk m.2a7p5.jggiyo m.2a7p6.jh301s m.2a7p7.jhph4w m.2a7p8.jiby80 m.2a7p9.jiyfb4 m.2a7pa.jjkwe8 m.2a7pb.jk7dhc m.2a7pc.jktukg m.2a7pd.jlgbnk m.2a7pe.jm2sqo m.2a7pf.jmp9ts m.2a7pg.jnbqww m.2a7ph.jny800 m.2a7pi.jokp34 m.2a7pj.jp7668 m.2a7pk.jptn9c m.2a7pl.jqg4cg m.2a7pm.jr2lfk m.2a7pn.jrp2io m.2a7po.jsbjls m.2a7pp.jsy0ow m.2a7pq.jtkhs0 m.2a7pr.ju6yv4 m.2a7ps.jutfy8 m.2a7pt.jvfx1c m.2a7pu.jw2e4g m.2a7pv.jwov7k m.2a7pw.jxbcao m.2a7px.jxxtds m.2a7py.jykagw m.2a7pz.jz6rk0 m.2a7q0.jzt8n4 m.2a7q1.k0fpq8 m.2a7q2.k126tc m.2a7q3.k1onwg m.2a7q4.k2b4zk m.2a7q5.k2xm2o m.2a7q6.k3k35s m.2a7q7.k46k8w m.2a7q8.k4t1c0 m.2a7q9.k5fif4 m.2a7qa.k61zi8 m.2a7qb.k6oglc m.2a7qc.k7axog m.2a7qd.k7xerk m.2a7qe.k8jvuo m.2a7qf.k96cxs m.2a7qg.k9su0w m.2a7qh.kafb40 m.2a7qi.kb1s74 m.2a7qj.kbo9a8 m.2a7qk.kcaqdc m.2a7ql.kcx7gg m.2a7qm.kdjojk m.2a7qn.ke65mo m.2a7qo.kesmps m.2a7qp.kff3sw m.2a7qq.kg1kw0 m.2a7qr.kgo1z4 m.2a7qs.khaj28 m.2a7qt.khx05c m.2a7qu.kijh8g m.2a7qv.kj5ybk m.2a7qw.kjsfeo m.2a7qx.kkewhs m.2a7qy.kl1dkw m.2a7qz.klnuo0 m.2a7r0.kmabr4 m.2a7r1.kmwsu8 m.2a7r2.knj9xc m.2a7r3.ko5r0g m.2a7r4.kos83k m.2a7r5.kpep6o m.2a7r6.kq169s m.2a7r7.kqnncw m.2a7r8.kra4g0 m.2a7r9.krwlj4 m.2a7ra.ksj2m8 m.2a7rb.kt5jpc m.2a7rc.kts0sg m.2a7rd.kuehvk m.2a7re.kv0yyo m.2a7rf.kvng1s m.2a7rg.kw9x4w m.2a7rh.kwwe80 m.2a7ri.kxivb4 m.2a7rj.ky5ce8 m.2a7rk.kyrthc m.2a7rl.kzeakg m.2a7rm.l00rnk m.2a7rn.l0n8qo m.2a7ro.l19pts m.2a7rp.l1w6ww m.2a7rq.l2io00 m.2a7rr.l35534 m.2a7rs.l3rm68 m.2a7rt.l4e39c m.2a7ru.l50kcg m.2a7rv.l5n1fk m.2a7rw.l69iio m.2a7rx.l6vzls m.2a7ry.l7igow m.2a7rz.l84xs0 m.2a7s0.l8rev4 m.2a7s1.l9dvy8 m.2a7s2.la0d1c m.2a7s3.lamu4g m.2a7s4.lb9b7k m.2a7s5.lbvsao m.2a7s6.lci9ds m.2a7s7.ld4qgw m.2a7s8.ldr7k0 m.2a7s9.ledon4 m.2a7sa.lf05q8 m.2a7sb.lfmmtc m.2a7sc.lg93wg m.2a7sd.lgvkzk m.2a7se.lhi22o m.2a7sf.li4j5s m.2a7sg.lir08w m.2a7sh.ljdhc0 m.2a7si.ljzyf4 m.2a7sj.lkmfi8 m.2a7sk.ll8wlc m.2a7sl.llvdog m.2a7sm.lmhurk m.2a7sn.ln4buo m.2a7so.lnqsxs m.2a7sp.loda0w m.2a7sq.lozr40 m.2a7sr.lpm874 m.2a7ss.lq8pa8 m.2a7st.lqv6dc m.2a7su.lrhngg m.2a7sv.ls44jk m.2a9ds.lsqlmo m.2a9dt.ltd2ps m.2a9du.ltzjsw m.2a9dv.lum0w0 m.2a9dw.lv8hz4 m.2a9dx.lvuz28 m.2a9dy.lwhg5c m.2a9dz.lx3x8g m.2a9e0.lxqebk m.2a9e1.lycveo m.2a9e2.lyzchs m.2a9e3.lzltkw m.2a9e4.m08ao0 m.2a9e5.m0urr4 m.2a9e6.m1h8u8 m.2a9e7.m23pxc m.2a9e8.m2q70g m.2a9e9.m3co3k m.2a9ea.m3z56o m.2a9eb.m4lm9s m.2a9ec.m583cw m.2a9ed.m5ukg0 m.2a9ee.m6h1j4 m.2a9ef.m73im8 m.2a9eg.m7pzpc m.2a9eh.m8cgsg m.2a9ei.m8yxvk m.2a9ej.m9leyo m.2a9ek.ma7w1s m.2a9el.maud4w m.2a9em.mbgu80 m.2a9en.mc3bb4 m.2a9eo.mcpse8 m.2a9ep.mdc9hc m.2a9eq.mdyqkg m.2a9er.mel7nk m.2a9es.mf7oqo m.2a9et.mfu5ts m.2a9eu.mggmww m.2a9ev.mh3400 m.2a9ew.mhpl34 m.2a9ex.mic268 m.2a9ey.miyj9c m.2a9ez.mjl0cg m.2a9f0.mk7hfk m.2a9f1.mktyio m.2a9f2.mlgfls m.2a9f3.mm2wow m.2a9f4.mmpds0 m.2a9f5.mnbuv4 m.2a9f6.mnyby8 m.2a9f7.mokt1c m.2a9f8.mp7a4g m.2a9f9.mptr7k m.2a9fa.mqg8ao m.2a9fb.mr2pds m.2a9fc.mrp6gw m.2a9fd.msbnk0 m.2a9fe.msy4n4 m.2a9ff.mtklq8 m.2a9fg.mu72tc m.2a9fh.mutjwg m.2a9fi.mvg0zk m.2a9fj.mw2i2o m.2a9fk.mwoz5s m.2a9fl.mxbg8w m.2a9fm.mxxxc0 m.2a9fn.mykef4 m.2a9fo.mz6vi8 m.2a9fp.mztclc m.2a9fq.n0ftog m.2a9fr.n12ark m.2a9fs.n1oruo m.2a9ft.n2b8xs m.2a9fu.n2xq0w m.2a9fv.n3k740 m.2a9fw.n46o74 m.2a9fx.n4t5a8 m.2a9fy.n5fmdc m.2a9fz.n623gg m.2a9g0.n6okjk m.2a9g1.n7b1mo m.2a9g2.n7xips m.2a9g3.n8jzsw m.2a9g4.n96gw0 m.2a9g5.n9sxz4 m.2a9g6.naff28 m.2a9g7.nb1w5c m.2a9g8.nbod8g m.2a9g9.ncaubk m.2a9ga.ncxbeo m.2a9gb.ndjshs m.2a9gc.ne69kw m.2a9gd.nesqo0 m.2a9ge.nff7r4 m.2a9gf.ng1ou8 m.2a9gg.ngo5xc m.2a9gh.nhan0g m.2a9gi.nhx43k m.2a9gj.nijl6o m.2a9gk.nj629s m.2a9gl.njsjcw m.2a9gm.nkf0g0 m.2a9gn.nl1hj4 m.2a9go.nlnym8 m.2a9gp.nmafpc m.2a9gq.nmwwsg m.2a9gr.nnjdvk m.2a9gs.no5uyo m.2a9gt.nosc1s m.2a9gu.npet4w m.2a9gv.nq1a80 m.2a9gw.nqnrb4 m.2a9gx.nra8e8 m.2a9gy.nrwphc m.2a9gz.nsj6kg m.2a9h0.nt5nnk m.2a9h1.nts4qo m.2a9h2.nuelts m.2a9h3.nv12ww m.2a9h4.nvnk00 m.2a9h5.nwa134 m.2a9h6.nwwi68 m.2a9h7.nxiz9c m.2a9h8.ny5gcg m.2a9h9.nyrxfk m.2a9ha.nzeeio m.2a9hb.o00vls m.2a9hc.o0ncow m.2a9hd.o19ts0 m.2a9he.o1wav4 m.2a9hf.o2iry8 m.2a9hg.o3591c m.2a9hh.o3rq4g m.2a9hi.o4e77k m.2a9hj.o50oao m.2a9hk.o5n5ds m.2a9hl.o69mgw m.2a9hm.o6w3k0 m.2a9hn.o7ikn4 m.2a9ho.o851q8 m.2a9hp.o8ritc m.2a9hq.o9dzwg m.2a9hr.oa0gzk m.2a9hs.oamy2o m.2a9ht.ob9f5s m.2a9hu.obvw8w m.2a9hv.ocidc0 m.2a9hw.od4uf4 m.2a9hx.odrbi8 m.2a9hy.oedslc m.2a9hz.of09og m.2a9i0.ofmqrk m.2a9i1.og97uo m.2a9i2.ogvoxs m.2a9i3.ohi60w m.2a9i4.oi4n40 m.2a9i5.oir474 m.2a9i6.ojdla8 m.2a9i7.ok02dc m.2a9i8.okmjgg m.2a9i9.ol90jk m.2a9ia.olvhmo m.2a9ib.omhyps m.2a9ic.on4fsw m.2a9id.onqww0 m.2a9ie.ooddz4 m.2a9if.oozv28 m.2a9ig.opmc5c m.2a9ih.oq8t8g m.2a9ii.oqvabk m.2a9ij.orhreo m.2a9ik.os48hs m.2a9il.osqpkw m.2a9im.otd6o0 m.2a9in.otznr4 m.2a9io.oum4u8 m.2a9ip.ov8lxc m.2a9iq.ovv30g m.2a9ir.owhk3k m.2a9is.ox416o m.2a9it.oxqi9s m.2a9iu.oyczcw m.2a9iv.oyzgg0 m.2a9iw.ozlxj4 m.2a9ix.p08em8 m.2a9iy.p0uvpc m.2a9iz.p1hcsg m.2a9j0.p23tvk m.2a9j1.p2qayo m.2a9j2.p3cs1s m.2a9j3.p3z94w m.2a9j4.p4lq80 m.2a9j5.p587b4 m.2a9j6.p5uoe8 m.2a9j7.p6h5hc m.2a9j8.p73mkg m.2a9j9.p7q3nk m.2a9ja.p8ckqo m.2a9jb.p8z1ts m.2a9jc.p9liww m.2a9jd.pa8000 m.2a9je.pauh34 m.2a9jf.pbgy68 m.2a9jg.pc3f9c m.2a9jh.pcpwcg m.2a9ji.pdcdfk m.2a9jj.pdyuio m.2a9jk.pelbls m.2a9jl.pf7sow m.2a9jm.pfu9s0 m.2a9jn.pggqv4 m.2a9jo.ph37y8 m.2a9jp.phpp1c m.2a9jq.pic64g m.2a9jr.piyn7k m.2a9js.pjl4ao m.2a9jt.pk7lds m.2a9ju.pku2gw m.2a9jv.plgjk0 m.2a9jw.pm30n4 m.2a9jx.pmphq8 m.2a9jy.pnbytc m.2a9jz.pnyfwg m.2a9k0.pokwzk m.2a9k1.pp7e2o m.2a9k2.pptv5s m.2a9k3.pqgc8w m.2a9k4.pr2tc0 m.2a9k5.prpaf4 m.2a9k6.psbri8 m.2a9k7.psy8lc m.2a9k8.ptkpog m.2a9k9.pu76rk m.2a9ka.putnuo m.2a9kb.pvg4xs m.2a9kc.pw2m0w m.2a9kd.pwp340 m.2a9ke.pxbk74 m.2a9kf.pxy1a8 m.2a9kg.pykidc m.2a9kh.pz6zgg m.2a9ki.pztgjk m.2a9kj.q0fxmo m.2a9kk.q12eps m.2a9kl.q1ovsw m.2a9km.q2bcw0 m.2a9kn.q2xtz4 m.2a9ko.q3kb28 m.2a9kp.q46s5c m.2a9kq.q4t98g m.2a9kr.q5fqbk m.2a9ks.q627eo m.2a9kt.q6oohs m.2a9ku.q7b5kw m.2a9kv.q7xmo0 m.2a9kw.q8k3r4 m.2a9kx.q96ku8 m.2a9ky.q9t1xc m.2a9kz.qafj0g m.2a9l0.qb203k m.2a9l1.qboh6o m.2a9l2.qcay9s m.2a9l3.qcxfcw m.2a9l4.qdjwg0 m.2a9l5.qe6dj4 m.2a9l6.qesum8 m.2a9l7.qffbpc m.2a9l8.qg1ssg m.2a9l9.qgo9vk m.2a9la.qhaqyo m.2a9lb.qhx81s m.2a9lc.qijp4w m.2a9ld.qj6680 m.2a9le.qjsnb4 m.2a9lf.qkf4e8 m.2a9lg.ql1lhc m.2a9lh.qlo2kg m.2a9li.qmajnk m.2a9lj.qmx0qo m.2a9lk.qnjhts m.2a9ll.qo5yww m.2a9lm.qosg00 m.2a9ln.qpex34 m.2a9lo.qq1e68 m.2a9lp.qqnv9c m.2a9lq.qraccg m.2a9lr.qrwtfk m.2a9ls.qsjaio m.2a9lt.qt5rls m.2a9lu.qts8ow m.2a9lv.queps0 m.2a9lw.qv16v4 m.2a9lx.qvnny8 m.2a9ly.qwa51c m.2a9lz.qwwm4g m.2a9m0.qxj37k m.2a9m1.qy5kao m.2a9m2.qys1ds m.2a9m3.qzeigw m.2a9m4.r00zk0 m.2a9m5.r0ngn4 m.2a9m6.r19xq8 m.2a9m7.r1wetc m.2a9m8.r2ivwg m.2a9m9.r35czk m.2a9ma.r3ru2o m.2a9mb.r4eb5s m.2a9mc.r50s8w m.2a9md.r5n9c0 m.2a9me.r69qf4 m.2a9mf.r6w7i8 m.2a9mg.r7iolc m.2a9mh.r855og m.2a9mi.r8rmrk m.2a9mj.r9e3uo m.2a9mk.ra0kxs m.2a9ml.ran20w m.2a9mm.rb9j40 m.2a9mn.rbw074 m.2a9mo.rciha8 m.2a9mp.rd4ydc m.2a9mq.rdrfgg m.2a9mr.redwjk m.2a9ms.rf0dmo m.2a9mt.rfmups m.2a9mu.rg9bsw m.2a9mv.rgvsw0 m.2a9mw.rhi9z4 m.2a9mx.ri4r28 m.2a9my.rir85c m.2a9mz.rjdp8g m.2a9n0.rk06bk m.2a9n1.rkmneo m.2a9n2.rl94hs m.2a9n3.rlvlkw m.2a9n4.rmi2o0 m.2a9n5.rn4jr4 m.2a9n6.rnr0u8 m.2a9n7.rodhxc m.2a9n8.rozz0g m.2a9n9.rpmg3k m.2a9na.rq8x6o m.2a9nb.rqve9s m.2a9nc.rrhvcw m.2a9nd.rs4cg0 m.2a9ne.rsqtj4 m.2a9nf.rtdam8 m.2a9ng.rtzrpc m.2a9nh.rum8sg m.2a9ni.rv8pvk m.2a9nj.rvv6yo m.2a9nk.rwho1s m.2a9nl.rx454w m.2a9nm.rxqm80 m.2a9nn.ryd3b4 m.2a9no.ryzke8 m.2a9np.rzm1hc m.2a9nq.s08ikg m.2a9nr.s0uznk m.2a9ns.s1hgqo m.2a9nt.s23xts m.2a9nu.s2qeww m.2a9nv.s3cw00 m.2a9nw.s3zd34 m.2a9nx.s4lu68 m.2a9ny.s58b9c m.2a9nz.s5uscg m.2a9o0.s6h9fk m.2a9o1.s73qio m.2a9o2.s7q7ls m.2a9o3.s8coow m.2a9o4.s8z5s0 m.2a9o5.s9lmv4 m.2a9o6.sa83y8 m.2a9o7.saul1c m.2a9o8.sbh24g m.2a9o9.sc3j7k m.2a9oa.scq0ao m.2a9ob.sdchds m.2a9oc.sdyygw m.2a9od.selfk0 m.2a9oe.sf7wn4 m.2a9of.sfudq8 m.2a9og.sggutc m.2a9oh.sh3bwg m.2a9oi.shpszk m.2a9oj.sica2o m.2a9ok.siyr5s m.2a9ol.sjl88w m.2a9om.sk7pc0 m.2a9on.sku6f4 m.2a9oo.slgni8 m.2a9op.sm34lc m.2a9oq.smplog m.2a9or.snc2rk m.2a9os.snyjuo m.2a9ot.sol0xs m.2a9ou.sp7i0w m.2a9ov.sptz40 m.2a9ow.sqgg74 m.2a9ox.sr2xa8 m.2a9oy.srpedc m.2a9oz.ssbvgg m.2a9p0.ssycjk m.2a9p1.stktmo m.2a9p2.su7aps m.2a9p3.sutrsw m.2a9p4.svg8w0 m.2a9p5.sw2pz4 m.2a9p6.swp728 m.2a9p7.sxbo5c m.2a9p8.sxy58g m.2a9p9.sykmbk m.2a9pa.sz73eo m.2a9pb.sztkhs m.2a9pc.t0g1kw m.2a9pd.t12io0 m.2a9pe.t1ozr4 m.2a9pf.t2bgu8 m.2a9pg.t2xxxc m.2a9ph.t3kf0g m.2a9pi.t46w3k m.2a9pj.t4td6o m.2a9pk.t5fu9s m.2a9pl.t62bcw m.2a9pm.t6osg0 m.2a9pn.t7b9j4 m.2a9po.t7xqm8 m.2a9pp.t8k7pc m.2a9pq.t96osg m.2a9pr.t9t5vk m.2a9ps.tafmyo m.2a9pt.tb241s m.2a9pu.tbol4w m.2a9pv.tcb280 m.2a9pw.tcxjb4 m.2a9px.tdk0e8 m.2a9py.te6hhc m.2a9pz.tesykg m.2a9q0.tfffnk m.2a9q1.tg1wqo m.2a9q2.tgodts m.2a9q3.thauww m.2a9q4.thxc00 m.2a9q5.tijt34 m.2a9q6.tj6a68 m.2a9q7.tjsr9c m.2a9q8.tkf8cg m.2a9q9.tl1pfk m.2a9qa.tlo6io m.2a9qb.tmanls m.2a9qc.tmx4ow m.2a9qd.tnjls0 m.2a9qe.to62v4 m.2a9qf.tosjy8 m.2a9qg.tpf11c m.2a9qh.tq1i4g m.2a9qi.tqnz7k m.2a9qj.tragao m.2a9qk.trwxds m.2a9ql.tsjegw m.2a9qm.tt5vk0 m.2a9qn.ttscn4 m.2a9qo.tuetq8 m.2a9qp.tv1atc m.2a9qq.tvnrwg m.2a9qr.twa8zk m.2a9qs.twwq2o m.2a9qt.txj75s m.2a9qu.ty5o8w m.2a9qv.tys5c0 m.2a9qw.tzemf4 m.2a9qx.u013i8 m.2a9qy.u0nklc m.2a9qz.u1a1og m.2a9r0.u1wirk m.2a9r1.u2izuo m.2a9r2.u35gxs m.2a9r3.u3ry0w m.2a9r4.u4ef40 m.2a9r5.u50w74 m.2a9r6.u5nda8 m.2a9r7.u69udc m.2a9r8.u6wbgg m.2a9r9.u7isjk m.2a9ra.u859mo m.2a9rb.u8rqps m.2a9rc.u9e7sw m.2a9rd.ua0ow0 m.2a9re.uan5z4 m.2a9rf.ub9n28 m.2a9rg.ubw45c m.2a9rh.ucil8g m.2a9ri.ud52bk m.2a9rj.udrjeo m.2a9rk.uee0hs m.2a9rl.uf0hkw m.2a9rm.ufmyo0 m.2a9rn.ug9fr4 m.2a9ro.ugvwu8 m.2a9rp.uhidxc m.2a9rq.ui4v0g m.2a9rr.uirc3k m.2a9rs.ujdt6o m.2a9rt.uk0a9s m.2a9ru.ukmrcw m.2a9rv.ul98g0 m.2a9rw.ulvpj4 m.2a9rx.umi6m8 m.2a9ry.un4npc m.2a9rz.unr4sg m.2a9s0.uodlvk m.2a9s1.up02yo m.2a9s2.upmk1s m.2a9s3.uq914w m.2a9s4.uqvi80 m.2a9s5.urhzb4 m.2a9s6.us4ge8 m.2a9s7.usqxhc m.2a9s8.utdekg m.2a9s9.utzvnk m.2a9sa.uumcqo m.2a9sb.uv8tts m.2a9sc.uvvaww m.2a9sd.uwhs00 m.2a9se.ux4934 m.2a9sf.uxqq68 m.2a9sg.uyd79c m.2a9sh.uyzocg m.2a9si.uzm5fk m.2a9sj.v08mio m.2a9sk.v0v3ls m.2a9sl.v1hkow m.2a9sm.v241s0 m.2a9sn.v2qiv4 m.2a9so.v3czy8 m.2a9sp.v3zh1c m.2a9sq.v4ly4g m.2a9sr.v58f7k m.2a9ss.v5uwao m.2a9st.v6hdds m.2a9su.v73ugw m.2a9sv.v7qbk0 m.2a9sw.v8csn4 m.2a9sx.v8z9q8 m.2a9sy.v9lqtc m.2a9sz.va87wg m.2a9t0.vauozk m.2a9t1.vbh62o m.2a9t2.vc3n5s m.2a9t3.vcq48w m.2a9t4.vdclc0 m.2a9t5.vdz2f4 m.2a9t6.velji8 m.2a9t7.vf80lc m.2a9t8.vfuhog m.2a9t9.vggyrk m.2a9ta.vh3fuo m.2a9tb.vhpwxs m.2a9tc.vice0w m.2a9td.viyv40 m.2a9te.vjlc74 m.2a9tf.vk7ta8 m.2a9tg.vkuadc m.2a9th.vlgrgg m.2a9ti.vm38jk m.2a9tj.vmppmo m.2a9tk.vnc6ps m.2a9tl.vnynsw m.2a9tm.vol4w0 m.2a9tn.vp7lz4 m.2a9to.vpu328 m.2a9tp.vqgk5c m.2a9tq.vr318g m.2a9tr.vrpibk m.2a9ts.vsbzeo m.2a9tt.vsyghs m.2a9tu.vtkxkw m.2a9tv.vu7eo0 m.2a9tw.vutvr4 m.2a9tx.vvgcu8 m.2a9ty.vw2txc m.2a9tz.vwpb0g m.2a9u0.vxbs3k m.2a9u1.vxy96o m.2a9u2.vykq9s m.2a9u3.vz77cw m.2a9u4.vztog0 m.2a9u5.w0g5j4 m.2a9u6.w12mm8 m.2a9u7.w1p3pc m.2a9u8.w2bksg m.2a9u9.w2y1vk m.2a9ua.w3kiyo m.2a9ub.w4701s m.2a9uc.w4th4w m.2a9ud.w5fy80 m.2a9ue.w62fb4 m.2a9uf.w6owe8 m.2a9ug.w7bdhc m.2a9uh.w7xukg m.2a9ui.w8kbnk m.2a9uj.w96sqo m.2a9uk.w9t9ts m.2a9ul.wafqww m.2a9um.wb2800 m.2a9un.wbop34 m.2a9uo.wcb668 m.2a9up.wcxn9c m.2a9uq.wdk4cg m.2a9ur.we6lfk m.2a9us.wet2io m.2a9ut.wffjls m.2a9uu.wg20ow m.2a9uv.wgohs0 m.2a9uw.whayv4 m.2a9ux.whxfy8 m.2a9uy.wijx1c m.2a9uz.wj6e4g m.2a9v0.wjsv7k m.2a9v1.wkfcao m.2a9v2.wl1tds m.2a9v3.wloagw m.2a9v4.wmark0 m.2a9v5.wmx8n4 m.2a9v6.wnjpq8 m.2a9v7.wo66tc m.2a9v8.wosnwg m.2a9v9.wpf4zk m.2a9va.wq1m2o m.2a9vb.wqo35s m.2a9vc.wrak8w m.2a9vd.wrx1c0 m.2a9ve.wsjif4 m.2a9vf.wt5zi8 m.2a9vg.wtsglc m.2a9vh.wuexog m.2a9vi.wv1erk m.2a9vj.wvnvuo m.2a9vk.wwacxs m.2a9vl.wwwu0w m.2a9vm.wxjb40 m.2a9vn.wy5s74 m.2a9vo.wys9a8 m.2a9vp.wzeqdc m.2a9vq.x017gg m.2a9vr.x0nojk m.2a9vs.x1a5mo m.2a9vt.x1wmps m.2a9vu.x2j3sw m.2a9vv.x35kw0 m.2a9vw.x3s1z4 m.2a9vx.x4ej28 m.2a9vy.x5105c m.2a9vz.x5nh8g m.2a9w0.x69ybk m.2a9w1.x6wfeo m.2a9w2.x7iwhs m.2a9w3.x85dkw m.2a9w4.x8ruo0 m.2a9w5.x9ebr4 m.2a9w6.xa0su8 m.2a9w7.xan9xc m.2a9w8.xb9r0g m.2a9w9.xbw83k m.2a9wa.xcip6o m.2a9wb.xd569s m.2a9wc.xdrncw m.2a9wd.xee4g0 m.2a9we.xf0lj4 m.2a9wf.xfn2m8 m.2a9wg.xg9jpc m.2a9wh.xgw0sg m.2a9wi.xhihvk m.2a9wj.xi4yyo m.2a9wk.xirg1s m.2a9wl.xjdx4w m.2a9wm.xk0e80 m.2a9wn.xkmvb4 m.2a9wo.xl9ce8 m.2a9wp.xlvthc m.2a9wq.xmiakg m.2a9wr.xn4rnk m.2a9ws.xnr8qo m.2a9wt.xodpts m.2a9wu.xp06ww m.2a9wv.xpmo00 m.2a9ww.xq9534 m.2a9wx.xqvm68 m.2a9wy.xri39c m.2a9wz.xs4kcg m.2a9x0.xsr1fk m.2a9x1.xtdiio m.2a9x2.xtzzls m.2a9x3.xumgow m.2a9x4.xv8xs0 m.2a9x5.xvvev4 m.2a9x6.xwhvy8 m.2a9x7.xx4d1c m.2a9x8.xxqu4g m.2a9x9.xydb7k m.2a9xa.xyzsao m.2a9xb.xzm9ds m.2a9xc.y08qgw m.2a9xd.y0v7k0 m.2a9xe.y1hon4 m.2a9xf.y245q8 m.2a9xg.y2qmtc m.2a9xh.y3d3wg m.2a9xi.y3zkzk m.2a9xj.y4m22o m.2a9xk.y58j5s m.2a9xl.y5v08w m.2a9xm.y6hhc0 m.2a9xn.y73yf4 m.2a9xo.y7qfi8 m.2a9xp.y8cwlc m.2a9xq.y8zdog m.2a9xr.y9lurk m.2a9xs.ya8buo m.2a9xt.yausxs m.2a9xu.ybha0w m.2a9xv.yc3r40 m.2a9xw.ycq874 m.2a9xx.ydcpa8 m.2a9xy.ydz6dc m.2a9xz.yelngg m.2a9y0.yf84jk m.2a9y1.yfulmo m.2a9y2.ygh2ps m.2a9y3.yh3jsw m.2a9y4.yhq0w0 m.2a9y5.yichz4 m.2a9y6.yiyz28 m.2a9y7.yjlg5c m.2a9y8.yk7x8g m.2a9y9.ykuebk m.2a9ya.ylgveo m.2a9yb.ym3chs m.2a9yc.ymptkw m.2a9yd.yncao0 m.2a9ye.ynyrr4 m.2a9yf.yol8u8 m.2a9yg.yp7pxc m.2a9yh.ypu70g m.2a9yi.yqgo3k m.2a9yj.yr356o m.2a9yk.yrpm9s m.2a9yl.ysc3cw m.2a9ym.ysykg0 m.2a9yn.ytl1j4 m.2a9yo.yu7im8 m.2a9yp.yutzpc m.2a9yq.yvggsg m.2a9yr.yw2xvk m.2a9ys.ywpeyo m.2a9yt.yxbw1s m.2a9yu.yxyd4w m.2a9yv.yyku80 m.2a9yw.yz7bb4 m.2a9yx.yztse8 m.2a9yy.z0g9hc m.2a9yz.z12qkg m.2a9z0.z1p7nk m.2a9z1.z2boqo m.2a9z2.z2y5ts m.2a9z3.z3kmww m.2aahs.z47400 m.2aaht.z4tl34 m.2aahu.z5g268 m.2aahv.z62j9c m.2aahw.z6p0cg m.2aahx.z7bhfk m.2aahy.z7xyio m.2aahz.z8kfls m.2aai0.z96wow m.2aai1.z9tds0 m.2aai2.zafuv4 m.2aai3.zb2by8 m.2aai4.zbot1c m.2aai5.zcba4g m.2aai6.zcxr7k m.2aai7.zdk8ao m.2bnxc.ze6pds m.2bnxd.zet6gw m.2bnxe.zffnk0 m.2bnxf.zg24n4 l.97kg.zgolq8 l.97kh.zhb2tc l.97ko.zi8sg0';
const DBL = [[2,1,0,0],[10,244,1043691918,3794832442],[11,1916,1044740494,3794832442],[8,175,1049286642,2596056906],[9,466,1052821239,2696277390],[10,208,1061506200,1594291860],[6,9,1061828322,3944497965],[4,15,1062232653,3539053052],[5,22,1063281229,3539053052],[11,1873,1069443501,1120127470],[11,1911,1071644672,0],[9,470,1072693247,4160749570],[4,0,1072693248,0],[9,346,1075388923,1413754136],[11,1908,1077276180,2147483648],[9,467,1078765020,442745336],[11,1918,1079751471,3758096384],[10,94,1079784239,3758096384],[9,471,1080459264,0],[9,469,1081507840,0],[11,1917,1083129856,0],[10,210,1083323391,4294967295],[8,60,1083323392,0],[11,1875,1083323392,1],[10,211,1083354111,4294967295],[8,53,1083354112,0],[11,1904,1083354112,1],[7,31,1086856320,0],[6,42,1104006500,4286578688]];
let DT = null;
function dtable() {
  if (DT) return DT; DT = new Map();
  for (const e of EXP.split(' ')) { const [n, b, h] = e.split('.').map(x => parseInt(x, 36)); DT.set(n * 4194304 + b, [1, h, 0, n]); }
  for (const [n, b, h, l] of DBL) DT.set(n * 4194304 + b, [0, h, l, n]);
  return DT;
}
const B8 = new Uint8Array(8), D8 = new DataView(B8.buffer);
class BR {
  constructor(u8) { this.d = u8; this.p = 0; this.n = u8.length * 8; }
  left() { return this.n - this.p; }
  bit() { const p = this.p; if (p >= this.n) throw new PRCError('The PRC data ends too early.', 'corrupt'); this.p = p + 1; return (this.d[p >> 3] >> (7 - (p & 7))) & 1; }
  chr() { let v = 0; for (let i = 0; i < 8; i++) v = (v << 1) | this.bit(); return v; }
  uint() { let r = 0, c = 0; while (this.bit()) { if (c >= 4) fail('The PRC data is not valid (number too long).', 'corrupt'); r += this.chr() * Math.pow(256, c++); } return r; }
  int() { let r = 0, c = 0; while (this.bit()) { if (c >= 4) fail('The PRC data is not valid (number too long).', 'corrupt'); r |= this.chr() << (8 * c++); } if (c === 0 || c === 4) return r | 0; const sh = (4 - c) * 8; return (r << sh) >> sh; }
  str() { if (!this.bit()) return ''; const n = this.uint(); if (n * 8 > this.left()) fail('The PRC data is not valid (text too long).', 'corrupt'); const a = new Uint8Array(n); for (let i = 0; i < n; i++) a[i] = this.chr(); try { return new TextDecoder('utf-8').decode(a); } catch (e) { let s = ''; for (const x of a) s += String.fromCharCode(x); return s; } }
  dbl() {
    const T = dtable(); let code = 0, e = null, nb = 0;
    for (let i = 1; i <= 22; i++) { code = (code << 1) | this.bit(); e = T.get(i * 4194304 + code); if (e) { nb = i; break; } }
    if (!e) fail('The PRC data is not valid (number code).', 'corrupt');
    D8.setUint32(0, e[2], true); D8.setUint32(4, e[1], true);
    if (e[0] === 0 && nb === 2 && code === 1) return 0;
    const neg = this.bit(); if (neg) B8[7] |= 0x80; else B8[7] &= 0x7f;
    if (e[0] === 0) return D8.getFloat64(0, true);
    if (!this.bit()) return D8.getFloat64(0, true);
    let b4 = 0; for (let i = 0; i < 4; i++) b4 = (b4 << 1) | this.bit();
    B8[6] |= b4;
    let cur = 5, last = 0;
    for (; cur >= last; cur--) {
      if (this.bit()) B8[cur] = this.chr();
      else {
        const off = (this.bit() << 2) | (this.bit() << 1) | this.bit();
        if (off === 0) { const pb = B8[cur + 1]; for (; cur >= last; cur--) B8[cur] = pb; break; }
        else if (off === 6) { const pb = B8[cur + 1]; last++; for (; cur >= last; cur--) B8[cur] = pb; B8[cur] = this.chr(); break; }
        else { if (cur + off > 7) fail('The PRC data is not valid (number code).', 'corrupt'); B8[cur] = B8[cur + off]; }
      }
    }
    return D8.getFloat64(0, true);
  }
  ubits(n) { let v = 0; for (let i = 0; i < n; i++) v = v * 2 + this.bit(); return v; }
  sbits(n) { const neg = this.bit(); const v = this.ubits(n - 1); return neg ? -v : v; }
  skipBits(n) { if (n > this.left()) fail('The PRC data ends too early.', 'corrupt'); this.p += n; }
}

/* --------------------------------------------------------------- container */
function readContainer(u8) {
  if (u8.length < 64 || u8[0] !== 0x50 || u8[1] !== 0x52 || u8[2] !== 0x43) fail('This is not a PRC file.', 'notprc');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.length); let p = 3;
  const rd = () => { if (p + 4 > u8.length) fail('The PRC file is cut off.', 'corrupt'); const v = dv.getUint32(p, true); p += 4; return v; };
  const verRead = rd(), verAuth = rd(); p += 32;
  const nfs = rd(); if (nfs < 1 || nfs > 64) fail('The PRC file header is not valid.', 'corrupt');
  const fss = [];
  for (let i = 0; i < nfs; i++) {
    p += 16; rd(); const no = rd(); if (no < 6 || no > 64) fail('The PRC file header is not valid.', 'corrupt');
    const offs = []; for (let k = 0; k < no; k++) offs.push(rd()); fss.push(offs);
  }
  return { verRead, verAuth, fss };
}
function section(u8, off) { if (off >= u8.length) fail('The PRC file is cut off.', 'corrupt'); return new BR(inflate(u8, off)); }

/* --------------------------------------------------------- shared structures */
const T = { GLOBALS: 303, TREE: 304, TESSEL: 305, GEOM: 306, FSDATA: 302, PO: 310, PART: 311, CART: 202, GENT: 207, STYLE: 701, MAT: 702, PIC: 703, TEXAPP: 711, TEXDEF: 712, LINEPAT: 721, SDP: 741, CAM: 742, VIEW: 501,
  RI_BREP: 232, RI_CURVE: 233, RI_DIR: 234, RI_PLANE: 235, RI_POINTSET: 236, RI_POLYBREP: 237, RI_POLYWIRE: 238, RI_SET: 239, RI_CS: 240, TESS3D: 172, TESSC: 173, TESSW: 175, TESSM: 176,
  CTX: 141, FACE: 149, SHELL: 150, CONNEX: 151, BREP: 154, SWB: 153, WEDGE: 145, LOOP: 148, COEDGE: 147, EDGE: 146, UVERT: 144,
  C_NURBS: 13, C_CIRCLE: 14, C_LINE: 22, C_POLY: 25, S_NURBS: 80, S_CONE: 81, S_CYL: 82, S_PLANE: 86, S_SPHERE: 88, S_TORUS: 92 };
const NAMES = { 143: 'multiple vertices', 142: 'topology items', 155: 'compressed wire bodies', 156: 'compressed B-rep data', 157: 'wire bodies', 15: 'composite curves', 16: 'curves on surfaces', 17: 'ellipses', 18: 'equation curves', 19: 'helices', 20: 'hyperbolas', 21: 'intersection curves', 23: 'offset curves', 24: 'parabolas', 26: 'transformed curves', 77: 'blend surfaces', 78: 'blend surfaces', 79: 'blend surfaces', 94: 'blend surfaces', 83: 'cylindrical surfaces', 84: 'offset surfaces', 85: 'pipe surfaces', 87: 'ruled surfaces', 89: 'surfaces of revolution', 90: 'extruded surfaces', 91: 'surfaces from curves', 93: 'transformed surfaces' };

function ctx(br) { return { br, name: '', layer: -1, style: -1, beh: 1 }; }
function code(c, want, what) { const v = c.br.uint(); if (v !== want) fail('The PRC data is not valid (' + what + ' header ' + v + ' instead of ' + want + ').', 'corrupt'); }
function head(c, want, what) { if (c.br.uint() !== 0) fail('This PRC file uses extra data schemas, which are not supported.', 'unsupported'); code(c, want, what); }
function count(c, per) { const n = c.br.uint(); if (n * (per || 1) > c.br.left()) fail('The PRC data is not valid (impossible item count).', 'corrupt'); return n; }
function attrs(br) {
  const n = br.uint(); if (n > 100000) fail('The PRC data is not valid (attributes).', 'corrupt');
  for (let i = 0; i < n; i++) {
    br.uint(); if (br.bit()) br.uint(); else br.str();
    const k = br.uint(); if (k > 100000) fail('The PRC data is not valid (attributes).', 'corrupt');
    for (let a = 0; a < k; a++) {
      if (br.bit()) br.uint(); else br.str();
      const t = br.uint();
      if (t === 1) br.int(); else if (t === 2) br.dbl(); else if (t === 3) br.uint(); else if (t === 4) br.str(); else if (t !== 0) fail('The PRC data is not valid (attribute type).', 'corrupt');
    }
  }
}
function name(c) { if (!c.br.bit()) c.name = c.br.str(); return c.name; }
function base(c, elig) { attrs(c.br); const nm = name(c); if (elig) { c.br.uint(); c.br.uint(); c.br.uint(); } return nm; }
function userData(br) { br.skipBits(br.uint()); }
function graphics(c) {
  const br = c.br;
  if (!br.bit()) { c.layer = br.uint() - 1; c.style = br.uint() - 1; const a = br.chr(), b = br.chr(); c.beh = a | (b << 8); }
  return c.style;
}
function vec3(br) { return [br.dbl(), br.dbl(), br.dbl()]; }
function vec2(br) { return [br.dbl(), br.dbl()]; }
function mat4(o, X, Y, Z, sx, sy, sz) { return [X[0] * sx, X[1] * sx, X[2] * sx, 0, Y[0] * sy, Y[1] * sy, Y[2] * sy, 0, Z[0] * sz, Z[1] * sz, Z[2] * sz, 0, o[0], o[1], o[2], 1]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function norm3(a) { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-300 ? [a[0] / l, a[1] / l, a[2] / l] : [a[0], a[1], a[2]]; }
function mmul(a, b) { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; }
const IDM = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
// transformation stored with a type code (location of an occurrence, coordinate system)
function typedTransform(c) {
  const br = c.br, t = br.uint();
  if (t === T.GENT) { const m = []; for (let i = 0; i < 16; i++) m.push(br.dbl()); return m; }
  if (t !== T.CART) fail('The PRC data is not valid (transformation type ' + t + ').', 'corrupt');
  const beh = br.chr(); let o = [0, 0, 0], X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1], sx = 1, sy = 1, sz = 1;
  if (beh & 1) o = vec3(br);
  if (beh & 32) { X = vec3(br); Y = vec3(br); Z = vec3(br); }
  else if (beh & 2) { X = norm3(vec3(br)); Y = norm3(vec3(br)); Z = cross(X, Y); if (beh & 4) Z = [-Z[0], -Z[1], -Z[2]]; }
  if (beh & 16) { const s = vec3(br); sx = s[0]; sy = s[1]; sz = s[2]; }
  else if (beh & 8) { sx = sy = sz = br.dbl(); }
  if (beh & 64) throw new Stop('projective transformations');
  return mat4(o, X, Y, Z, sx, sy, sz);
}
// transformation of a curve or surface (flag, then behaviour)
function plainTransform(br, is3d) {
  if (!br.bit()) return null;
  const beh = br.chr(); let o = [0, 0, 0], X = [1, 0, 0], Y = [0, 1, 0], s = 1;
  if (is3d === false) { if (beh & 1) { const v = vec2(br); o = [v[0], v[1], 0]; } if (beh & 2) { const a = vec2(br), b = vec2(br); X = [a[0], a[1], 0]; Y = [b[0], b[1], 0]; } if (beh & 8) s = br.dbl(); return mat4(o, X, Y, [0, 0, 1], s, s, s); }
  if (beh & 1) o = vec3(br);
  if (beh & 2) { X = norm3(vec3(br)); Y = norm3(vec3(br)); }
  if (beh & 8) s = br.dbl();
  let Z = cross(X, Y); if (beh & 4) Z = [-Z[0], -Z[1], -Z[2]];
  return mat4(o, X, Y, Z, s, s, s);
}

/* ------------------------------------------------------------------ globals */
function readGlobals(br) {
  const c = ctx(br), G_ = { colours: [], materials: [], styles: [], partial: '', csys: [] };
  head(c, T.GLOBALS, 'globals'); base(c, false);
  const nref = count(c); for (let i = 0; i < nref; i++) { br.uint(); br.uint(); br.uint(); br.uint(); }
  br.dbl(); br.dbl(); br.str();
  const nf = count(c); for (let i = 0; i < nf; i++) { br.str(); br.uint(); const k = count(c); for (let a = 0; a < k; a++) { br.uint(); br.chr(); } }
  const ncol = count(c, 3); for (let i = 0; i < ncol; i++) G_.colours.push([br.dbl(), br.dbl(), br.dbl()]);
  const npic = count(c); for (let i = 0; i < npic; i++) { br.uint(); base(c, false); br.int(); br.uint(); br.uint(); br.uint(); }
  const ntex = count(c);
  if (ntex) { G_.partial = 'texture definitions'; return G_; }
  const nmat = count(c);
  for (let i = 0; i < nmat; i++) {
    const t = br.uint();
    if (t === T.MAT) { base(c, true); const a = br.uint() - 1, d = br.uint() - 1, e = br.uint() - 1, s = br.uint() - 1, sh = br.dbl(), aa = br.dbl(), da = br.dbl(), ea = br.dbl(), sa = br.dbl(); G_.materials.push({ a, d, e, s, sh, aa, da, ea, sa }); }
    else if (t === T.TEXAPP) { base(c, true); br.uint(); br.uint(); br.uint(); br.uint(); G_.materials.push(null); }
    else fail('The PRC data is not valid (material type ' + t + ').', 'corrupt');
  }
  const nlp = count(c); for (let i = 0; i < nlp; i++) { code(c, T.LINEPAT, 'line pattern'); base(c, true); const k = count(c); for (let a = 0; a < k; a++) br.dbl(); br.dbl(); br.bit(); }
  const nst = count(c);
  for (let i = 0; i < nst; i++) {
    code(c, T.STYLE, 'style'); base(c, true);
    br.dbl(); br.bit(); br.uint(); const isMat = br.bit(), ci = br.uint() - 1; let alpha = 1;
    if (br.bit()) alpha = br.chr() / 255;
    if (br.bit()) br.chr(); if (br.bit()) br.chr(); if (br.bit()) br.chr();
    G_.styles.push({ isMat, ci, alpha });
  }
  const nfp = count(c);
  if (nfp) { G_.nofill = nfp; return G_; }
  const ncs = count(c);
  for (let i = 0; i < ncs; i++) {
    try {
      const t = br.uint(); if (t !== T.RI_CS) throw new Stop('coordinate systems');
      base(c, true); graphics(c); br.uint(); br.uint();
      G_.csys.push(typedTransform(c)); userData(br);
    } catch (e) { if (e instanceof Stop) { G_.csysBad = true; break; } throw e; }
  }
  return G_;
}
function styleColour(G_, idx) {
  if (!G_ || idx < 0 || idx >= G_.styles.length) return null;
  const s = G_.styles[idx]; let rgb = null, alpha = s.alpha, mat = null;
  const col = k => { const i = Math.floor(k / 3); return k >= 0 && G_.colours[i] ? G_.colours[i] : null; };
  if (s.isMat) {
    const m = G_.materials[s.ci]; if (!m) return null;
    rgb = col(m.d); const amb = col(m.a), em = col(m.e), sp = col(m.s);
    if (!rgb) rgb = amb; if (!rgb) return null;
    alpha = Math.min(alpha, m.da); mat = { ambient: amb || rgb, emissive: em || [0, 0, 0], specular: sp || [0, 0, 0], shininess: m.sh };
  } else rgb = col(s.ci);
  if (!rgb) return null;
  return { rgb, alpha, mat };
}

/* --------------------------------------------------------------------- tree */
function ri(c, G_, out) {
  const br = c.br, t = br.uint();
  const content = () => { base(c, true); const st = graphics(c); const cs = br.uint() - 1, ts = br.uint() - 1; return { type: t, style: st, cs, tess: ts, name: c.name }; };
  switch (t) {
    case T.RI_POLYBREP: { const r = content(); br.bit(); userData(br); return r; }
    case T.RI_BREP: { const r = content(); if (br.bit()) { r.ctx = br.uint() - 1; r.body = br.uint() - 1; } br.bit(); userData(br); return r; }
    case T.RI_CURVE: { const r = content(); if (br.bit()) { br.uint(); br.uint(); } userData(br); r.wire = true; return r; }
    case T.RI_POLYWIRE: { const r = content(); userData(br); r.wire = true; return r; }
    case T.RI_POINTSET: { const r = content(); const n = count(c, 3); for (let i = 0; i < n; i++) vec3(br); userData(br); r.points = true; return r; }
    case T.RI_SET: { const r = content(); const n = count(c); r.kids = []; for (let i = 0; i < n; i++) r.kids.push(ri(c, G_)); userData(br); return r; }
    default: throw new Stop('representation items of type ' + t + (t === T.RI_CS || t === T.RI_PLANE || t === T.RI_DIR ? ' (planes, directions, coordinate systems)' : ''));
  }
}
function readTree(br, G_, notes) {
  const c = ctx(br), TR = { parts: [], pos: [], partial: '' };
  code(c, T.TREE, 'tree'); base(c, false);
  const np = count(c);
  for (let i = 0; i < np; i++) {
    code(c, T.PART, 'part'); base(c, true); const st = graphics(c);
    for (let k = 0; k < 6; k++) br.dbl();
    const n = count(c); const items = []; for (let k = 0; k < n; k++) items.push(ri(c, G_));
    for (let k = 0; k < 4; k++) if (br.uint()) throw new Stop('annotations and markups');
    if (br.uint()) throw new Stop('saved views in parts');
    userData(br);
    TR.parts.push({ name: c.name, style: st, items });
  }
  const npo = count(c);
  for (let i = 0; i < npo; i++) {
    const po = { sons: [], loc: null, part: -1, proto: -1, style: -1, name: '', foreign: false };
    TR.pos.push(po);
    try {
      code(c, T.PO, 'product occurrence'); base(c, true); po.style = graphics(c); po.name = c.name;
      po.part = br.uint() - 1; po.proto = br.uint() - 1;
      if (po.proto >= 0) { if (!br.bit()) { br.uint(); br.uint(); br.uint(); br.uint(); po.foreign = true; } }
      const ex = br.uint() - 1; if (ex >= 0) { if (!br.bit()) { br.uint(); br.uint(); br.uint(); br.uint(); } }
      const ns = count(c); for (let k = 0; k < ns; k++) po.sons.push(br.uint());
      br.chr(); br.bit(); br.dbl(); br.chr(); br.int();
      if (br.bit()) po.loc = typedTransform(c);
      po.done = true;
      if (br.uint()) throw new Stop('references');
      for (let k = 0; k < 4; k++) if (br.uint()) throw new Stop('annotations and markups');
      if (br.uint()) throw new Stop('saved views');
      if (br.bit()) throw new Stop('entity filters');
      if (br.uint()) throw new Stop('display filters');
      const nsd = br.uint(); if (nsd) throw new Stop('scene display settings');
      userData(br);
    } catch (e) {
      if (!(e instanceof Stop || e instanceof PRCError) || !po.done) throw e;
      TR.partial = e.what || e.message; break;   // the occurrence itself was read; what follows it was not
    }
  }
  return TR;
}

/* ------------------------------------------------------------- tessellation */
function readTess(br) {
  const c = ctx(br), list = [];
  code(c, T.TESSEL, 'tessellation'); base(c, false);
  const n = count(c);
  for (let i = 0; i < n; i++) {
    const t = br.uint();
    try {
      if (t === T.TESS3D) list.push(tess3d(c));
      else if (t === T.TESSW) { tessBase(c); const k = count(c); for (let a = 0; a < k; a++) br.uint(); if (br.bit()) throw new Stop('coloured lines'); list.push({ wire: true }); }
      else if (t === T.TESSC) throw new Stop('compressed meshes (highly compressed tessellation)');
      else throw new Stop('tessellation data of type ' + t);
    } catch (e) { if (e instanceof Stop) { list.stopAt = list.length; list.stopWhat = e.what; break; } throw e; }
  }
  return list;
}
function tessBase(c) { const br = c.br; br.bit(); const n = count(c, 2); const a = new Float64Array(n); for (let i = 0; i < n; i++) a[i] = br.dbl(); return a; }
function tess3d(c) {
  const br = c.br, coords = tessBase(c);
  br.bit(); br.bit();
  const recalc = br.bit(); let crease = 0;
  if (recalc) { br.chr(); crease = br.dbl(); }
  const nn = count(c, 2), normals = new Float64Array(nn); for (let i = 0; i < nn; i++) normals[i] = br.dbl();
  const nw = count(c); for (let i = 0; i < nw; i++) br.uint();
  const nt = count(c), tri = new Uint32Array(nt); for (let i = 0; i < nt; i++) tri[i] = br.uint();
  const nf = count(c), faces = [];
  for (let f = 0; f < nf; f++) {
    code(c, 174, 'mesh face');
    const nla = count(c), la = []; for (let i = 0; i < nla; i++) la.push(br.uint() - 1);
    const startWire = br.uint(), nsw = count(c), sw = []; for (let i = 0; i < nsw; i++) sw.push(br.uint());
    const used = br.uint(), start = br.uint(), nst = count(c), sizes = []; for (let i = 0; i < nst; i++) sizes.push(br.uint());
    const ntc = br.uint();
    if (br.bit()) throw new Stop('vertex colours in meshes');
    if (nla) br.uint();
    faces.push({ la, nsw: sw.length, used, start, sizes, ntc });
  }
  const ntx = count(c, 2); for (let i = 0; i < ntx; i++) br.dbl();
  return { coords, normals, recalc, crease, tri, faces, hasTex: ntx > 0 };
}

/* ------------------------------------------------------------ mesh builder */
class Buf { constructor(C) { this.C = C; this.a = new C(1024); this.n = 0; } push(v) { if (this.n === this.a.length) { const b = new this.C(this.n * 2); b.set(this.a); this.a = b; } this.a[this.n++] = v; } out() { return this.a.subarray(0, this.n); } }
class Mesh {
  constructor() { this.pos = []; this.nor = []; this.nP = 0; this.nN = 0; this.fp = new Buf(Uint32Array); this.fn = new Buf(Int32Array); this.sty = new Buf(Int32Array); this.crease = []; this.texNote = false; }
  addPoints(arr) { const o = this.nP; this.pos.push(arr); this.nP += arr.length / 3; return o; }
  addNormals(arr) { const o = this.nN; this.nor.push(arr); this.nN += arr.length / 3; return o; }
  tri(a, b, c, na, nb, nc, s) { this.fp.push(a); this.fp.push(b); this.fp.push(c); this.fn.push(na); this.fn.push(nb); this.fn.push(nc); this.sty.push(s); }
  get nF() { return this.sty.n; }
}
const POWS = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768];
function addTess(M, t, baseStyle) {
  const po = M.addPoints(t.coords), nPts = t.coords.length / 3;
  const hasN = !t.recalc && t.normals.length > 0, no = hasN ? M.addNormals(t.normals) : 0, nNor = t.normals.length / 3;
  const tri = t.tri, order = t.faces.map((f, i) => [f.start, i]).sort((a, b) => a[0] - b[0]), endOf = new Map();
  for (let i = 0; i < order.length; i++) endOf.set(order[i][1], i + 1 < order.length ? order[i + 1][0] : tri.length);
  if (!t.faces.length) fail('This PRC mesh has no surfaces.', 'corrupt');
  if (t.recalc && t.crease > 0) M.crease.push(t.crease);
  const bad = () => fail('A mesh in the PRC file uses a layout that could not be read safely, so it was not converted.', 'corrupt');
  t.faces.forEach((f, fi) => {
    let pos = f.start; const end = endOf.get(fi);
    if (end > tri.length || pos > end) bad();
    const bits = []; for (let k = 0; k < 16; k++) if (f.used & POWS[k]) bits.push(k);
    if (bits.length !== f.sizes.length) bad();
    bits.forEach((bit, gi) => {
      const kind = bit & 3, one = (bit >= 4 && bit < 8) || bit >= 12, textured = bit >= 8;
      // layout of the flags: 0-3 plain, 4-7 one normal, 8-11 textured, 12-15 one normal + textured
      const prim = bit % 4;                // 0 polyface, 1 triangles, 2 fans, 3 stripes
      const oneN = (bit >> 2) === 1 || (bit >> 2) === 3;
      const nt = textured ? Math.max(1, f.ntc) : 0;
      let style = -1;
      if (f.la.length) { const k = f.nsw + gi; style = f.la[Math.min(k, f.la.length - 1)]; }
      if (style < 0) style = baseStyle;
      const rv = (single) => {
        let ni = -1;
        if (hasN && !single) { if (pos >= end) bad(); const v = tri[pos++]; if (v % 3 || v / 3 >= nNor) bad(); ni = no + v / 3; }
        pos += nt; if (pos >= end) bad();
        const v = tri[pos++]; if (v % 3 || v / 3 >= nPts) bad();
        return [po + v / 3, ni];
      };
      const rn = () => { if (pos >= end) bad(); const v = tri[pos++]; if (v % 3 || v / 3 >= nNor) bad(); return no + v / 3; };
      if (prim === 0) throw new Stop('meshes stored as polyfaces');
      for (let k = 0; k < f.sizes[gi]; k++) {
        if (prim === 1) {
          let sn = -1; if (hasN && oneN) sn = rn();
          const a = rv(hasN && oneN), b = rv(hasN && oneN), d = rv(hasN && oneN);
          if (oneN && hasN) { a[1] = b[1] = d[1] = sn; }
          M.tri(a[0], b[0], d[0], a[1], b[1], d[1], style);
        } else {
          if (pos >= end) bad();
          const w = tri[pos++], n = w & 0x3fffffff, single = oneN || (w & 0x40000000) !== 0;
          if (n < 3 || n > 100000000) bad();
          let sn = -1; if (hasN && single) sn = rn();
          const vs = []; for (let q = 0; q < n; q++) { const v = rv(hasN && single); if (hasN && single) v[1] = sn; vs.push(v); }
          for (let q = 0; q + 2 < n; q++) {
            if (prim === 2) M.tri(vs[0][0], vs[q + 1][0], vs[q + 2][0], vs[0][1], vs[q + 1][1], vs[q + 2][1], style);
            else if (q & 1) M.tri(vs[q + 1][0], vs[q][0], vs[q + 2][0], vs[q + 1][1], vs[q][1], vs[q + 2][1], style);
            else M.tri(vs[q][0], vs[q + 1][0], vs[q + 2][0], vs[q][1], vs[q + 1][1], vs[q + 2][1], style);
          }
        }
      }
    });
    if (pos !== end) bad();
  });
  if (t.hasTex) M.texNote = true;
}

// smoothed normals for triangles that have none (PRC asks the viewer to compute them)
function fillNormals(M, flatFallback) {
  const nF = M.nF, fp = M.fp.out(), fn = M.fn.out();
  let need = 0; for (let i = 0; i < nF * 3; i++) if (fn[i] < 0) { need = 1; break; }
  if (!need) return;
  const pos = new Float32Array(M.nP * 3); let o = 0; for (const a of M.pos) { pos.set(a, o); o += a.length; }
  const tn = new Float32Array(nF * 3), cnt = new Uint32Array(M.nP + 1);
  for (let f = 0; f < nF; f++) {
    const a = fp[f * 3] * 3, b = fp[f * 3 + 1] * 3, c = fp[f * 3 + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    tn[f * 3] = uy * vz - uz * vy; tn[f * 3 + 1] = uz * vx - ux * vz; tn[f * 3 + 2] = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) cnt[fp[f * 3 + k] + 1]++;
  }
  for (let i = 0; i < M.nP; i++) cnt[i + 1] += cnt[i];
  const adj = new Uint32Array(nF * 3), fill = cnt.slice(0, M.nP);
  for (let f = 0; f < nF; f++) for (let k = 0; k < 3; k++) adj[fill[fp[f * 3 + k]]++] = f;
  const crease = M.crease.length ? Math.min(...M.crease) : 0, cosC = Math.cos(Math.min(crease, 3.1)), smooth = crease > 0;
  const out = []; let nn = 0; const fn2 = Int32Array.from(fn);
  const unit = (x, y, z) => { const l = Math.hypot(x, y, z); return l > 0 ? [x / l, y / l, z / l] : [0, 0, 1]; };
  const cache = new Map();
  for (let f = 0; f < nF; f++) for (let k = 0; k < 3; k++) {
    const ci = f * 3 + k; if (fn[ci] >= 0) continue;
    const p = fp[ci], u = unit(tn[f * 3], tn[f * 3 + 1], tn[f * 3 + 2]);
    let sx = tn[f * 3], sy = tn[f * 3 + 1], sz = tn[f * 3 + 2];
    if (smooth) {
      sx = sy = sz = 0;
      for (let q = cnt[p]; q < cnt[p + 1]; q++) { const g = adj[q], w = unit(tn[g * 3], tn[g * 3 + 1], tn[g * 3 + 2]); if (u[0] * w[0] + u[1] * w[1] + u[2] * w[2] >= cosC) { sx += tn[g * 3]; sy += tn[g * 3 + 1]; sz += tn[g * 3 + 2]; } }
    }
    const n = unit(sx, sy, sz), key = p + ':' + Math.round(n[0] * 2000) + ',' + Math.round(n[1] * 2000) + ',' + Math.round(n[2] * 2000);
    let id = cache.get(key); if (id === undefined) { id = M.nN + nn++; out.push(n[0], n[1], n[2]); cache.set(key, id); }
    fn2[ci] = id;
  }
  M.nor.push(Float32Array.from(out)); M.nN += nn; M.fn = { out: () => fn2, n: fn2.length };
}

/* ----------------------------------------------------------------- geometry */
function topoBase(c) { const br = c.br; if (br.bit()) { attrs(br); name(c); br.uint(); } }
function exts1(br) { return [br.dbl(), br.dbl()]; }
function readObject(c, depth) {
  const br = c.br;
  if (depth > 64) fail('The PRC data is not valid (nesting).', 'corrupt');
  if (br.bit()) { const idx = br.uint(); return { stored: idx }; }
  const t = br.uint();
  const o = { t };
  switch (t) {
    case 0: return null;
    case T.CONNEX: topoBase(c); { const n = count(c); o.shells = []; for (let i = 0; i < n; i++) o.shells.push(readObject(c, depth + 1)); } return o;
    case T.SHELL: topoBase(c); br.bit(); { const n = count(c); o.faces = []; for (let i = 0; i < n; i++) { const f = readObject(c, depth + 1); const ori = br.chr(); if (f) f.ori = ori; o.faces.push(f); } } return o;
    case T.FACE: {
      topoBase(c); o.surf = readObject(c, depth + 1);
      if (br.bit()) o.trim = [vec2(br), vec2(br)];
      if (br.bit()) br.dbl();
      o.loops = br.uint(); br.int();
      for (let i = 0; i < o.loops; i++) readObject(c, depth + 1);
      return o;
    }
    case T.LOOP: topoBase(c); br.chr(); { const n = count(c); for (let i = 0; i < n; i++) { readObject(c, depth + 1); br.uint(); } } return o;
    case T.COEDGE: topoBase(c); readObject(c, depth + 1); readObject(c, depth + 1); br.chr(); br.chr(); return o;
    case T.EDGE: wireEdge(c, depth); readObject(c, depth + 1); readObject(c, depth + 1); if (br.bit()) br.dbl(); return o;
    case T.UVERT: topoBase(c); vec3(br); if (br.bit()) br.dbl(); return o;
    case T.WEDGE: wireEdge(c, depth); return o;
    case T.C_LINE: { const is3 = curveHead(c); o.tr = plainTransform(br, is3); exts1(br); br.dbl(); br.dbl(); return o; }
    case T.C_CIRCLE: { const is3 = curveHead(c); o.tr = plainTransform(br, is3); exts1(br); br.dbl(); br.dbl(); br.dbl(); return o; }
    case T.C_POLY: { const is3 = curveHead(c); o.tr = plainTransform(br, is3); exts1(br); br.dbl(); br.dbl(); const n = count(c, 4); for (let i = 0; i < n; i++) { if (is3) vec3(br); else vec2(br); } return o; }
    case T.C_NURBS: {
      const is3 = curveHead(c), rat = br.bit(); br.uint(); const ncp = br.uint() + 1, nk = br.uint() + 1;
      if ((ncp + nk) * 8 > br.left()) fail('The PRC data is not valid (curve size).', 'corrupt');
      for (let i = 0; i < ncp; i++) { br.dbl(); br.dbl(); if (is3) br.dbl(); if (rat) br.dbl(); }
      for (let i = 0; i < nk; i++) br.dbl(); br.uint(); br.uint(); return o;
    }
    case T.S_NURBS: {
      surfHead(c); const rat = br.bit(), du = br.uint(), dv = br.uint(), nu = br.uint() + 1, nv = br.uint() + 1, ku = br.uint() + 1, kv = br.uint() + 1;
      if ((nu * nv + ku + kv) * 4 > br.left()) fail('The PRC data is not valid (surface size).', 'corrupt');
      const cp = new Float64Array(nu * nv * 4);
      for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const q = (i * nv + j) * 4; cp[q] = br.dbl(); cp[q + 1] = br.dbl(); cp[q + 2] = br.dbl(); cp[q + 3] = rat ? br.dbl() : 1; }
      const U = new Float64Array(ku), V = new Float64Array(kv); for (let i = 0; i < ku; i++) U[i] = br.dbl(); for (let i = 0; i < kv; i++) V[i] = br.dbl();
      br.uint(); br.uint();
      if (ku !== nu + du + 1 || kv !== nv + dv + 1) fail('A surface in the PRC file has inconsistent knots.', 'corrupt');
      Object.assign(o, { rat, du, dv, nu, nv, cp, U, V }); return o;
    }
    case T.S_PLANE: case T.S_CYL: case T.S_CONE: case T.S_SPHERE: case T.S_TORUS: {
      surfHead(c); o.tr = plainTransform(br, true);
      o.swap = br.bit(); o.dom = [vec2(br), vec2(br)]; o.ua = br.dbl(); o.va = br.dbl(); o.ub = br.dbl(); o.vb = br.dbl();
      if (t === T.S_CYL || t === T.S_SPHERE) o.r = br.dbl(); else if (t === T.S_CONE) { o.r = br.dbl(); o.ang = br.dbl(); } else if (t === T.S_TORUS) { o.r = br.dbl(); o.r2 = br.dbl(); }
      return o;
    }
    default: throw new Stop(NAMES[t] || 'geometry of type ' + t);
  }
}
function wireEdge(c, depth) { topoBase(c); readObject(c, depth + 1); if (c.br.bit()) exts1(c.br); }
function geomBase(c) { const br = c.br; if (br.bit()) { attrs(br); name(c); br.uint(); } }
function curveHead(c) { geomBase(c); c.br.uint(); return c.br.bit(); }
function surfHead(c) { geomBase(c); c.br.uint(); }

// compressed B-rep (type 156). Only the form written by Asymptote is read: each face is one Bezier patch.
function readCompressed(c) {
  const br = c.br; topoBase(c); br.chr();
  const tol = br.dbl(), ntol = 0.2 * tol;
  if (!(tol > 0) || !isFinite(tol)) fail('A compressed surface in the PRC file is not valid.', 'corrupt');
  const nb = br.ubits(5), refBits = br.ubits(nb);
  if (refBits > 32) fail('A compressed surface in the PRC file is not valid.', 'corrupt');
  const nvi = br.ubits(refBits), nei = br.ubits(refBits);
  if (nvi || nei) throw new Stop('compressed B-rep surfaces with isoparametric edges');
  if (!br.bit()) throw new Stop('compressed B-rep with several shells');
  let nf = 1; if (!br.bit()) { const k = br.ubits(5); nf = br.ubits(k); }
  if (nf < 1 || nf > 5000000) fail('A compressed surface in the PRC file is not valid.', 'corrupt');
  const faces = [];
  for (let f = 0; f < nf; f++) {
    if (br.bit()) throw new Stop('compressed curves');
    if (br.ubits(4) !== 13) throw new Stop('compressed analytic or trimmed surfaces');
    br.bit(); if (br.bit()) throw new Stop('compressed trimmed surfaces');
    const du = br.ubits(5), dv = br.ubits(5);
    if (du < 1 || dv < 1) fail('A compressed surface in the PRC file is not valid.', 'corrupt');
    for (const d of [du, dv]) {
      const k = br.ubits(16), nbit = d ? Math.max(1, Math.ceil(Math.log2(d + 2))) : 2; let prev = 0;
      if (k !== 2) throw new Stop('compressed surfaces with inner knots');
      for (let q = 0; q < k; q++) { let m; if (!br.bit()) m = br.ubits(nbit); else m = prev; if (m !== d + 1) throw new Stop('compressed surfaces that are not Bezier patches'); prev = m; }
    }
    if (br.bit() || br.bit()) throw new Stop('closed compressed surfaces');
    const nu = du + 1, nv = dv + 1, P = []; for (let i = 0; i < nu; i++) P.push(new Array(nv).fill(null));
    const bi = br.ubits(20), bt = br.ubits(20);
    if (bi < 1 || bi > 31 || bt < 1 || bt > 31) fail('A compressed surface in the PRC file is not valid.', 'corrupt');
    P[0][0] = [br.dbl(), br.dbl(), br.dbl()];
    const rd = k => { const a = br.sbits(k + 1), b = br.sbits(k + 1), d = br.sbits(k + 1); return [a * ntol, b * ntol, d * ntol]; };
    const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    for (let j = 1; j < nv; j++) P[0][j] = add(P[0][j - 1], rd(bi));
    for (let i = 1; i < nu; i++) P[i][0] = add(P[i - 1][0], rd(bi));
    for (let i = 1; i < nu; i++) for (let j = 1; j < nv; j++) {
      const ty = br.ubits(2), U = sub(P[i][j - 1], P[i - 1][j - 1]), V = sub(P[i - 1][j], P[i - 1][j - 1]), B = add(P[i - 1][j - 1], add(U, V));
      if (ty === 0) P[i][j] = B;
      else if (ty === 3) { const a = br.sbits(bt + 1), b = br.sbits(bt + 1), d = br.sbits(bt + 1); P[i][j] = add(B, [a * ntol, b * ntol, d * ntol]); }
      else {
        const Ue = norm3(U), Ne = norm3(cross(U, V)); const NUe = cross(Ne, Ue);
        if (!(Math.hypot(...Ue) > 0.5) || !(Math.hypot(...Ne) > 0.5)) fail('A compressed surface in the PRC file is not valid.', 'corrupt');
        if (ty === 1) { const z = br.sbits(bt + 1) * ntol; P[i][j] = [B[0] + z * Ne[0], B[1] + z * Ne[1], B[2] + z * Ne[2]]; }
        else { const x = br.sbits(bt + 1) * ntol, y = br.sbits(bt + 1) * ntol; P[i][j] = [B[0] + x * Ue[0] + y * NUe[0], B[1] + x * Ue[1] + y * NUe[1], B[2] + x * Ue[2] + y * NUe[2]]; }
      }
    }
    br.bit(); br.bit(); if (br.bit()) throw new Stop('compressed rational surfaces');
    const cp = new Float64Array(nu * nv * 4); for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const q = (i * nv + j) * 4; cp[q] = P[i][j][0]; cp[q + 1] = P[i][j][1]; cp[q + 2] = P[i][j][2]; cp[q + 3] = 1; }
    const kn = d => { const a = new Float64Array(2 * (d + 1)); for (let i = d + 1; i < a.length; i++) a[i] = 1; return a; };
    faces.push({ t: T.FACE, surf: { t: T.S_NURBS, rat: false, du, dv, nu, nv, cp, U: kn(du), V: kn(dv) }, loops: 0 });
  }
  for (let f = 0; f < nf; f++) if (br.bit()) throw new Stop('compressed isoparametric faces');
  for (let f = 0; f < nf; f++) topoBase(c);
  return { t: 156, cons: [{ shells: [{ faces }] }] };
}
function readGeometry(br) {
  const c = ctx(br), ctxs = [];
  code(c, 306, 'geometry'); base(c, false);
  const n = count(c);
  try {
    for (let i = 0; i < n; i++) {
      code(c, T.CTX, 'topological context'); base(c, false); br.chr(); br.dbl(); br.dbl(); if (br.bit()) br.dbl(); if (br.bit()) br.dbl();
      const nb = count(c), bodies = []; ctxs.push(bodies);
      for (let b = 0; b < nb; b++) {
        const t = br.uint();
        if (t === T.BREP) {
          topoBase(c); const beh = br.chr(), nc = count(c), cons = []; bodies.push({ t, cons });
          for (let k = 0; k < nc; k++) cons.push(readObject(c, 0));
          if (beh !== 0) { vec3(br); vec3(br); }
        } else if (t === 156) { bodies.push(readCompressed(c)); }
        else if (t === T.SWB) { topoBase(c); br.chr(); readObject(c, 0); bodies.push({ t, wire: true }); }
        else throw new Stop(NAMES[t] || 'bodies of type ' + t);
      }
    }
  } catch (e) { if (e instanceof Stop) { ctxs.stop = e.what; return ctxs; } throw e; }
  return ctxs;
}

/* NURBS evaluation */
function findSpan(n, p, u, U) { if (u >= U[n + 1]) return n; if (u <= U[p]) return p; let lo = p, hi = n + 1, mid = (lo + hi) >> 1; while (u < U[mid] || u >= U[mid + 1]) { if (u < U[mid]) hi = mid; else lo = mid; mid = (lo + hi) >> 1; } return mid; }
function basis(i, u, p, U, N) {
  const left = new Float64Array(p + 1), right = new Float64Array(p + 1); N[0] = 1;
  for (let j = 1; j <= p; j++) { left[j] = u - U[i + 1 - j]; right[j] = U[i + j] - u; let saved = 0; for (let r = 0; r < j; r++) { const d = right[r + 1] + left[j - r], t = d === 0 ? 0 : N[r] / d; N[r] = saved + right[r + 1] * t; saved = left[j - r] * t; } N[j] = saved; }
}
function samples(U, p, n, lo, hi, per) {
  const a = [lo]; const knots = []; for (let i = p + 1; i <= n; i++) { const k = U[i]; if (k > lo + 1e-12 && k < hi - 1e-12 && (!knots.length || k > knots[knots.length - 1] + 1e-12)) knots.push(k); }
  const pts = [lo, ...knots, hi]; const out = [lo];
  for (let i = 0; i + 1 < pts.length; i++) { const seg = p <= 1 ? 1 : per; for (let s = 1; s <= seg; s++) out.push(pts[i] + (pts[i + 1] - pts[i]) * s / seg); }
  return out;
}
function gridMesh(M, W, nu, nv, sty, flip) {
  // W: (nu+1)*(nv+1) points, xyz each
  const po = M.addPoints(Float32Array.from(W)), nPts = W.length / 3, nrm = new Float64Array(nPts * 3), row = nv + 1;
  const tri = (a, b, c) => { const ax = W[a * 3], ay = W[a * 3 + 1], az = W[a * 3 + 2], ux = W[b * 3] - ax, uy = W[b * 3 + 1] - ay, uz = W[b * 3 + 2] - az, vx = W[c * 3] - ax, vy = W[c * 3 + 1] - ay, vz = W[c * 3 + 2] - az; const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; for (const q of [a, b, c]) { nrm[q * 3] += x; nrm[q * 3 + 1] += y; nrm[q * 3 + 2] += z; } };
  const T_ = [];
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = i * row + j, b = a + 1, c = a + row, d = c + 1; T_.push(a, c, b, b, c, d); }
  for (let k = 0; k < T_.length; k += 3) tri(T_[k], T_[k + 1], T_[k + 2]);
  const nn = new Float32Array(nPts * 3);
  for (let i = 0; i < nPts; i++) { let x = nrm[i * 3], y = nrm[i * 3 + 1], z = nrm[i * 3 + 2]; const l = Math.hypot(x, y, z); if (l > 0) { x /= l; y /= l; z /= l; } else { x = 0; y = 0; z = 1; } nn[i * 3] = x; nn[i * 3 + 1] = y; nn[i * 3 + 2] = z; }
  const no = M.addNormals(nn);
  for (let k = 0; k < T_.length; k += 3) {
    const a = T_[k], b = T_[k + 1], c = T_[k + 2];
    if (flip) M.tri(po + a, po + c, po + b, no + a, no + c, no + b, sty); else M.tri(po + a, po + b, po + c, no + a, no + b, no + c, sty);
  }
}
function tessSurface(M, s, face, sty) {
  const trim = face.trim;
  if (s.stored !== undefined) throw new Stop('shared surfaces');
  let ev, us, vs;
  const rng = (lo, hi, t) => t ? [Math.max(lo, t[0]), Math.min(hi, t[1])] : [lo, hi];
  if (s.t === T.S_NURBS) {
    const [ulo, uhi] = rng(s.U[s.du], s.U[s.nu], trim && [trim[0][0], trim[1][0]]), [vlo, vhi] = rng(s.V[s.dv], s.V[s.nv], trim && [trim[0][1], trim[1][1]]);
    if (!(uhi > ulo) || !(vhi > vlo)) return;
    us = samples(s.U, s.du, s.nu - 1, ulo, uhi, s.du > 2 ? 8 : 6); vs = samples(s.V, s.dv, s.nv - 1, vlo, vhi, s.dv > 2 ? 8 : 6);
    const Nu = new Float64Array(s.du + 1), Nv = new Float64Array(s.dv + 1), W = new Float64Array(us.length * vs.length * 3);
    // basis for all v samples once
    const vb = vs.map(v => { const sp = findSpan(s.nv - 1, s.dv, v, s.V), N = new Float64Array(s.dv + 1); basis(sp, v, s.dv, s.V, N); return { sp, N }; });
    let o = 0;
    for (const u of us) {
      const su = findSpan(s.nu - 1, s.du, u, s.U); basis(su, u, s.du, s.U, Nu);
      for (const { sp, N } of vb) {
        let x = 0, y = 0, z = 0, w = 0;
        for (let a = 0; a <= s.du; a++) for (let b = 0; b <= s.dv; b++) { const q = ((su - s.du + a) * s.nv + (sp - s.dv + b)) * 4, f = Nu[a] * N[b]; x += f * s.cp[q]; y += f * s.cp[q + 1]; z += f * s.cp[q + 2]; w += f * s.cp[q + 3]; }
        if (s.rat) { if (Math.abs(w) < 1e-300) fail('A surface in the PRC file has a zero weight.', 'corrupt'); x /= w; y /= w; z /= w; }
        W[o++] = x; W[o++] = y; W[o++] = z;
      }
    }
    gridMesh(M, W, us.length - 1, vs.length - 1, sty, false); return;
  }
  // analytic surfaces: parameter space = domain, shaped by the coefficients
  const d = s.dom; let [u0, u1] = [d[0][0], d[1][0]], [v0, v1] = [d[0][1], d[1][1]];
  if (trim) { u0 = Math.max(u0, trim[0][0]); u1 = Math.min(u1, trim[1][0]); v0 = Math.max(v0, trim[0][1]); v1 = Math.min(v1, trim[1][1]); }
  if (!(u1 > u0) || !(v1 > v0)) return;
  if (Math.abs(u0) > 1e4 || Math.abs(u1) > 1e4 || Math.abs(v0) > 1e4 || Math.abs(v1) > 1e4) throw new Stop('unbounded surfaces that rely on trimming');
  const tu = (x) => (x - s.ub) / (s.ua || 1), tv = (x) => (x - s.vb) / (s.va || 1);
  const f = s.t === T.S_CYL ? (a, b) => [s.r * Math.cos(a), s.r * Math.sin(a), b]
    : s.t === T.S_CONE ? (a, b) => { const r = s.r + b * Math.tan(s.ang); return [r * Math.cos(a), r * Math.sin(a), b]; }
    : s.t === T.S_SPHERE ? (a, b) => [s.r * Math.cos(b) * Math.cos(a), s.r * Math.cos(b) * Math.sin(a), s.r * Math.sin(b)]
    : s.t === T.S_TORUS ? (a, b) => [(s.r + s.r2 * Math.cos(b)) * Math.cos(a), (s.r + s.r2 * Math.cos(b)) * Math.sin(a), s.r2 * Math.sin(b)]
    : (a, b) => [a, b, 0];
  const curved = s.t !== T.S_PLANE, nU = curved ? Math.max(8, Math.min(96, Math.ceil(Math.abs(u1 - u0) / (Math.PI * 2) * 48))) : 1, nV = (s.t === T.S_SPHERE || s.t === T.S_TORUS) ? Math.max(6, Math.min(96, Math.ceil(Math.abs(v1 - v0) / (Math.PI * 2) * 48))) : (s.t === T.S_CONE || s.t === T.S_CYL ? 1 : 1);
  const mt = s.tr; const W = new Float64Array((nU + 1) * (nV + 1) * 3); let o = 0;
  for (let i = 0; i <= nU; i++) for (let j = 0; j <= nV; j++) {
    const p = u0 + (u1 - u0) * i / nU, q = v0 + (v1 - v0) * j / nV;
    let a = tu(p), b = tv(q); if (s.swap) { const t = a; a = tv(q); b = tu(p); void t; }
    let r = f(a, b);
    if (mt) r = [mt[0] * r[0] + mt[4] * r[1] + mt[8] * r[2] + mt[12], mt[1] * r[0] + mt[5] * r[1] + mt[9] * r[2] + mt[13], mt[2] * r[0] + mt[6] * r[1] + mt[10] * r[2] + mt[14]];
    W[o++] = r[0]; W[o++] = r[1]; W[o++] = r[2];
  }
  gridMesh(M, W, nU, nV, sty, false);
}
function addBrep(M, body, sty, notes) {
  if (body.wire) { notes.wire = (notes.wire || 0) + 1; return; }
  for (const con of body.cons) {
    if (!con) continue;
    for (const sh of con.shells || []) {
      if (!sh) continue;
      for (const f of sh.faces || []) {
        if (!f || !f.surf) continue;
        if (f.loops > 0) throw new Stop('B-rep surfaces that are cut to shape by edges (trimmed surfaces)');
        tessSurface(M, f.surf, f, sty);
      }
    }
  }
}

/* -------------------------------------------------------------- scene build */
const lin01 = v => Math.max(0, Math.min(1, v));
async function decodePRC(u8, opts) {
  opts = opts || {}; const prog = opts.onProgress || (() => { });
  prog('Reading the PRC file…', 0.05);
  const cont = readContainer(u8);
  if (cont.fss.length > 1) fail('This PRC file is made of several linked parts (' + cont.fss.length + ' file structures). Reading those is not supported yet, so no GLB was made.', 'unsupported');
  const offs = cont.fss[0];
  const sect = i => section(u8, offs[i]);
  const warn = [], skipped = new Map(), other = new Map();
  const skip = (w) => skipped.set(w, (skipped.get(w) || 0) + 1);
  const oth = (w) => other.set(w, (other.get(w) || 0) + 1);

  let G_ = null;
  try { G_ = readGlobals(sect(1)); } catch (e) { if (e instanceof PRCError) throw e; throw e; }
  if (G_.partial) warn.push('This PRC file stores ' + G_.partial + ', which are not read yet, so surface colours were replaced by a plain grey.');
  if (G_.nofill) warn.push('Fill patterns in this PRC file are not read yet, so colour information after them was left out.');
  prog('Reading the model tree…', 0.15);
  let TR;
  try { TR = readTree(sect(2), G_, warn); }
  catch (e) { if (e instanceof Stop) fail('This PRC model uses ' + e.what + ', which the converter cannot read yet, so no GLB was made.', 'unsupported'); throw e; }
  prog('Reading the meshes…', 0.3);
  const tess = readTess(sect(3));
  let geom = null;
  const needGeom = () => { if (geom) return geom; prog('Reading the surfaces…', 0.45); geom = readGeometry(sect(4)); return geom; };

  // root occurrences: not a son and not a prototype of any other
  const used = new Set(); TR.pos.forEach(p => { p.sons.forEach(s => used.add(s)); if (p.proto >= 0) used.add(p.proto); });
  const roots = []; TR.pos.forEach((p, i) => { if (!used.has(i)) roots.push(i); });
  if (TR.partial) {
    const missing = new Set(); TR.pos.forEach(p => p.sons.forEach(s => { if (s >= TR.pos.length) missing.add(s); })); if (missing.size) fail('Part of this PRC model\'s structure uses ' + TR.partial + ', which is not read yet, so some parts would be missing. No GLB was made.', 'unsupported');
  }
  if (!roots.length) fail('This PRC file has no model structure that could be read.', 'corrupt');

  const S = { warnings: warn, profile: 0, units: 1, nodes: new Map(), gens: new Map(), shaders: new Map(), materials: new Map(), textures: new Map(), chains: [], unsupported: other, truncated: false, sourceFormat: 'PRC', version: cont.verAuth };
  const styleCache = new Map();
  const shaderFor = (idx) => {
    if (idx < 0) return '';
    const key = 's' + idx; if (styleCache.has(key)) return styleCache.get(key);
    const st = styleColour(G_, idx);
    if (!st) { styleCache.set(key, ''); return ''; }
    const m = st.mat, nm = 'style' + idx;
    S.materials.set(nm, { name: nm, diffuse: st.rgb.map(lin01), ambient: (m ? m.ambient : st.rgb.map(v => v * 0.2)).map(lin01), specular: (m ? m.specular : [0, 0, 0]).map(lin01), emissive: (m ? m.emissive : [0, 0, 0]).map(lin01), opacity: lin01(st.alpha), reflectivity: m ? lin01(m.shininess) : 0 });
    S.shaders.set(nm, { name: nm, implicit: false, lighting: true, vertexColors: false, material: nm, tex: [], channels: 0 });
    styleCache.set(key, nm); return nm;
  };
  let nameN = 0; const uniq = (b) => { b = (b || '').trim() || 'node'; let n = b; while (S.nodes.has(n) || n === '') n = b + ' (' + (++nameN) + ')'; return n; };
  const genCache = new Map(); let genN = 0, drawn = 0, wires = 0, points = 0;
  const csysFor = (r) => { if (r.cs < 0) return null; if (G_.csysBad || !G_.csys[r.cs]) throw new Stop('local coordinate systems'); return G_.csys[r.cs]; };

  function genFor(r, partStyle, inherited) {
    const key = r.__id + '|' + inherited; if (genCache.has(key)) return genCache.get(key);
    const M = new Mesh(); gather(M, r, inherited);
    let gen = null;
    if (M.nF) {
      fillNormals(M);
      const sty = M.sty.out(), keys = []; for (let i = 0; i < sty.length; i++) if (!keys.includes(sty[i])) keys.push(sty[i]);
      keys.sort((a, b) => a - b); const mi = new Map(keys.map((k, i) => [k, i]));
      const nF = M.nF, fm = new Uint32Array(nF); for (let i = 0; i < nF; i++) fm[i] = mi.get(sty[i]);
      const pos = new Float32Array(M.nP * 3); let o = 0; for (const a of M.pos) { pos.set(a, o); o += a.length; }
      const nor = new Float32Array(M.nN * 3); o = 0; for (const a of M.nor) { nor.set(a, o); o += a.length; }
      const fnv = M.fn.out(), fn = new Uint32Array(fnv.length); for (let i = 0; i < fnv.length; i++) fn[i] = fnv[i] < 0 ? 0 : fnv[i];
      const nm = uniqGen(r.name || 'mesh');
      gen = { name: nm, kind: 'mesh', declared: true, excludeNormals: !M.nN, max: { F: nF, P: M.nP }, res: M.nP, finalMaxRes: M.nP, complete: true, nF, nP: M.nP, nN: M.nN, nD: 0, nS: 0, nT: 0, pos, nor, dif: new Float32Array(4), spe: new Float32Array(4), tex: new Float32Array(4), fp: Uint32Array.from(M.fp.out()), fn, fd: new Uint32Array(nF * 3), fs: new Uint32Array(nF * 3), ft: [], fm, mats: keys.map(() => ({ diffuse: false, layers: 0 })), chain: { shading: { lists: keys.map(k => [shaderFor(k)]) } } };
      S.gens.set(nm, gen);
      if (M.texNote) oth('texture coordinates (textures are not carried over)');
    }
    genCache.set(key, gen); return gen;
  }
  let gname = 0; const uniqGen = b => { let n = b; while (S.gens.has(n) || n === '') n = b + ' #' + (++gname); return n; };

  function gather(M, r, inherited) {
    const sty0 = r.style >= 0 ? r.style : inherited;
    if (r.kids) { for (const k of r.kids) gather(M, k, sty0); return; }
    if (r.wire) { wires++; return; }
    if (r.points) { points++; return; }
    if (r.tess >= 0) {
      if (tess.stopAt !== undefined && r.tess >= tess.stopAt) { skip(tess.stopWhat); return; }
      const t = tess[r.tess]; if (!t) fail('A model part refers to mesh data that is not in the PRC file.', 'corrupt');
      if (t.wire) { wires++; return; }
      try { addTess(M, t, sty0); } catch (e) { if (e instanceof Stop) { skip(e.what); return; } throw e; }
      return;
    }
    if (r.type === T.RI_BREP && r.ctx !== undefined) {
      let gm; try { gm = needGeom(); } catch (e) { if (e instanceof Stop) { skip(e.what); return; } throw e; }
      const body = gm[r.ctx] && gm[r.ctx][r.body];
      if (!body) { skip(gm.stop || 'B-rep data that could not be read'); return; }
      const notes = {};
      const before = M.nF;
      try { addBrep(M, body, sty0, notes); } catch (e) { if (e instanceof Stop) { skip(e.what); return; } throw e; }
      if (notes.wire) wires++;
      void before; return;
    }
    skip('surfaces without any stored mesh');
  }

  let rid = 0; const idRI = (r) => { r.__id = ++rid; if (r.kids) r.kids.forEach(idRI); };
  TR.parts.forEach(p => p.items.forEach(idRI));

  const visit = (poi, parentName, depth, seen) => {
    if (depth > 64 || seen.has(poi)) { warn.push('A looping part of the model structure was skipped.'); return; }
    const po = TR.pos[poi]; if (!po) fail('The PRC model structure refers to a part that is not there.', 'corrupt');
    const ns = new Set(seen); ns.add(poi);
    const src = po.proto >= 0 ? (po.foreign ? fail('This PRC model reuses parts stored outside the file, which are missing.', 'unsupported') : TR.pos[po.proto]) : po;
    if (!src) fail('The PRC model structure refers to a part that is not there.', 'corrupt');
    const gname_ = uniq(po.name || src.name || 'part'), m = po.loc ? po.loc : IDM;
    S.nodes.set(gname_, { name: gname_, type: 'group', parents: [{ name: parentName, m: Float64Array.from(m) }], chain: null });
    if (src !== po && src.loc && !po.loc) S.nodes.get(gname_).parents[0].m = Float64Array.from(src.loc);
    else if (src !== po && src.loc) S.nodes.get(gname_).parents[0].m = Float64Array.from(mmul(m, src.loc));
    const inh = po.style >= 0 ? po.style : (src.style >= 0 ? src.style : -1);
    if (src.part >= 0) {
      const part = TR.parts[src.part]; if (!part) fail('The PRC model structure refers to a part that is not there.', 'corrupt');
      const pst = part.style >= 0 ? part.style : inh;
      for (const r of part.items) {
        let cm = null; try { cm = csysFor(r); } catch (e) { if (e instanceof Stop) { skip(e.what); continue; } throw e; }
        const gen = genFor(r, pst, pst); if (!gen) continue;
        const nm = uniq(r.name || part.name || 'mesh');
        S.nodes.set(nm, { name: nm, type: 'model', resource: gen.name, vis: 3, parents: [{ name: gname_, m: Float64Array.from(cm || IDM) }], chain: null });
        drawn++;
      }
    }
    const sons = src.sons.length ? src.sons : po.sons;
    for (const s of sons) visit(s, gname_, depth + 1, ns);
  };
  roots.forEach((r, i) => { prog('Building the model…', 0.55 + 0.4 * (i / roots.length)); visit(r, '', 0, new Set()); });

  if (!S.gens.size) {
    const why = [...skipped.keys()];
    if (why.length) fail('This PRC model uses ' + why.slice(0, 3).join('; ') + ', which the converter cannot read yet. No GLB was made. You can still download the PRC file.', 'unsupported');
    if (wires || points) fail('This PRC model contains only ' + (wires ? 'lines' : 'points') + ', no surfaces, so no GLB was made.', 'unsupported');
    fail('No 3D surfaces were found in this PRC model, so no GLB was made.', 'empty');
  }
  if (skipped.size && !opts.allowPartial) {
    const why = [...skipped.keys()];
    const e = new PRCError('This PRC model is only partly readable: it also uses ' + why.slice(0, 3).join('; ') + ', which the converter cannot read yet. No GLB was made, so you do not get a model with missing parts.', 'incomplete'); e.skipped = why; throw e;
  }
  for (const w of skipped.keys()) warn.push('Left out of this partial model: ' + w + '.');
  if (wires) other.set('lines', wires);
  if (points) other.set('points', points);
  if (TR.partial) warn.push('Some extra information in the model structure (' + TR.partial + ') was not read; it does not affect the surfaces.');
  void drawn;
  return S;
}

const API = { decodePRC, readContainer, inflate, BR, PRCError, version: '1.0' };
if (typeof module !== 'undefined' && module.exports) module.exports = API; else G.PRC3D = API;
})(typeof self !== 'undefined' ? self : globalThis);
