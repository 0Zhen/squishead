import * as THREE from 'three';
import { SoftBody } from './softbody.js';
import { drawFace } from './face.js';

// 世界座標＝手機螢幕座標：x 向右、y 向上、z 朝螢幕外（跟 DeviceMotion 的裝置座標一致）
const HY = 1.6, HZ = 0.7;
const HEAD_R = 0.62;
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

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf3ece4);
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 50);

scene.add(new THREE.HemisphereLight(0xffffff, 0xd8c8b8, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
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
const geo = new THREE.SphereGeometry(HEAD_R, 40, 30);
geo.scale(1.06, 0.96, 0.9); // Q 版：略寬、略扁
const pos = geo.attributes.position;

// SphereGeometry 在接縫與兩極有重複頂點；物理只用不重複的點
const keyToParticle = new Map();
const vertToParticle = new Uint32Array(pos.count);
const rest = [];
for (let i = 0; i < pos.count; i++) {
  const key = `${pos.getX(i).toFixed(4)},${pos.getY(i).toFixed(4)},${pos.getZ(i).toFixed(4)}`;
  let p = keyToParticle.get(key);
  if (p === undefined) {
    p = rest.length / 3;
    keyToParticle.set(key, p);
    rest.push(pos.getX(i), pos.getY(i), pos.getZ(i));
  }
  vertToParticle[i] = p;
}
const body = new SoftBody(rest);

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

const head = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: faceTex, roughness: 0.55 }));
head.castShadow = true;
scene.add(head);

function syncMesh() {
  const x = body.x;
  for (let i = 0; i < pos.count; i++) {
    const p = vertToParticle[i] * 3;
    pos.setXYZ(i, x[p], x[p + 1], x[p + 2]);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
}

// ---------- 版面 ----------
const box = [1, HY, HZ];
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  box[0] = Math.max(HY * camera.aspect, HEAD_R * 1.3);
  const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
  const fitH = Math.max(HY, box[0] / camera.aspect);
  camera.position.set(0, 0, HZ + fitH / Math.tan(halfFov));
  camera.updateProjectionMatrix();
  boxMesh.scale.set(box[0] * 2, box[1] * 2, box[2] * 2);
  edges.scale.copy(boxMesh.scale);
}
addEventListener('resize', resize);
resize();

// ---------- 輸入：加速度計 ----------
const G = 9.81;
const motion = { ax: 0, ay: -G, az: 0, seen: false }; // 頭感受到的加速度（m/s²，螢幕座標）

function onMotion(e) {
  const a = e.accelerationIncludingGravity;
  if (!a || a.x === null) return;
  // 物體在手機座標系裡感受到的「有效重力」＝ −(手機的固有加速度)
  let x = -a.x, y = -a.y, z = -a.z;
  if (settings.invert) { x = -x; y = -y; z = -z; }
  // 手機橫放時，把裝置座標轉成螢幕座標
  const ang = THREE.MathUtils.degToRad(screen.orientation ? screen.orientation.angle : (window.orientation || 0));
  const c = Math.cos(ang), s = Math.sin(ang);
  motion.ax = x * c + y * s;
  motion.ay = -x * s + y * c;
  motion.az = z;
  motion.seen = true;
}

// ---------- 輸入：沒有加速度計時（電腦），用拖曳代替搖晃 ----------
const drag = { active: false, last: null, prevV: [0, 0], acc: [0, 0] };
canvas.addEventListener('pointerdown', (e) => { drag.active = true; drag.last = { x: e.clientX, y: e.clientY, t: e.timeStamp }; drag.prevV = [0, 0]; });
addEventListener('pointerup', () => { drag.active = false; });
addEventListener('pointermove', (e) => {
  if (!drag.active || motion.seen) return;
  const dt = Math.max((e.timeStamp - drag.last.t) / 1000, 1 / 240);
  const worldPerPx = (box[1] * 2) / innerHeight;
  const vx = (e.clientX - drag.last.x) / dt * worldPerPx;
  const vy = -(e.clientY - drag.last.y) / dt * worldPerPx;
  // 盒子跟著游標加速 → 頭感受到反方向的慣性
  drag.acc[0] += -(vx - drag.prevV[0]) / dt * 0.5;
  drag.acc[1] += -(vy - drag.prevV[1]) / dt * 0.5;
  drag.prevV = [vx, vy];
  drag.last = { x: e.clientX, y: e.clientY, t: e.timeStamp };
});

// ---------- 音效 ----------
let audio = null;
let lastBoing = 0;
function boing(strength) {
  if (!audio) return;
  const now = audio.currentTime;
  if (now - lastBoing < 0.09) return;
  lastBoing = now;
  const vol = Math.min(0.5, strength * 0.04);
  const osc = audio.createOscillator(), gain = audio.createGain();
  osc.type = 'triangle';
  const f0 = 260 + Math.random() * 120;
  osc.frequency.setValueAtTime(f0 * 1.6, now);
  osc.frequency.exponentialRampToValueAtTime(f0 * 0.5, now + 0.18);
  gain.gain.setValueAtTime(vol, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
  osc.connect(gain).connect(audio.destination);
  osc.start(now); osc.stop(now + 0.25);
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
    acc[0] = motion.ax * k; acc[1] = motion.ay * k; acc[2] = motion.az * k;
  } else {
    acc[0] = drag.acc[0]; acc[1] = -G * k + drag.acc[1]; acc[2] = 0;
    drag.acc[0] = drag.acc[1] = 0;
  }
  // 固定步長：手感不隨手機幀率改變
  accum += dt;
  let impact = 0, steps = 0;
  while (accum >= STEP && steps < 10) { impact = Math.max(impact, body.step(STEP, acc, box)); accum -= STEP; steps++; }
  if (steps === 10) accum = 0;

  const hard = 2.2 * Math.sqrt(k);
  if (impact > hard * 0.5) boing(impact / Math.sqrt(k));
  if (impact > hard * 1.6) ouchUntil = t + 450;
  setMood(t < ouchUntil ? 'ouch' : 'happy');

  syncMesh();
  renderer.render(scene, camera);
  if (readout && !readout.hidden) {
    readout.textContent = motion.seen
      ? `a = (${motion.ax.toFixed(1)}, ${motion.ay.toFixed(1)}, ${motion.az.toFixed(1)}) m/s²`
      : '沒有加速度計：用滑鼠／手指拖曳來搖';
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
bindRange('squish', () => body.squish, (v) => { body.squish = v; });
bindRange('bounce', () => body.restitution, (v) => { body.restitution = v; });
document.getElementById('invert').addEventListener('change', (e) => { settings.invert = e.target.checked; });
document.getElementById('debug').addEventListener('change', (e) => { readout.hidden = !e.target.checked; });

syncMesh();
requestAnimationFrame(frame);
