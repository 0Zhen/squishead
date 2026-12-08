import * as THREE from 'three';
import { SoftBody } from './softbody.js';
import { drawFace } from './face.js';
import { createHead } from './head.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// 世界座標＝手機螢幕座標：x 向右、y 向上、z 朝螢幕外（跟 DeviceMotion 的裝置座標一致）
const HY = 1.6, HZ = 0.7;
const HEAD_R = 0.42; // 彈珠盤要留空間給它滾
const STEP = 1 / 240; // 物理步長（秒）
let accum = 0;

const settings = {
  gain: 8,        // 世界單位 / 公尺：越大，同樣的搖晃造成越大的加速度
  invert: false,  // 加速度方向反過來（不同瀏覽器的符號慣例若相反時用）
};

// ---------- three.js 場景 ----------
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf3ece4);
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 50);

// 環境光（柔和的室內反射）＋一盞主光投影
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.6;
scene.add(new THREE.HemisphereLight(0xffffff, 0xd8c8b8, 0.7));
const sun = new THREE.DirectionalLight(0xfff4e8, 1.8);
sun.position.set(1.2, 2.5, 4);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 0.5, far: 10 });
scene.add(sun);

// 盒子內壁（只畫內面）
const boxMat = new THREE.MeshStandardMaterial({ color: 0xfaf6f1, side: THREE.BackSide, roughness: 0.9 });
const boxMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), boxMat);
boxMesh.receiveShadow = true;
scene.add(boxMesh);
const edges = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
  new THREE.LineBasicMaterial({ color: 0xc9b8a6 }));
scene.add(edges);

// ---------- 大頭 ----------
const headModel = createHead(HEAD_R);
const body = new SoftBody(headModel.rest);
body.maxDent = 0.5 * HEAD_R;     // 凹痕上限跟著頭的大小
body.yieldDist = 0.025 * HEAD_R;
// 剛開始時頭會先掉到底板上，那一下不算撞擊：開始後 1.5 秒才打開塑性
let plasticSetting = body.plasticity, plasticReady = false;
body.plasticity = 0;

const faceCanvas = document.createElement('canvas');
faceCanvas.width = 1024; faceCanvas.height = 512;
const faceTex = new THREE.CanvasTexture(faceCanvas);
faceTex.colorSpace = THREE.SRGBColorSpace;
faceTex.anisotropy = 4;
let faceMood = '';
function setMood(mood) {
  if (mood === faceMood) return;
  faceMood = mood;
  drawFace(faceCanvas, mood);
  faceTex.needsUpdate = true;
}
setMood('happy');

// 皮膚：霧面黏土＋一點粉色絨光；頭髮：稍有光澤
const skinMat = new THREE.MeshPhysicalMaterial({
  map: faceTex, roughness: 0.62, sheen: 0.5, sheenRoughness: 0.6, sheenColor: new THREE.Color(0xffc4b0) });
const hairMat = new THREE.MeshPhysicalMaterial({
  color: 0x4a3226, roughness: 0.45, sheen: 0.6, sheenRoughness: 0.35, sheenColor: new THREE.Color(0x9a6a50) });
const head = new THREE.Mesh(headModel.skinGeo, skinMat);
const hair = new THREE.Mesh(headModel.hairGeo, hairMat);
head.castShadow = hair.castShadow = true;
scene.add(head, hair);

function syncMesh() { headModel.update(body.x); }

// ---------- 版面 ----------
const box = [1, HY, HZ];
const HAIR_MARGIN = 0.035; // 頭髮在粒子外面，碰撞牆往內縮一點，頭髮才不會穿牆
const collideBox = [1, HY - HAIR_MARGIN, HZ - HAIR_MARGIN];
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  box[0] = Math.max(HY * camera.aspect, HEAD_R * 1.6);
  const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
  const fitH = Math.max(HY, box[0] / camera.aspect);
  camera.position.set(0, 0, HZ + fitH / Math.tan(halfFov));
  camera.updateProjectionMatrix();
  collideBox[0] = box[0] - HAIR_MARGIN;
  boxMesh.scale.set(box[0] * 2, box[1] * 2, box[2] * 2);
  edges.scale.copy(boxMesh.scale);
}
addEventListener('resize', resize);
resize();

// ---------- 輸入：加速度計 ----------
const G = 9.81;
// 頭感受到的加速度（m/s²，螢幕座標），拆成「搖晃」與「重力」兩部分，重力可用滑桿調比例
const motion = { shake: [0, 0, 0], grav: [0, -G, 0], seen: false };
const gravLP = [0, 0, 0]; // 瀏覽器沒給 e.acceleration 時，用低通濾波自己估重力

function onMotion(e) {
  const aig = e.accelerationIncludingGravity;
  if (!aig || aig.x === null) return;
  let lin = e.acceleration;
  let gx, gy, gz, lx, ly, lz;
  if (lin && lin.x !== null) {
    lx = lin.x; ly = lin.y; lz = lin.z;
    gx = aig.x - lx; gy = aig.y - ly; gz = aig.z - lz;
  } else {
    for (const [k, val] of [[0, aig.x], [1, aig.y], [2, aig.z]]) gravLP[k] += (val - gravLP[k]) * 0.1;
    [gx, gy, gz] = gravLP;
    lx = aig.x - gx; ly = aig.y - gy; lz = aig.z - gz;
  }
  // 物體在手機座標系裡感受到的加速度＝ −(手機的加速度)
  const sgn = settings.invert ? 1 : -1;
  const ang = THREE.MathUtils.degToRad(screen.orientation ? screen.orientation.angle : (window.orientation || 0));
  const c = Math.cos(ang), s = Math.sin(ang);
  // 手機橫放時，把裝置座標轉成螢幕座標
  const toScreen = (x, y, z, out) => { out[0] = sgn * (x * c + y * s); out[1] = sgn * (-x * s + y * c); out[2] = sgn * z; };
  toScreen(lx, ly, lz, motion.shake);
  toScreen(gx, gy, gz, motion.grav);
  motion.seen = true;
}

// ---------- 輸入：沒有加速度計時（電腦），拖曳＝把手機往那個方向傾斜 ----------
const tilt = { x: 0, y: 0, from: null };
canvas.addEventListener('pointerdown', (e) => { tilt.from = { x: e.clientX, y: e.clientY }; });
addEventListener('pointerup', () => { tilt.from = null; tilt.x = tilt.y = 0; });
addEventListener('pointermove', (e) => {
  if (!tilt.from || motion.seen) return;
  const r = Math.min(innerWidth, innerHeight) / 2;
  tilt.x = Math.max(-1, Math.min(1, (e.clientX - tilt.from.x) / r));
  tilt.y = Math.max(-1, Math.min(1, -(e.clientY - tilt.from.y) / r));
});

// ---------- 音效 ----------
let audio = null;
let lastSplat = 0, noiseBuf = null;
// 黏土撞牆：低通濾過的短噪音＋很低的悶響，聽起來像「啪」
function splat(strength) {
  if (!audio) return;
  const now = audio.currentTime;
  if (now - lastSplat < 0.12) return;
  lastSplat = now;
  if (!noiseBuf) {
    noiseBuf = audio.createBuffer(1, audio.sampleRate * 0.2, audio.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
  }
  const vol = Math.min(0.9, strength * 0.08);
  const src = audio.createBufferSource(); src.buffer = noiseBuf;
  const lp = audio.createBiquadFilter(); lp.type = 'lowpass';
  lp.frequency.setValueAtTime(900 + Math.random() * 400, now);
  lp.frequency.exponentialRampToValueAtTime(150, now + 0.15);
  const g1 = audio.createGain(); g1.gain.value = vol;
  src.connect(lp).connect(g1).connect(audio.destination);
  src.start(now);
  const osc = audio.createOscillator(), g2 = audio.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(110, now);
  osc.frequency.exponentialRampToValueAtTime(45, now + 0.12);
  g2.gain.setValueAtTime(vol * 0.8, now);
  g2.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
  osc.connect(g2).connect(audio.destination);
  osc.start(now); osc.stop(now + 0.16);
}

// ---------- 主迴圈 ----------
const readout = document.getElementById('readout');
let lastT = performance.now();
let ouchUntil = 0;
const acc = [0, 0, 0];

function frame(t) {
  requestAnimationFrame(frame);
  const dt = Math.min((t - lastT) / 1000, 1 / 30);
  lastT = t;
  const k = settings.gain;
  if (motion.seen) {
    for (let i = 0; i < 3; i++) acc[i] = (motion.shake[i] + motion.grav[i]) * k;
  } else {
    // 電腦：假裝手機平放，拖曳＝傾斜
    acc[0] = tilt.x * G * k; acc[1] = tilt.y * G * k; acc[2] = -G * k;
  }
  // 固定步長：手感不隨手機幀率改變
  accum += dt;
  let impact = 0, steps = 0;
  while (accum >= STEP && steps < 24) { impact = Math.max(impact, body.step(STEP, acc, collideBox)); accum -= STEP; steps++; }
  if (steps === 24) accum = 0;

  const hard = 2.2 * Math.sqrt(k);
  if (impact > hard * 0.5) splat(impact / Math.sqrt(k));
  if (impact > hard * 1.6) ouchUntil = t + 450;
  setMood(t < ouchUntil ? 'ouch' : 'happy');

  syncMesh();
  renderer.render(scene, camera);
  if (readout && !readout.hidden) {
    readout.textContent = motion.seen
      ? `搖晃 (${motion.shake.map((n) => n.toFixed(1)).join(', ')})  重力 (${motion.grav.map((n) => n.toFixed(1)).join(', ')}) m/s²`
      : '沒有加速度計：拖曳＝把手機往那邊傾斜';
  }
}

// ---------- 開始按鈕（iOS 必須在點擊當下要求權限）----------
document.getElementById('start').addEventListener('click', async () => {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) { audio = new AC(); await audio.resume(); }
  } catch { /* 沒聲音也能玩 */ }
  try {
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      const r = await DeviceMotionEvent.requestPermission();
      if (r !== 'granted') alert('沒有拿到動作感應權限，只能用手指拖曳來搖。');
    }
  } catch (err) {
    console.warn(err);
  }
  addEventListener('devicemotion', onMotion);
  document.getElementById('intro').hidden = true;
  setTimeout(() => { plasticReady = true; body.plasticity = plasticSetting; }, 1500);
});

// ---------- 設定面板 ----------
function bindRange(id, get, set) {
  const el = document.getElementById(id), out = document.getElementById(id + '-v');
  el.value = get();
  out.textContent = el.value;
  el.addEventListener('input', () => { set(parseFloat(el.value)); out.textContent = el.value; });
}
bindRange('gain', () => settings.gain, (v) => { settings.gain = v; });
bindRange('stiff', () => body.stiffness, (v) => { body.stiffness = v; });
bindRange('plastic', () => plasticSetting, (v) => { plasticSetting = v; if (plasticReady) body.plasticity = v; });
bindRange('grip', () => body.friction, (v) => { body.friction = v; });
bindRange('bounce', () => body.restitution, (v) => { body.restitution = v; });
document.getElementById('reshape').addEventListener('click', () => body.reshape());
document.getElementById('invert').addEventListener('change', (e) => { settings.invert = e.target.checked; });
document.getElementById('debug').addEventListener('change', (e) => { readout.hidden = !e.target.checked; });

window.squishead = { body }; // 除錯用
syncMesh();
requestAnimationFrame(frame);
