import { hairMask } from './head.js';

// 臉部貼圖（之後換成照片）。
// 等距柱狀投影：x 方向 0→W 繞頭一圈，臉的正中央在 x=W/4；y 方向 0→H 是頭頂到下巴。
const SKIN = [255, 218, 194], HAIR_BASE = [58, 40, 31];
const INK = '#3a2a22';
let base = null;

// 底色只畫一次：皮膚＋頭髮底下的深色（立體頭髮之間如果有縫，看到的是深色而不是皮膚）
function drawBase(W, H) {
  base = document.createElement('canvas');
  base.width = W; base.height = H;
  const g = base.getContext('2d');
  const img = g.createImageData(W, H);
  for (let py = 0; py < H; py++) {
    const theta = ((py + 0.5) / H) * Math.PI;
    for (let px = 0; px < W; px++) {
      const phi = ((px + 0.5) / W) * Math.PI * 2;
      const d = [-Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta)];
      const m = Math.min(1, hairMask(d) * 1.6);
      const o = (py * W + px) * 4;
      for (let k = 0; k < 3; k++) img.data[o + k] = SKIN[k] + (HAIR_BASE[k] - SKIN[k]) * m;
      img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
}

export function drawFace(cv, mood) {
  const W = cv.width, H = cv.height;
  if (!base || base.width !== W) drawBase(W, H);
  const g = cv.getContext('2d');
  g.drawImage(base, 0, 0);
  // 座標以 512×512 的臉部區域設計，再縮放到實際貼圖
  const s = H / 512, CX = W / 4, EY = 290 * s, EDX = 70 * s;
  const P = (v) => v * s;

  // 腮紅（柔邊）
  for (const sg of [-1, 1]) {
    const bx = CX + sg * P(112), by = EY + P(50);
    const rg = g.createRadialGradient(bx, by, 0, bx, by, P(42));
    rg.addColorStop(0, 'rgba(255,120,120,0.55)');
    rg.addColorStop(1, 'rgba(255,120,120,0)');
    g.fillStyle = rg;
    g.beginPath(); g.ellipse(bx, by, P(46), P(30), 0, 0, Math.PI * 2); g.fill();
  }

  g.strokeStyle = INK; g.fillStyle = INK; g.lineCap = 'round'; g.lineJoin = 'round';
  // 眉毛
  g.lineWidth = P(6);
  for (const sg of [-1, 1]) {
    const x = CX + sg * EDX;
    const lift = mood === 'ouch' ? P(-8) : 0;
    g.beginPath();
    g.moveTo(x - P(20), EY - P(56) + (mood === 'ouch' ? sg * -lift : 0));
    g.quadraticCurveTo(x, EY - P(64) + lift, x + P(20), EY - P(56) + (mood === 'ouch' ? sg * lift : 0));
    g.stroke();
  }

  if (mood === 'ouch') {
    // 眼睛：> <
    g.lineWidth = P(12);
    for (const sg of [-1, 1]) {
      const x = CX + sg * EDX;
      g.beginPath();
      g.moveTo(x + sg * P(26), EY - P(24)); g.lineTo(x - sg * P(20), EY); g.lineTo(x + sg * P(26), EY + P(24));
      g.stroke();
    }
    // 嘴巴：張開的小 o，裡面有舌頭
    g.fillStyle = '#5a2a2a';
    g.beginPath(); g.ellipse(CX, EY + P(72), P(20), P(26), 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#e8737a';
    g.beginPath(); g.ellipse(CX, EY + P(86), P(12), P(9), 0, 0, Math.PI * 2); g.fill();
  } else {
    // 眼睛：漸層眼珠＋兩個反光
    for (const sg of [-1, 1]) {
      const x = CX + sg * EDX;
      const ig = g.createLinearGradient(x, EY - P(34), x, EY + P(34));
      ig.addColorStop(0, '#1d1410');
      ig.addColorStop(0.6, '#3b2619');
      ig.addColorStop(1, '#7a4f33');
      g.fillStyle = ig;
      g.beginPath(); g.ellipse(x, EY, P(25), P(34), 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#fff';
      g.beginPath(); g.ellipse(x + P(8), EY - P(13), P(9), P(10), 0, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.arc(x - P(8), EY + P(14), P(4), 0, Math.PI * 2); g.fill();
    }
    // 嘴巴：小 ω
    g.strokeStyle = INK;
    g.lineWidth = P(7);
    g.beginPath();
    g.moveTo(CX - P(24), EY + P(60));
    g.quadraticCurveTo(CX - P(12), EY + P(80), CX, EY + P(62));
    g.quadraticCurveTo(CX + P(12), EY + P(80), CX + P(24), EY + P(60));
    g.stroke();
  }
}
