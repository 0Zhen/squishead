// 暫時的 Q 版臉（之後換成照片）。
// 貼圖是等距柱狀投影：x 方向 0→1024 對應繞頭一圈，臉的正中央在 x=256；y 方向 0→512 對應頭頂到下巴。
const SKIN = '#ffd9bf', HAIR = '#4a3428', INK = '#3a2a22', BLUSH = 'rgba(255,120,120,0.45)';
const CX = 256, EYE_Y = 285, EYE_DX = 68;

export function drawFace(cv, mood) {
  const g = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  g.fillStyle = SKIN;
  g.fillRect(0, 0, W, H);

  // 頭髮：頭頂整圈＋後腦勺，瀏海在額頭成波浪
  g.fillStyle = HAIR;
  g.fillRect(0, 0, W, 120);
  // 後腦勺：從臉右緣 x=CX+175 繞到臉左緣 x=CX-175（跨過貼圖左右邊界），下緣是半橢圓
  const backL = CX + 175, backR = CX - 175 + W, backC = (backL + backR) / 2, backHalf = (backR - backL) / 2;
  for (const off of [0, -W]) {
    g.fillRect(backL + off, 0, backR - backL, 330);
    g.beginPath();
    g.ellipse(backC + off, 330, backHalf, 140, 0, 0, Math.PI);
    g.fill();
  }
  // 瀏海
  g.beginPath();
  g.moveTo(CX - 180, 110);
  for (let i = 0; i <= 6; i++) {
    const x = CX - 180 + i * 60;
    g.quadraticCurveTo(x + 30, 215 - (i % 2) * 25, x + 60, 120);
  }
  g.lineTo(CX + 180, 0);
  g.lineTo(CX - 180, 0);
  g.fill();

  // 腮紅
  g.fillStyle = BLUSH;
  for (const s of [-1, 1]) { g.beginPath(); g.ellipse(CX + s * 112, EYE_Y + 48, 34, 20, 0, 0, Math.PI * 2); g.fill(); }

  g.strokeStyle = INK; g.fillStyle = INK; g.lineCap = 'round'; g.lineJoin = 'round';
  if (mood === 'ouch') {
    // 眼睛：> <
    g.lineWidth = 12;
    for (const s of [-1, 1]) {
      const x = CX + s * EYE_DX;
      g.beginPath();
      g.moveTo(x + s * 26, EYE_Y - 24); g.lineTo(x - s * 20, EYE_Y); g.lineTo(x + s * 26, EYE_Y + 24);
      g.stroke();
    }
    // 嘴巴：張開的小 o
    g.beginPath(); g.ellipse(CX, EYE_Y + 70, 20, 26, 0, 0, Math.PI * 2); g.fill();
  } else {
    // 眼睛：大黑眼珠＋反光
    for (const s of [-1, 1]) {
      const x = CX + s * EYE_DX;
      g.fillStyle = INK;
      g.beginPath(); g.ellipse(x, EYE_Y, 24, 32, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#fff';
      g.beginPath(); g.arc(x + 8, EYE_Y - 12, 8, 0, Math.PI * 2); g.fill();
    }
    // 嘴巴：小 ω
    g.lineWidth = 8;
    g.beginPath();
    g.moveTo(CX - 26, EYE_Y + 58);
    g.quadraticCurveTo(CX - 13, EYE_Y + 80, CX, EYE_Y + 60);
    g.quadraticCurveTo(CX + 13, EYE_Y + 80, CX + 26, EYE_Y + 58);
    g.stroke();
  }
}
