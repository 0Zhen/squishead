// 形狀匹配軟體（Müller et al. 2005, "Meshless Deformations Based on Shape Matching"）
// 每個粒子被拉向「剛體旋轉 + 線性變形後的原始形狀」上的目標點，
// 撞牆時粒子被擋住 → 臉被擠扁；貼牆粒子的過量變形會寫回原始形狀（塑性）→ 像黏土留下凹痕。

export class SoftBody {
  constructor(restPositions) {
    const n = restPositions.length / 3;
    this.n = n;
    this.x = new Float32Array(restPositions);
    this.v = new Float32Array(n * 3);
    this.q = new Float32Array(n * 3); // 相對質心的原始位置
    this.g = new Float32Array(n * 3); // 目標位置
    this.contact = new Uint8Array(n); // 剛被用力撞到後的剩餘步數（這段時間內才會留下凹痕）

    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < n; i++) { cx += this.x[3 * i]; cy += this.x[3 * i + 1]; cz += this.x[3 * i + 2]; }
    cx /= n; cy /= n; cz /= n;
    const aqq = new Float64Array(9);
    for (let i = 0; i < n; i++) {
      const qx = this.x[3 * i] - cx, qy = this.x[3 * i + 1] - cy, qz = this.x[3 * i + 2] - cz;
      this.q[3 * i] = qx; this.q[3 * i + 1] = qy; this.q[3 * i + 2] = qz;
      const qq = [qx, qy, qz];
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) aqq[r * 3 + c] += qq[r] * qq[c];
    }
    this.detAqq0 = det3(aqq);
    this.Aqq = inv3(aqq);
    this.q0 = new Float32Array(this.q); // 最初的圓頭形狀（揉圓時回到這裡）
    this.rot = [0, 0, 0, 1]; // 四元數 (x,y,z,w)，跨步沿用以加速極分解
    this.reshaping = 0;      // >0 時正在揉回原形

    // 參數（可由介面調整）——預設是「黏土」：軟、不彈、會留凹痕
    this.stiffness = 0.12;   // α：每個子步拉回目標的比例，越大越硬
    this.squish = 0.25;      // β：允許整體線性變形的比例
    this.damping = 0.004;    // 每個子步的速度衰減
    this.restitution = 0.0;  // 撞牆反彈（黏土不彈）
    this.friction = 0.9;     // 庫侖摩擦係數 μ：夠大頭才會「滾」而不是「滑」
    this.deformDamping = 0.18; // 每個子步衰減多少比例的變形速度：越大越「悶」、越不晃
    this.upright = 0;        // 每個子步把姿態往正面拉回的比例（彈珠盤玩法要讓臉跟著滾，所以關掉）
    // 塑性：粒子偏離目標超過 yieldDist，超出的部分以 plasticity 的比例永久寫進原始形狀
    this.plasticity = 0.5;
    this.yieldDist = 0.015;
    this.dentSpeed = 6;      // 撞牆速度超過這個（世界單位/s）才會留下凹痕；滾動、靜置不會壓扁
    this.maxDent = 0.32;     // 單點最多能偏離原形多少（避免被搖到爛掉）
    // 回中：把頭拉回盒子中央的弱彈簧（世界單位/s² 每單位位移）與阻尼
    this.centering = 0;
    this.centerDamp = 0;
  }

  // 揉回圓形（約 0.4 秒內平滑恢復）
  reshape() { this.reshaping = 100; }

  _rebuildRest() {
    const { n, q } = this;
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < n; i++) { cx += q[3 * i]; cy += q[3 * i + 1]; cz += q[3 * i + 2]; }
    cx /= n; cy /= n; cz /= n;
    const aqq = new Float64Array(9);
    for (let i = 0; i < n; i++) {
      const qx = (q[3 * i] -= cx), qy = (q[3 * i + 1] -= cy), qz = (q[3 * i + 2] -= cz);
      aqq[0] += qx * qx; aqq[1] += qx * qy; aqq[2] += qx * qz;
      aqq[4] += qy * qy; aqq[5] += qy * qz; aqq[8] += qz * qz;
    }
    aqq[3] = aqq[1]; aqq[6] = aqq[2]; aqq[7] = aqq[5];
    // 黏土體積守恆（近似）：二階矩的行列式 ∝ 體積²，被壓扁變小就等比放大回去
    if (this.reshaping === 0) {
      const s = Math.pow(this.detAqq0 / det3(aqq), 1 / 6);
      if (s > 1.0001) {
        for (let j = 0; j < 3 * n; j++) q[j] *= s;
        for (let k = 0; k < 9; k++) aqq[k] *= s * s;
      }
    }
    this.Aqq = inv3(aqq);
  }

  // h：子步長（秒）；acc：施加在頭上的加速度（世界單位/s²）；box：牆的半邊長
  // 回傳本步最大的撞牆法向速度（給音效／特效用）
  step(h, acc, box) {
    const { n, x, v, q, g } = this;
    // 1. 質心與 Apq
    let cx = 0, cy = 0, cz = 0, vx = 0, vy = 0, vz = 0;
    for (let i = 0; i < n; i++) {
      cx += x[3 * i]; cy += x[3 * i + 1]; cz += x[3 * i + 2];
      vx += v[3 * i]; vy += v[3 * i + 1]; vz += v[3 * i + 2];
    }
    cx /= n; cy /= n; cz /= n; vx /= n; vy /= n; vz /= n;
    // 外力＝搖晃造成的慣性＋把頭拉回中央的彈簧
    const kc = this.centering, cd = this.centerDamp;
    const fa = [acc[0] - kc * cx - cd * vx, acc[1] - kc * cy - cd * vy, acc[2] - kc * cz - cd * vz];
    // 揉圓：原始形狀往最初的圓頭靠
    if (this.reshaping > 0) {
      this.reshaping--;
      for (let j = 0; j < 3 * n; j++) q[j] += (this.q0[j] - q[j]) * 0.04;
      this._rebuildRest();
    }
    const apq = new Float64Array(9);
    for (let i = 0; i < n; i++) {
      const px = x[3 * i] - cx, py = x[3 * i + 1] - cy, pz = x[3 * i + 2] - cz;
      const qx = q[3 * i], qy = q[3 * i + 1], qz = q[3 * i + 2];
      apq[0] += px * qx; apq[1] += px * qy; apq[2] += px * qz;
      apq[3] += py * qx; apq[4] += py * qy; apq[5] += py * qz;
      apq[6] += pz * qx; apq[7] += pz * qy; apq[8] += pz * qz;
    }
    // 1b. 只衰減「變形的速度」，不衰減整體平移與旋轉（Müller 2007 PBD damping）
    if (this.deformDamping > 0) dampDeformation(x, v, n, cx, cy, cz, this.deformDamping);
    // 2. 旋轉部分 R，與保體積的線性部分 A
    extractRotation(apq, this.rot, 8);
    // 不倒翁：把目標姿態往「臉朝前」拉一點，臉才不會一直滾到背面
    if (this.upright > 0) slerpToIdentity(this.rot, this.upright);
    const R = quatToMat(this.rot);
    let M = R;
    if (this.squish > 0) {
      const A = mul3(apq, this.Aqq);
      const det = det3(A);
      if (det > 1e-6) {
        const s = 1 / Math.cbrt(det);
        const b = this.squish;
        M = new Float64Array(9);
        for (let k = 0; k < 9; k++) M[k] = b * A[k] * s + (1 - b) * R[k];
      }
    }
    // 3. 目標位置、積分
    const a = this.stiffness / h;
    const damp = 1 - this.damping;
    const pl = this.plasticity, yd = this.yieldDist, md2 = this.maxDent * this.maxDent;
    let dented = false;
    for (let i = 0; i < n; i++) {
      const qx = q[3 * i], qy = q[3 * i + 1], qz = q[3 * i + 2];
      g[3 * i] = M[0] * qx + M[1] * qy + M[2] * qz + cx;
      g[3 * i + 1] = M[3] * qx + M[4] * qy + M[5] * qz + cy;
      g[3 * i + 2] = M[6] * qx + M[7] * qy + M[8] * qz + cz;
      // 塑性：偏離目標太多的部分寫回原始形狀（轉回頭的本體座標 Rᵀd）→ 凹痕留下來
      if (pl > 0 && this.reshaping === 0 && this.contact[i]) {
        const dx = x[3 * i] - g[3 * i], dy = x[3 * i + 1] - g[3 * i + 1], dz = x[3 * i + 2] - g[3 * i + 2];
        const len = Math.hypot(dx, dy, dz);
        if (len > yd) {
          const s = pl * (len - yd) / len;
          let nx = qx + s * (R[0] * dx + R[3] * dy + R[6] * dz);
          let ny = qy + s * (R[1] * dx + R[4] * dy + R[7] * dz);
          let nz = qz + s * (R[2] * dx + R[5] * dy + R[8] * dz);
          const o = 3 * i, ox = nx - this.q0[o], oy = ny - this.q0[o + 1], oz = nz - this.q0[o + 2];
          const off2 = ox * ox + oy * oy + oz * oz;
          if (off2 > md2) {
            const c = Math.sqrt(md2 / off2);
            nx = this.q0[o] + ox * c; ny = this.q0[o + 1] + oy * c; nz = this.q0[o + 2] + oz * c;
          }
          q[o] = nx; q[o + 1] = ny; q[o + 2] = nz;
          dented = true;
        }
      }
      for (let k = 0; k < 3; k++) {
        const j = 3 * i + k;
        v[j] = (v[j] + a * (g[j] - x[j]) + h * fa[k]) * damp;
        x[j] += h * v[j];
      }
    }
    if (dented) this._rebuildRest();
    // 4. 撞牆
    let impact = 0;
    const e = this.restitution, mu = this.friction;
    const contact = this.contact;
    for (let i = 0; i < n; i++) if (contact[i]) contact[i]--;
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) {
        const j = 3 * i + k, lim = box[k];
        let hit = 0;
        if (x[j] > lim) { x[j] = lim; if (v[j] > 0) hit = 1; }
        else if (x[j] < -lim) { x[j] = -lim; if (v[j] < 0) hit = 1; }
        if (hit) {
          const vn = Math.abs(v[j]);
          impact = Math.max(impact, vn);
          if (vn > this.dentSpeed) contact[i] = 15; // 接下來約 60 ms 內的擠壓會變成永久凹痕
          v[j] = -v[j] * e;
          // 庫侖摩擦：切向速度最多減少 μ × 法向速度變化量 → 底部抓地、上面繼續走 → 滾動
          const ja = 3 * i + (k + 1) % 3, jb = 3 * i + (k + 2) % 3;
          const vt = Math.hypot(v[ja], v[jb]);
          if (vt > 0) {
            const r = Math.max(0, vt - mu * vn * (1 + e)) / vt;
            v[ja] *= r; v[jb] *= r;
          }
        }
      }
    }
    return impact;
  }
}

function dampDeformation(x, v, n, cx, cy, cz, k) {
  let vx = 0, vy = 0, vz = 0, lx = 0, ly = 0, lz = 0;
  const I = new Float64Array(9);
  for (let i = 0; i < n; i++) {
    const rx = x[3 * i] - cx, ry = x[3 * i + 1] - cy, rz = x[3 * i + 2] - cz;
    const ux = v[3 * i], uy = v[3 * i + 1], uz = v[3 * i + 2];
    vx += ux; vy += uy; vz += uz;
    lx += ry * uz - rz * uy; ly += rz * ux - rx * uz; lz += rx * uy - ry * ux;
    const rr = rx * rx + ry * ry + rz * rz;
    I[0] += rr - rx * rx; I[1] -= rx * ry; I[2] -= rx * rz;
    I[3] -= ry * rx; I[4] += rr - ry * ry; I[5] -= ry * rz;
    I[6] -= rz * rx; I[7] -= rz * ry; I[8] += rr - rz * rz;
  }
  vx /= n; vy /= n; vz /= n;
  const Ii = inv3(I);
  const wx = Ii[0] * lx + Ii[1] * ly + Ii[2] * lz;
  const wy = Ii[3] * lx + Ii[4] * ly + Ii[5] * lz;
  const wz = Ii[6] * lx + Ii[7] * ly + Ii[8] * lz;
  for (let i = 0; i < n; i++) {
    const rx = x[3 * i] - cx, ry = x[3 * i + 1] - cy, rz = x[3 * i + 2] - cz;
    // 剛體速度 = 質心速度 + ω × r
    const tx = vx + wy * rz - wz * ry, ty = vy + wz * rx - wx * rz, tz = vz + wx * ry - wy * rx;
    v[3 * i] -= k * (v[3 * i] - tx);
    v[3 * i + 1] -= k * (v[3 * i + 1] - ty);
    v[3 * i + 2] -= k * (v[3 * i + 2] - tz);
  }
}

function slerpToIdentity(q, t) {
  // 對 (x,y,z,w) 往 (0,0,0,±1) 做小步線性插值後正規化（t 很小時與 slerp 等效）
  const s = q[3] < 0 ? -1 : 1;
  q[0] *= 1 - t; q[1] *= 1 - t; q[2] *= 1 - t;
  q[3] = q[3] * (1 - t) + s * t;
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  q[0] /= l; q[1] /= l; q[2] /= l; q[3] /= l;
}

// ---- 3×3 矩陣（列優先 m[r*3+c]）----
function det3(m) {
  return m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
}
function inv3(m) {
  const d = det3(m), r = new Float64Array(9);
  r[0] = (m[4] * m[8] - m[5] * m[7]) / d; r[1] = (m[2] * m[7] - m[1] * m[8]) / d; r[2] = (m[1] * m[5] - m[2] * m[4]) / d;
  r[3] = (m[5] * m[6] - m[3] * m[8]) / d; r[4] = (m[0] * m[8] - m[2] * m[6]) / d; r[5] = (m[2] * m[3] - m[0] * m[5]) / d;
  r[6] = (m[3] * m[7] - m[4] * m[6]) / d; r[7] = (m[1] * m[6] - m[0] * m[7]) / d; r[8] = (m[0] * m[4] - m[1] * m[3]) / d;
  return r;
}
function mul3(a, b) {
  const r = new Float64Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
    r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return r;
}
function quatToMat([x, y, z, w]) {
  return Float64Array.of(
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y));
}
// Müller et al. 2016 "A Robust Method to Extract the Rotational Part of Deformations"
function extractRotation(A, q, iters) {
  for (let it = 0; it < iters; it++) {
    const R = quatToMat(q);
    let ox = 0, oy = 0, oz = 0, d = 0;
    for (let c = 0; c < 3; c++) {
      const rx = R[c], ry = R[3 + c], rz = R[6 + c];
      const ax = A[c], ay = A[3 + c], az = A[6 + c];
      ox += ry * az - rz * ay; oy += rz * ax - rx * az; oz += rx * ay - ry * ax;
      d += rx * ax + ry * ay + rz * az;
    }
    const s = 1 / (Math.abs(d) + 1e-9);
    ox *= s; oy *= s; oz *= s;
    const w = Math.hypot(ox, oy, oz);
    if (w < 1e-9) break;
    const hs = Math.sin(w / 2) / w, hc = Math.cos(w / 2);
    const bx = ox * hs, by = oy * hs, bz = oz * hs, bw = hc;
    const [x, y, z, qw] = q;
    q[0] = bw * x + bx * qw + by * z - bz * y;
    q[1] = bw * y - bx * z + by * qw + bz * x;
    q[2] = bw * z + bx * y - by * x + bz * qw;
    q[3] = bw * qw - bx * x - by * y - bz * z;
    const l = Math.hypot(q[0], q[1], q[2], q[3]);
    q[0] /= l; q[1] /= l; q[2] /= l; q[3] /= l;
  }
}
