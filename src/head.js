import * as THREE from 'three';

// Q 版大頭模型：
// - 皮膚：球面拓撲，依方向雕出頭型（頭頂寬、臉頰鼓、小下巴、小鼻子、耳朵）
// - 頭髮：跟皮膚同一組頂點，沿法線往外推出厚度 → 一起被物理擠壓變形
// 物理只認不重複的頂點（粒子）；渲染頂點透過 vertToParticle 對應。

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const bump = (d, cx, cy, cz, width) => {
  const l = Math.hypot(cx, cy, cz);
  const dot = (d[0] * cx + d[1] * cy + d[2] * cz) / l;
  const ang = Math.acos(Math.min(1, Math.max(-1, dot)));
  return Math.exp(-(ang * ang) / (width * width));
};

// 單位方向 → 半徑倍率（頭型雕塑）
function sculpt(d) {
  const [x, y, z] = d;
  let sx = 1.06 * (1 + 0.07 * y), sy = 0.97, sz = 0.92; // 上寬下窄
  let r = Math.hypot(x * sx, y * sy, z * sz);
  r += 0.05 * bump(d, 0.55, -0.45, 0.7, 0.35);  // 右臉頰
  r += 0.05 * bump(d, -0.55, -0.45, 0.7, 0.35); // 左臉頰
  r -= 0.06 * bump(d, 0, -0.9, 0.35, 0.4);      // 下巴收
  r += 0.03 * bump(d, 0, -0.36, 0.93, 0.11);     // 小鼻子（眼睛與嘴巴之間）
  r += 0.16 * bump(d, 1, -0.05, -0.05, 0.2);    // 右耳
  r += 0.16 * bump(d, -1, -0.05, -0.05, 0.2);   // 左耳
  r -= 0.04 * bump(d, 0, -0.2, -1, 0.5);        // 後腦勺略平
  return r;
}

// 頭髮遮罩：0＝皮膚，1＝頭髮。φ 是水平方向的角度（0＝正前方）
export function hairMask(d) {
  const [x, y, z] = d;
  const phi = Math.atan2(x, z);
  const a = Math.abs(phi);
  // 前額瀏海：波浪狀髮際線；側邊到耳朵上方；後面蓋到後頸
  const bangs = 0.36 - 0.11 * Math.pow(Math.abs(Math.cos(phi * 5.5)), 0.6);
  const hairline = a < 0.9 ? bangs
    : a < 1.45 ? bangs + (0.12 - bangs) * smooth(0.9, 1.45, a)
    : 0.12 + (-0.62 - 0.12) * smooth(1.45, 2.3, a);
  // 耳朵露出來
  const ear = Math.max(bump(d, 1, -0.05, -0.05, 0.28), bump(d, -1, -0.05, -0.05, 0.28));
  return smooth(hairline - 0.035, hairline + 0.035, y) * (1 - smooth(0.4, 0.8, ear));
}

function hairThickness(d) {
  const m = hairMask(d);
  if (m <= 0) return -0.03; // 不是頭髮的地方縮進皮膚裡藏起來
  let t = 0.075;
  t += 0.02 * Math.sin(Math.atan2(d[0], d[2]) * 9 + d[1] * 6); // 髮束起伏
  t += 0.32 * bump(d, 0.12, 0.97, 0.18, 0.09);                 // 呆毛
  t += 0.03 * bump(d, 0, 1, -0.3, 0.6);                        // 頭頂蓬鬆
  return -0.03 + (t + 0.03) * m;
}

export function createHead(R, widthSegs = 48, heightSegs = 36) {
  const skinGeo = new THREE.SphereGeometry(1, widthSegs, heightSegs);
  const pos = skinGeo.attributes.position;
  const keyToParticle = new Map();
  const vertToParticle = new Uint32Array(pos.count);
  const rest = [];
  const dirs = []; // 每個粒子的原始方向（算頭髮厚度用）
  for (let i = 0; i < pos.count; i++) {
    const d = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const key = d.map((n) => n.toFixed(4)).join(',');
    let p = keyToParticle.get(key);
    if (p === undefined) {
      p = rest.length / 3;
      keyToParticle.set(key, p);
      const r = R * sculpt(d);
      rest.push(d[0] * r, d[1] * r, d[2] * r);
      dirs.push(d);
    }
    vertToParticle[i] = p;
  }
  const n = rest.length / 3;
  const hairT = new Float32Array(n);
  for (let p = 0; p < n; p++) hairT[p] = hairThickness(dirs[p]) * R;

  const hairGeo = skinGeo.clone();
  const hairPos = hairGeo.attributes.position;
  const index = skinGeo.index.array;
  const pn = new Float32Array(n * 3); // 皮膚的粒子法線（跨接縫平均，消除接縫線）
  const hn = new Float32Array(n * 3); // 頭髮的粒子法線
  const hx = new Float32Array(n * 3); // 頭髮的粒子位置

  function particleNormals(x, out) {
    out.fill(0);
    for (let t = 0; t < index.length; t += 3) {
      const a = vertToParticle[index[t]] * 3, b = vertToParticle[index[t + 1]] * 3, c = vertToParticle[index[t + 2]] * 3;
      if (a === b || b === c || a === c) continue; // 兩極退化三角形
      const e1x = x[b] - x[a], e1y = x[b + 1] - x[a + 1], e1z = x[b + 2] - x[a + 2];
      const e2x = x[c] - x[a], e2y = x[c + 1] - x[a + 1], e2z = x[c + 2] - x[a + 2];
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      out[a] += nx; out[a + 1] += ny; out[a + 2] += nz;
      out[b] += nx; out[b + 1] += ny; out[b + 2] += nz;
      out[c] += nx; out[c + 1] += ny; out[c + 2] += nz;
    }
    for (let p = 0; p < n * 3; p += 3) {
      const l = Math.hypot(out[p], out[p + 1], out[p + 2]) || 1;
      out[p] /= l; out[p + 1] /= l; out[p + 2] /= l;
    }
  }

  function update(x) {
    particleNormals(x, pn);
    for (let p = 0; p < n; p++) {
      const o = p * 3, t = hairT[p];
      hx[o] = x[o] + pn[o] * t; hx[o + 1] = x[o + 1] + pn[o + 1] * t; hx[o + 2] = x[o + 2] + pn[o + 2] * t;
    }
    particleNormals(hx, hn);
    const sN = skinGeo.attributes.normal, hN = hairGeo.attributes.normal;
    for (let i = 0; i < pos.count; i++) {
      const o = vertToParticle[i] * 3;
      pos.setXYZ(i, x[o], x[o + 1], x[o + 2]);
      sN.setXYZ(i, pn[o], pn[o + 1], pn[o + 2]);
      hairPos.setXYZ(i, hx[o], hx[o + 1], hx[o + 2]);
      hN.setXYZ(i, hn[o], hn[o + 1], hn[o + 2]);
    }
    pos.needsUpdate = sN.needsUpdate = hairPos.needsUpdate = hN.needsUpdate = true;
    skinGeo.computeBoundingSphere();
    hairGeo.computeBoundingSphere();
  }

  return { skinGeo, hairGeo, rest, update };
}
