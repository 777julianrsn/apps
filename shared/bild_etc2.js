'use strict';
/**
 * ETC2 RGBA8 (EAC alpha) decoder: 16 bytes a 4x4 block, blocks row by row, as cluster-render's "etc2rgba" asset
 * takes them. Used where a texture has to go as plain RGBA instead: a cluster-render that refuses etc2rgba
 * (older than 0.5.9) and the Mac bench, whose WebGL has no ETC2. Written from the OpenGL ES 3.0 spec, section
 * C.1 (the five colour modes and EAC); checked against texture2ddecoder.
 * Node 8 friendly: Buffers and plain loops only.
 *
 *   decode(buf, w, h) -> Buffer of w*h*4 RGBA bytes (straight alpha, as the texture was made)
 */
const MODS = [[2, 8], [5, 17], [9, 29], [13, 42], [18, 60], [24, 80], [33, 106], [47, 183]];
const DIST = [3, 6, 11, 16, 23, 32, 41, 64];
const EAC = [
    [-3, -6, -9, -15, 2, 5, 8, 14], [-3, -7, -10, -13, 2, 6, 9, 12], [-2, -5, -8, -13, 1, 4, 7, 12],
    [-2, -4, -6, -13, 1, 3, 5, 12], [-3, -6, -8, -12, 2, 5, 7, 11], [-3, -7, -9, -11, 2, 6, 8, 10],
    [-4, -7, -8, -11, 3, 6, 7, 10], [-3, -5, -8, -11, 2, 4, 7, 10], [-2, -6, -8, -10, 1, 5, 7, 9],
    [-2, -5, -8, -10, 1, 4, 7, 9], [-2, -4, -8, -10, 1, 3, 7, 9], [-2, -5, -7, -10, 1, 4, 6, 9],
    [-3, -4, -7, -10, 2, 3, 6, 9], [-1, -2, -3, -10, 0, 1, 2, 9], [-4, -6, -8, -9, 3, 5, 7, 8],
    [-3, -5, -7, -9, 2, 4, 6, 8],
];
const c255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
const ext4 = (v) => (v << 4) | v;
const ext5 = (v) => (v << 3) | (v >> 2);
const ext6 = (v) => (v << 2) | (v >> 4);
const ext7 = (v) => (v << 1) | (v >> 6);
const s3 = (v) => (v >= 4 ? v - 8 : v);

/** One block's colours into out (16 x RGB, pixel i = x * 4 + y as the spec counts). */
function colorBlock(b, o, out) {
    const b0 = b[o], b1 = b[o + 1], b2 = b[o + 2], b3 = b[o + 3];
    const lo = ((b[o + 4] << 24) | (b[o + 5] << 16) | (b[o + 6] << 8) | b[o + 7]) >>> 0;
    const idx = (i) => (((lo >>> (i + 16)) & 1) << 1) | ((lo >>> i) & 1);
    const diff = b3 & 2;
    let r1, g1, b1c, r2, g2, b2c;
    if (diff) {
        const R = b0 >> 3, G = b1 >> 3, B = b2 >> 3;
        const R2 = R + s3(b0 & 7), G2 = G + s3(b1 & 7), B2 = B + s3(b2 & 7);
        if (R2 < 0 || R2 > 31) {                       // T mode
            const ra = (((b0 >> 3) & 3) << 2) | (b0 & 3);
            const c1 = [ext4(ra), ext4(b1 >> 4), ext4(b1 & 15)];
            const c2 = [ext4(b2 >> 4), ext4(b2 & 15), ext4(b3 >> 4)];
            const d = DIST[(((b3 >> 2) & 3) << 1) | (b3 & 1)];
            const pal = [c1, [c2[0] + d, c2[1] + d, c2[2] + d], c2, [c2[0] - d, c2[1] - d, c2[2] - d]];
            for (let i = 0; i < 16; i++) { const p = pal[idx(i)]; out[i * 3] = c255(p[0]); out[i * 3 + 1] = c255(p[1]); out[i * 3 + 2] = c255(p[2]); }
            return;
        }
        if (G2 < 0 || G2 > 31) {                       // H mode
            const ra = (b0 >> 3) & 15, ga = ((b0 & 7) << 1) | ((b1 >> 4) & 1);
            const ba = (b1 & 8) | ((b1 & 3) << 1) | (b2 >> 7);
            const rb = (b2 >> 3) & 15, gb = ((b2 & 7) << 1) | (b3 >> 7), bb = (b3 >> 3) & 15;
            const c1 = [ext4(ra), ext4(ga), ext4(ba)], c2 = [ext4(rb), ext4(gb), ext4(bb)];
            const v1 = (c1[0] << 16) | (c1[1] << 8) | c1[2], v2 = (c2[0] << 16) | (c2[1] << 8) | c2[2];
            const d = DIST[(b3 & 4) | ((b3 & 1) << 1) | (v1 >= v2 ? 1 : 0)];
            const pal = [[c1[0] + d, c1[1] + d, c1[2] + d], [c1[0] - d, c1[1] - d, c1[2] - d],
                [c2[0] + d, c2[1] + d, c2[2] + d], [c2[0] - d, c2[1] - d, c2[2] - d]];
            for (let i = 0; i < 16; i++) { const p = pal[idx(i)]; out[i * 3] = c255(p[0]); out[i * 3 + 1] = c255(p[1]); out[i * 3 + 2] = c255(p[2]); }
            return;
        }
        if (B2 < 0 || B2 > 31) {                       // planar mode
            const b4 = b[o + 4], b5 = b[o + 5], b6 = b[o + 6], b7 = b[o + 7];
            const RO = ext6((b0 >> 1) & 63), GO = ext7(((b0 & 1) << 6) | ((b1 >> 1) & 63));
            const BO = ext6(((b1 & 1) << 5) | (b2 & 24) | ((b2 & 3) << 1) | (b3 >> 7));
            const RH = ext6((((b3 >> 2) & 31) << 1) | (b3 & 1)), GH = ext7(b4 >> 1), BH = ext6(((b4 & 1) << 5) | (b5 >> 3));
            const RV = ext6(((b5 & 7) << 3) | (b6 >> 5)), GV = ext7(((b6 & 31) << 2) | (b7 >> 6)), BV = ext6(b7 & 63);
            for (let x = 0; x < 4; x++) {
                for (let y = 0; y < 4; y++) {
                    const i = x * 4 + y;
                    out[i * 3] = c255((x * (RH - RO) + y * (RV - RO) + 4 * RO + 2) >> 2);
                    out[i * 3 + 1] = c255((x * (GH - GO) + y * (GV - GO) + 4 * GO + 2) >> 2);
                    out[i * 3 + 2] = c255((x * (BH - BO) + y * (BV - BO) + 4 * BO + 2) >> 2);
                }
            }
            return;
        }
        r1 = ext5(R); g1 = ext5(G); b1c = ext5(B); r2 = ext5(R2); g2 = ext5(G2); b2c = ext5(B2);
    } else {
        r1 = ext4(b0 >> 4); r2 = ext4(b0 & 15); g1 = ext4(b1 >> 4); g2 = ext4(b1 & 15); b1c = ext4(b2 >> 4); b2c = ext4(b2 & 15);
    }
    const t1 = MODS[b3 >> 5], t2 = MODS[(b3 >> 2) & 7], flip = b3 & 1;
    for (let x = 0; x < 4; x++) {
        for (let y = 0; y < 4; y++) {
            const i = x * 4 + y, second = flip ? y >= 2 : x >= 2;
            const t = second ? t2 : t1, k = idx(i);
            const m = k === 0 ? t[0] : k === 1 ? t[1] : k === 2 ? -t[0] : -t[1];
            out[i * 3] = c255((second ? r2 : r1) + m);
            out[i * 3 + 1] = c255((second ? g2 : g1) + m);
            out[i * 3 + 2] = c255((second ? b2c : b1c) + m);
        }
    }
}

/** One block's EAC alpha into out (16, pixel i = x * 4 + y). */
function alphaBlock(b, o, out) {
    const base = b[o], mul = b[o + 1] >> 4, tab = EAC[b[o + 1] & 15];
    // 48 bits of 3-bit indices, pixel a (0, 0) first: high 16 then low 32 bits
    const hi = (b[o + 2] << 8) | b[o + 3];
    const lo = ((b[o + 4] << 24) | (b[o + 5] << 16) | (b[o + 6] << 8) | b[o + 7]) >>> 0;
    for (let i = 0; i < 16; i++) {
        const sh = 45 - 3 * i;    // bit position of index i in the 48-bit field
        let v;
        if (sh >= 32) v = (hi >> (sh - 32)) & 7;
        else if (sh > 29) v = (((hi << (32 - sh)) | (lo >>> sh)) & 7);
        else v = (lo >>> sh) & 7;
        out[i] = c255(base + tab[v] * mul);
    }
}

function decode(buf, w, h) {
    const out = Buffer.alloc(w * h * 4);
    const col = new Int32Array(48), al = new Int32Array(16);
    const bw = w >> 2, bh = h >> 2;
    let o = 0;
    for (let by = 0; by < bh; by++) {
        for (let bx = 0; bx < bw; bx++, o += 16) {
            alphaBlock(buf, o, al);
            colorBlock(buf, o + 8, col);
            for (let x = 0; x < 4; x++) {
                for (let y = 0; y < 4; y++) {
                    const i = x * 4 + y, p = ((by * 4 + y) * w + bx * 4 + x) * 4;
                    out[p] = col[i * 3]; out[p + 1] = col[i * 3 + 1]; out[p + 2] = col[i * 3 + 2]; out[p + 3] = al[i];
                }
            }
        }
    }
    return out;
}

/** A box-filtered copy at half the size (w and h even): the fallback's smaller texture. */
function half(rgba, w, h) {
    const W = w >> 1, H = h >> 1, out = Buffer.alloc(W * H * 4);
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const p = (y * W + x) * 4;
            let a = 0;
            const q = [((2 * y) * w + 2 * x) * 4, ((2 * y) * w + 2 * x + 1) * 4, ((2 * y + 1) * w + 2 * x) * 4, ((2 * y + 1) * w + 2 * x + 1) * 4];
            q.forEach((s) => { a += rgba[s + 3]; });
            for (let c = 0; c < 3; c++) {
                let s = 0;
                q.forEach((k) => { s += rgba[k + c] * rgba[k + 3]; });
                out[p + c] = a ? Math.round(s / a) : 0;
            }
            out[p + 3] = Math.round(a / 4);
        }
    }
    return out;
}

module.exports = { decode, half };
