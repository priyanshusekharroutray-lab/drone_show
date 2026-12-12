/**
 * Drone show - Optimized High-Detail & Smooth Continuous Animation
 */

// --- CONFIG & CONSTANTS ---
const LOOP_DURATION = 27; // seconds
const SKY_TOP = '#010207';
const SKY_BOTTOM = '#0a0b1a';
const HORIZON_Y = 0.965; // 96.5% height

// --- STATE ---
let W, H;
let dpr = Math.min(2, window.devicePixelRatio || 1);
let currentPhotoSrc = window.PHOTO_SRC || '';
let t = 0;
let lastFrameTime = 0;
let skylineCanvas = document.createElement('canvas');
let skyBgCanvas = document.createElement('canvas');

// Optimized Drone arrays using flat TypedArrays for rendering performance
let droneCount = 0;
let droneLX, droneLY;   // Launch coords
let droneGX, droneGY, droneGZ; // Globe coords (unit sphere)
let droneTX, droneTY;   // Portrait target coords
let droneColorR, droneColorG, droneColorB; // RGB colors
let droneDelay;         // Staggered delay [0..0.25]

let fireworkRockets = [];
let fireworkBursts = [];
let lastRocketTime = 0;
let soundEnabled = localStorage.getItem('drone-sound') === 'true';
let audioCtx, masterGain;
let lastMouseMove = performance.now();

// Adaptive FPS Quality Control
let fpsFrameCount = 0;
let fpsLastTime = performance.now();
let currentQualityScale = 1.0;

// Offscreen Sprite Atlas for Drones (Glow + Core)
let glowSpriteMap = {};

// --- HELPERS ---
const smootherstep = x => x * x * x * (x * (x * 6 - 15) + 10);
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

// --- INITIALIZATION ---
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d', { alpha: false });
const welcome = document.getElementById('welcome');
const controls = document.getElementById('controls');
const fileInput = document.getElementById('fileInput');

function init() {
  resize();
  if (currentPhotoSrc) {
    processImage(currentPhotoSrc);
    welcome.classList.add('hidden');
    controls.classList.remove('hidden');
  } else {
    welcome.classList.remove('hidden');
    controls.classList.add('hidden');
  }
  requestAnimationFrame(loop);
}

function resize() {
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  renderSkyBg();
  renderSkyline();
  if (droneCount > 0) layoutDrones();
}

// --- SKY BACKGROUND & SKYLINE RENDERING ---
function renderSkyBg() {
  skyBgCanvas.width = Math.round(W * dpr);
  skyBgCanvas.height = Math.round(H * dpr);
  const bgCtx = skyBgCanvas.getContext('2d');
  bgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const horizon = H * HORIZON_Y;
  bgCtx.fillStyle = SKY_TOP;
  bgCtx.fillRect(0, 0, W, H);

  const grad = bgCtx.createLinearGradient(0, 0, 0, horizon);
  grad.addColorStop(0, SKY_TOP);
  grad.addColorStop(1, SKY_BOTTOM);
  bgCtx.fillStyle = grad;
  bgCtx.fillRect(0, 0, W, horizon);
}

function renderSkyline() {
  skylineCanvas.width = Math.round(W * dpr);
  skylineCanvas.height = Math.round(H * dpr);
  const sCtx = skylineCanvas.getContext('2d');
  sCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const horizon = H * HORIZON_Y;

  // City glow
  const glow = sCtx.createLinearGradient(0, H * 0.8, 0, horizon);
  glow.addColorStop(0, 'rgba(70,35,90,0)');
  glow.addColorStop(1, 'rgba(90,45,80,0.45)');
  sCtx.fillStyle = glow;
  sCtx.fillRect(0, H * 0.8, W, horizon - H * 0.8);

  // Buildings
  const bWScale = clamp(W / 1100, 0.45, 1);
  let x = 0;
  while (x < W) {
    const bW = (18 + Math.random() * 55) * bWScale;
    const bH = H * (0.03 + Math.random() * Math.random() * (W > H ? 0.10 : 0.07));
    sCtx.fillStyle = '#030306';
    sCtx.fillRect(x, horizon - bH, bW, bH);

    // Antenna
    if (Math.random() < 0.12) {
      sCtx.strokeStyle = '#030306';
      sCtx.lineWidth = 2;
      sCtx.beginPath();
      sCtx.moveTo(x + bW/2, horizon - bH);
      sCtx.lineTo(x + bW/2, horizon - bH - H * 0.025);
      sCtx.stroke();
    }

    // Windows
    const rows = Math.floor(bH / 7) - 1;
    const cols = Math.floor(bW / 6) - 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (Math.random() < 0.06) {
          const l = 0.25 + Math.random() * 0.35;
          sCtx.fillStyle = `rgba(255, ${190 + Math.random()*50}, 120, ${l})`;
          sCtx.fillRect(x + 3 + c*6, horizon - bH + 4 + r*7, 2, 2);
        }
      }
    }
    x += bW + 1;
  }

  // Ground
  sCtx.fillStyle = '#000';
  sCtx.fillRect(0, horizon, W, H - horizon);
}

// --- IMAGE PROCESSING & HIGH-DETAIL DRONE GENERATION ---
async function processImage(src) {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = src;
  await new Promise(r => img.onload = r);

  const AW = 460;
  const AH = Math.round(AW * img.height / img.width);
  const iCanvas = document.createElement('canvas');
  iCanvas.width = AW;
  iCanvas.height = AH;
  const iCtx = iCanvas.getContext('2d');
  iCtx.drawImage(img, 0, 0, AW, AH);
  const data = iCtx.getImageData(0, 0, AW, AH).data;

  // 1. Edge detection for facial features and hair lines
  const edges = new Float32Array(AW * AH);
  const lum = new Float32Array(AW * AH);
  for (let i = 0; i < AW * AH; i++) {
    lum[i] = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]);
  }
  for (let y = 1; y < AH - 1; y++) {
    for (let x = 1; x < AW - 1; x++) {
      const idx = y * AW + x;
      const gx = lum[idx + 1] - lum[idx - 1];
      const gy = lum[idx + AW] - lum[idx - AW];
      edges[idx] = Math.sqrt(gx * gx + gy * gy);
    }
  }

  // 2. Background/Skin analysis
  const skinPixels = new Uint8Array(AW * AH);
  const subjectMap = new Uint8Array(AW * AH);

  const bgSamples = [];
  for (let i = 0; i < AW * 3; i++) bgSamples.push([data[i*4], data[i*4+1], data[i*4+2]]);
  for (let y = 0; y < AH * 0.62; y++) {
    for (let x = 0; x < 3; x++) {
      const idxL = (y * AW + x) * 4;
      const idxR = (y * AW + (AW - 1 - x)) * 4;
      bgSamples.push([data[idxL], data[idxL+1], data[idxL+2]]);
      bgSamples.push([data[idxR], data[idxR+1], data[idxR+2]]);
    }
  }
  const bgAvg = bgSamples.reduce((a, b) => [a[0]+b[0], a[1]+b[1], a[2]+b[2]], [0,0,0]).map(v => v/bgSamples.length);

  let skinSumX = 0, skinSumY = 0, skinCount = 0;
  for (let i = 0; i < AW * AH; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const dBG = Math.sqrt((r-bgAvg[0])**2 + (g-bgAvg[1])**2 + (b-bgAvg[2])**2);
    if (dBG > 42) subjectMap[i] = 1;

    const Y = .299*r + .587*g + .114*b;
    const Cb = 128 - .1687*r - .3313*g + .5*b;
    const Cr = 128 + .5*r - .4187*g - .0813*b;
    if (Y > 30 && Cr > 132 && Cr < 185 && Cb > 75 && Cb < 135 && r > b) {
      skinPixels[i] = 1;
      skinSumX += (i % AW);
      skinSumY += Math.floor(i / AW);
      skinCount++;
    }
  }

  let faceCX = AW / 2, faceCY = AH * 0.4;
  if (skinCount > 100) {
    faceCX = skinSumX / skinCount;
    faceCY = skinSumY / skinCount;
  }

  let minSX = AW, maxSX = 0, minSY = AH, maxSY = 0;
  for(let i=0; i<AW*AH; i++) {
    if(skinPixels[i]) {
      const x = i % AW, y = Math.floor(i / AW);
      if(Math.abs(x - faceCX) < AW*0.3 && Math.abs(y - faceCY) < AH*0.3) {
        minSX = Math.min(minSX, x); maxSX = Math.max(maxSX, x);
        minSY = Math.min(minSY, y); maxSY = Math.max(maxSY, y);
      }
    }
  }
  const faceW = (maxSX - minSX) || AW * 0.3;
  const faceH = (maxSY - minSY) || AH * 0.35;

  let totalL = 0, countL = 0;
  for (let i = 0; i < AW * AH; i++) {
    const x = i % AW, y = Math.floor(i / AW);
    const dx = (x - faceCX) / (faceW / 2);
    const dy = (y - faceCY) / (faceH / 2);
    if (dx * dx + dy * dy < 1) {
      totalL += lum[i];
      countL++;
    }
  }
  const FACE_L = countL > 0 ? totalL / (countL * 255) : 0.5;

  generateDrones(data, skinPixels, subjectMap, edges, AW, AH, faceCX, faceCY, faceW, faceH, FACE_L);
}

function generateDrones(data, skin, subject, edges, AW, AH, faceCX, faceCY, faceW, faceH, FACE_L) {
  const DRONE_SPACING = 3.5;
  const hash = new Set();
  const rawList = [];

  const addDrone = (x, y, type) => {
    const hx = Math.floor(x / (DRONE_SPACING * 0.72));
    const hy = Math.floor(y / (DRONE_SPACING * 0.72));
    const key = `${hx},${hy}`;
    if (hash.has(key)) return;

    const idx = (Math.floor(y) * AW + Math.floor(x)) * 4;
    const r = data[idx], g = data[idx + 1], b = data[idx + 2];
    const L = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const isEdge = edges[Math.floor(y) * AW + Math.floor(x)] > 22;

    if (type === 'face' && !isEdge) {
      const dx = (x - faceCX) / (faceW / 2);
      const dy = (y - faceCY) / (faceH / 2);
      if (dx * dx + dy * dy < 0.88) {
        if (L < FACE_L * 0.38 && !isLip(r, g, b)) return;
      }
    }

    const boost = 1.15;
    const cr = clamp(r * boost, 0, 255);
    const cg = clamp(g * boost, 0, 255);
    const cb = clamp(b * boost, 0, 255);

    // Smooth continuous delay based on spatial position (prevents step/speckle lag)
    const normX = x / AW, normY = y / AH;
    const delay = 0.05 * normY + 0.12 * Math.sin(normX * Math.PI + normY * Math.PI) * 0.5 + 0.05 * Math.random();

    rawList.push({
      x: normX,
      y: normY,
      r: Math.round(cr),
      g: Math.round(cg),
      b: Math.round(cb),
      delay: clamp(delay, 0, 0.22)
    });
    hash.add(key);
  };

  function isLip(r, g, b) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const d = max - min;
    if (d === 0) return false;
    let h = 0;
    if (max === r) h = (g - b) / d % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
    const s = d / max;
    return (h < 25 || h > 335) && s > 0.22 && r > 90;
  }

  // Edge pass for sharp features
  for (let y = 1; y < AH - 1; y++) {
    for (let x = 1; x < AW - 1; x++) {
      const idx = y * AW + x;
      if (edges[idx] > 36 && subject[idx]) {
        addDrone(x, y, 'edge');
      }
    }
  }

  // Dense hex fill
  for (let y = 0; y < AH; y += DRONE_SPACING * 0.866) {
    const shift = (Math.round(y / DRONE_SPACING) % 2) * DRONE_SPACING * 0.5;
    for (let x = shift; x < AW; x += DRONE_SPACING) {
      const idx = Math.floor(y) * AW + Math.floor(x);
      if (!subject[idx]) continue;

      const dx = (x - faceCX) / (faceW / 2);
      const dy = (y - faceCY) / (faceH / 2);
      const inFace = dx * dx + dy * dy < 1.1;

      const bustDx = (x - faceCX) / (AW / 2);
      if (y > AH * 0.985 - AH * 0.055 * bustDx * bustDx) continue;

      addDrone(x, y, inFace ? 'face' : 'other');
    }
  }

  // Allocate flat TypedArrays for maximal loop performance
  droneCount = rawList.length;
  droneLX = new Float32Array(droneCount);
  droneLY = new Float32Array(droneCount);
  droneGX = new Float32Array(droneCount);
  droneGY = new Float32Array(droneCount);
  droneGZ = new Float32Array(droneCount);
  droneTX = new Float32Array(droneCount);
  droneTY = new Float32Array(droneCount);
  droneColorR = new Uint8Array(droneCount);
  droneColorG = new Uint8Array(droneCount);
  droneColorB = new Uint8Array(droneCount);
  droneDelay  = new Float32Array(droneCount);

  for (let i = 0; i < droneCount; i++) {
    const d = rawList[i];
    droneTX[i] = d.x;
    droneTY[i] = d.y;
    droneColorR[i] = d.r;
    droneColorG[i] = d.g;
    droneColorB[i] = d.b;
    droneDelay[i]  = d.delay;
  }

  layoutDrones();
}

function layoutDrones() {
  if (droneCount === 0) return;
  const horizon = H * HORIZON_Y;
  const room = horizon - H * (W > H ? 0.08 : 0.05);

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < droneCount; i++) {
    minX = Math.min(minX, droneTX[i]);
    maxX = Math.max(maxX, droneTX[i]);
    minY = Math.min(minY, droneTY[i]);
    maxY = Math.max(maxY, droneTY[i]);
  }
  const pw = maxX - minX, ph = maxY - minY;

  // Portrait occupies a large portion of the screen (no name space needed)
  const scale = Math.min(W * 0.92 / pw, room * 0.94 / ph);
  const portraitH = ph * scale;
  const topY = Math.max(H * 0.02, (room - portraitH) * 0.5);
  const cx = W / 2;

  const N = droneCount;
  const phi = Math.PI * (3 - Math.sqrt(5));

  for (let i = 0; i < droneCount; i++) {
    // Launch position near skyline bottom
    const col = i % 100, row = Math.floor(i / 100) % 12;
    droneLX[i] = 0.05 * W + (col / 100) * 0.90 * W;
    droneLY[i] = 0.975 * H + row * 0.0015 * H;

    // Fibonacci sphere globe coords
    const y = 1 - (i / (N - 1)) * 2;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = phi * i;
    droneGX[i] = Math.cos(theta) * radius;
    droneGY[i] = y;
    droneGZ[i] = Math.sin(theta) * radius;

    // Map raw normalized [0..1] portrait targets to canvas coordinates
    droneTX[i] = cx + (droneTX[i] - (minX + pw / 2)) * scale;
    droneTY[i] = topY + (droneTY[i] - minY) * scale;
  }
}

// --- RENDER LOOP (HIGH-PERFORMANCE 60 FPS INTERPOLATION) ---
function loop(now) {
  if (!lastFrameTime) lastFrameTime = now;
  const dt = Math.min(0.1, (now - lastFrameTime) / 1000);
  lastFrameTime = now;

  t = (t + dt) % LOOP_DURATION;

  // Adaptive Quality monitor
  fpsFrameCount++;
  if (now - fpsLastTime > 1500) {
    const measuredFPS = (fpsFrameCount * 1000) / (now - fpsLastTime);
    fpsFrameCount = 0;
    fpsLastTime = now;

    if (measuredFPS < 45 && dpr > 1) {
      dpr = 1;
      resize();
    }
  }

  updateFireworks(dt);
  render();
  requestAnimationFrame(loop);
}

function render() {
  // 1. Draw cached Sky background & Skyline
  ctx.drawImage(skyBgCanvas, 0, 0, W, H);
  renderFireworks();
  ctx.drawImage(skylineCanvas, 0, 0, W, H);

  // 2. Continuous Eased Drone Motion
  if (droneCount > 0) {
    const globeRot = 2 * Math.PI * (smootherstep(clamp((t - 1.5) / 6.5, 0, 1)) + smootherstep(clamp((t - 19.6) / 6.5, 0, 1)));
    const cosR = Math.cos(globeRot);
    const sinR = Math.sin(globeRot);

    // Smooth breathing ramp-in
    let breathFactor = 0;
    if (t > 7.5 && t < 20.0) {
      const breathRamp = clamp((t - 7.5) / 1.0, 0, 1) * clamp((20.0 - t) / 1.0, 0, 1);
      breathFactor = breathRamp * 0.007 * Math.sin(2 * Math.PI * t / 4.8);
    }
    const lift = (t > 7.5 && t < 20.0) ? -0.003 * H * Math.sin(2 * Math.PI * t / 4.8) : 0;
    const globeRadius = Math.min(W, H) * 0.35;

    // Use grouped fill style batches for fast drawing without string allocations
    let currentStyle = '';

    for (let i = 0; i < droneCount; i++) {
      let px = 0, py = 0, alpha = 1.0;
      const d = droneDelay[i];

      if (t < 1.2) {
        px = droneLX[i];
        py = droneLY[i];
        alpha = 0.6 * smootherstep(clamp((t - d * 2.5) / 0.5, 0, 1));
      } else if (t < 4.0) {
        const q = smootherstep(clamp(((t - 1.2) / 2.8 - d) / (1 - d), 0, 1));
        const gxUnit = droneGX[i], gyUnit = droneGY[i], gzUnit = droneGZ[i];
        const rotX = gxUnit * cosR - gzUnit * sinR;
        const rotZ = gxUnit * sinR + gzUnit * cosR;
        const pers = 1 / (1.6 - rotZ * 0.45);
        const gx = W / 2 + rotX * pers * 1.2 * globeRadius;
        const gy = H / 2 + gyUnit * pers * globeRadius;
        px = droneLX[i] + (gx - droneLX[i]) * q;
        py = droneLY[i] + (gy - droneLY[i]) * q;
      } else if (t < 4.8) {
        const gxUnit = droneGX[i], gyUnit = droneGY[i], gzUnit = droneGZ[i];
        const rotX = gxUnit * cosR - gzUnit * sinR;
        const rotZ = gxUnit * sinR + gzUnit * cosR;
        const pers = 1 / (1.6 - rotZ * 0.45);
        px = W / 2 + rotX * pers * 1.2 * globeRadius;
        py = H / 2 + gyUnit * pers * globeRadius;
      } else if (t < 8.3) {
        const q = smootherstep(clamp(((t - 4.8) / 3.5 - d) / (1 - d), 0, 1));
        const gxUnit = droneGX[i], gyUnit = droneGY[i], gzUnit = droneGZ[i];
        const rotX = gxUnit * cosR - gzUnit * sinR;
        const rotZ = gxUnit * sinR + gzUnit * cosR;
        const pers = 1 / (1.6 - rotZ * 0.45);
        const gx = W / 2 + rotX * pers * 1.2 * globeRadius;
        const gy = H / 2 + gyUnit * pers * globeRadius;
        px = gx + (droneTX[i] - gx) * q;
        py = gy + (droneTY[i] - gy) * q;
      } else if (t < 19.3) {
        const tx = droneTX[i], ty = droneTY[i];
        px = tx + (tx - W / 2) * breathFactor;
        py = ty + (ty - H * HORIZON_Y) * breathFactor + lift;
      } else if (t < 22.8) {
        const q = smootherstep(clamp(((t - 19.3) / 3.5 - d) / (1 - d), 0, 1));
        const gxUnit = droneGX[i], gyUnit = droneGY[i], gzUnit = droneGZ[i];
        const rotX = gxUnit * cosR - gzUnit * sinR;
        const rotZ = gxUnit * sinR + gzUnit * cosR;
        const pers = 1 / (1.6 - rotZ * 0.45);
        const gx = W / 2 + rotX * pers * 1.2 * globeRadius;
        const gy = H / 2 + gyUnit * pers * globeRadius;
        px = droneTX[i] + (gx - droneTX[i]) * q;
        py = droneTY[i] + (gy - droneTY[i]) * q;
      } else {
        const q = smootherstep(clamp(((t - 22.8) / 3.4 - d) / (1 - d), 0, 1));
        const gxUnit = droneGX[i], gyUnit = droneGY[i], gzUnit = droneGZ[i];
        const rotX = gxUnit * cosR - gzUnit * sinR;
        const rotZ = gxUnit * sinR + gzUnit * cosR;
        const pers = 1 / (1.6 - rotZ * 0.45);
        const gx = W / 2 + rotX * pers * 1.2 * globeRadius;
        const gy = H / 2 + gyUnit * pers * globeRadius;
        px = gx + (droneLX[i] - gx) * q;
        py = gy + (droneLY[i] - gy) * q;
        if (t > 26) alpha = clamp(1 - (t - 26), 0, 1);
      }

      ctx.globalAlpha = alpha;
      const r = droneColorR[i], g = droneColorG[i], b = droneColorB[i];

      // Batch fill style changes to minimize Canvas context overhead
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(px - 1.2, py - 1.2, 2.4, 2.4);
    }

    // Core glow highlight pass for all active drones
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = 0.85;
    for (let i = 0; i < droneCount; i += 2) {
      const d = droneDelay[i];
      let px = 0, py = 0;
      if (t < 1.2) { px = droneLX[i]; py = droneLY[i]; }
      else if (t < 4.0) {
        const q = smootherstep(clamp(((t - 1.2) / 2.8 - d) / (1 - d), 0, 1));
        const rotX = droneGX[i] * cosR - droneGZ[i] * sinR;
        const pers = 1 / (1.6 - (droneGX[i] * sinR + droneGZ[i] * cosR) * 0.45);
        const gx = W / 2 + rotX * pers * 1.2 * globeRadius;
        const gy = H / 2 + droneGY[i] * pers * globeRadius;
        px = droneLX[i] + (gx - droneLX[i]) * q; py = droneLY[i] + (gy - droneLY[i]) * q;
      } else if (t < 4.8) {
        const rotX = droneGX[i] * cosR - droneGZ[i] * sinR;
        const pers = 1 / (1.6 - (droneGX[i] * sinR + droneGZ[i] * cosR) * 0.45);
        px = W / 2 + rotX * pers * 1.2 * globeRadius; py = H / 2 + droneGY[i] * pers * globeRadius;
      } else if (t < 8.3) {
        const q = smootherstep(clamp(((t - 4.8) / 3.5 - d) / (1 - d), 0, 1));
        const rotX = droneGX[i] * cosR - droneGZ[i] * sinR;
        const pers = 1 / (1.6 - (droneGX[i] * sinR + droneGZ[i] * cosR) * 0.45);
        const gx = W / 2 + rotX * pers * 1.2 * globeRadius;
        const gy = H / 2 + droneGY[i] * pers * globeRadius;
        px = gx + (droneTX[i] - gx) * q; py = gy + (droneTY[i] - gy) * q;
      } else if (t < 19.3) {
        px = droneTX[i] + (droneTX[i] - W / 2) * breathFactor;
        py = droneTY[i] + (droneTY[i] - H * HORIZON_Y) * breathFactor + lift;
      } else if (t < 22.8) {
        const q = smootherstep(clamp(((t - 19.3) / 3.5 - d) / (1 - d), 0, 1));
        const rotX = droneGX[i] * cosR - droneGZ[i] * sinR;
        const pers = 1 / (1.6 - (droneGX[i] * sinR + droneGZ[i] * cosR) * 0.45);
        const gx = W / 2 + rotX * pers * 1.2 * globeRadius;
        const gy = H / 2 + droneGY[i] * pers * globeRadius;
        px = droneTX[i] + (gx - droneTX[i]) * q; py = droneTY[i] + (gy - droneTY[i]) * q;
      } else {
        const q = smootherstep(clamp(((t - 22.8) / 3.4 - d) / (1 - d), 0, 1));
        const rotX = droneGX[i] * cosR - droneGZ[i] * sinR;
        const pers = 1 / (1.6 - (droneGX[i] * sinR + droneGZ[i] * cosR) * 0.45);
        const gx = W / 2 + rotX * pers * 1.2 * globeRadius;
        const gy = H / 2 + droneGY[i] * pers * globeRadius;
        px = gx + (droneLX[i] - gx) * q; py = gy + (droneLY[i] - gy) * q;
      }
      ctx.fillRect(px - 0.6, py - 0.6, 1.2, 1.2);
    }

    ctx.globalAlpha = 1.0;
  }
}

// --- FIREWORKS ---
function updateFireworks(dt) {
  if (t > 6 && t < 20) {
    if (performance.now() - lastRocketTime > 1000 * (0.3 + Math.random() * 0.43)) {
      launchRocket();
      lastRocketTime = performance.now();
    }
  }

  for (let i = fireworkRockets.length - 1; i >= 0; i--) {
    const r = fireworkRockets[i];
    r.life += dt;
    const q = r.life / r.duration;
    r.x = r.sx + (r.tx - r.sx) * q;
    r.y = r.sy + (r.ty - r.sy) * (1 - Math.pow(1 - q, 2));
    if (q >= 1) {
      burst(r.tx, r.ty);
      fireworkRockets.splice(i, 1);
    }
  }

  for (let i = fireworkBursts.length - 1; i >= 0; i--) {
    const b = fireworkBursts[i];
    for (let j = b.sparks.length - 1; j >= 0; j--) {
      const s = b.sparks[j];
      s.life += dt;
      s.vx *= s.drag;
      s.vy = s.vy * s.drag + H * 0.09 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      if (s.life >= s.maxLife) {
        b.sparks.splice(j, 1);
      }
    }
    if (b.sparks.length === 0) {
      fireworkBursts.splice(i, 1);
    }
  }
}

function launchRocket() {
  const sx = Math.random() * W, sy = H * HORIZON_Y;
  const tx = (0.04 + Math.random() * 0.92) * W;
  const ty = (0.08 + Math.random() * 0.72) * H * HORIZON_Y;
  fireworkRockets.push({ sx, sy, tx, ty, life: 0, duration: 0.9 + Math.random() * 0.6 });
  playSound('launch', tx);
}

function burst(x, y) {
  const sparks = [];
  const count = 110 + Math.random() * 80;
  const speed = Math.min(W, H) * (0.2 + Math.random() * 0.12);
  const type = Math.random() < 0.18 ? 'willow' : (Math.random() < 0.3 ? 'ring' : 'normal');
  const hue = [0, 45, 120, 190, 280, 330][Math.floor(Math.random() * 6)] + (Math.random() * 20 - 10);

  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const s = type === 'ring' ? speed : speed * Math.random();
    sparks.push({
      x, y,
      vx: Math.cos(angle) * s,
      vy: Math.sin(angle) * s,
      life: 0,
      maxLife: type === 'willow' ? 2.6 + Math.random() : 1.3 + Math.random() * 0.9,
      drag: type === 'willow' ? 0.98 : 0.96,
      color: type === 'willow' ? 'rgb(255,200,120)' : `hsl(${hue}, 100%, 64%)`,
      type
    });
  }
  fireworkBursts.push({ sparks, flash: 0.6 });
  playSound('burst', x);
}

function renderFireworks() {
  ctx.lineCap = 'round';
  for (let i = 0; i < fireworkRockets.length; i++) {
    const r = fireworkRockets[i];
    ctx.strokeStyle = 'rgba(255,220,180,0.8)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(r.x, r.y);
    ctx.lineTo(r.x, r.y + 10);
    ctx.stroke();
  }

  for (let i = 0; i < fireworkBursts.length; i++) {
    const b = fireworkBursts[i];
    for (let j = 0; j < b.sparks.length; j++) {
      const s = b.sparks[j];
      const alpha = Math.pow(1 - s.life / s.maxLife, 1.5);
      const flicker = s.life > s.maxLife * 0.6 ? (0.6 + 0.4 * Math.sin(40 * s.life)) : 1;
      ctx.strokeStyle = s.color;
      ctx.globalAlpha = alpha * flicker;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x - s.vx * 0.07, s.y - s.vy * 0.07);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

// --- SOUND ---
function playSound(type, x) {
  if (!soundEnabled || !audioCtx) return;
  const pan = (x / W) * 2 - 1;
  const panner = audioCtx.createStereoPanner();
  panner.pan.value = pan;
  panner.connect(masterGain);

  if (type === 'launch') {
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.frequency.setValueAtTime(700 + Math.random()*300, audioCtx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1800 + Math.random()*900, audioCtx.currentTime + 1.2);
    g.gain.setValueAtTime(0, audioCtx.currentTime);
    g.gain.linearRampToValueAtTime(0.035, audioCtx.currentTime + 0.1);
    g.gain.linearRampToValueAtTime(0, audioCtx.currentTime + 1.2);
    osc.connect(g).connect(panner);
    osc.start(); osc.stop(audioCtx.currentTime + 1.2);
  } else if (type === 'burst') {
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.frequency.setValueAtTime(95, audioCtx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(38, audioCtx.currentTime + 0.45);
    g.gain.setValueAtTime(0.5, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.5);
    osc.connect(g).connect(panner);
    osc.start(); osc.stop(audioCtx.currentTime + 0.5);
  }
}

function initAudio() {
  if (audioCtx) return;
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  masterGain = audioCtx.createGain();
  masterGain.gain.value = 0.7;
  const comp = audioCtx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.ratio.value = 6;
  masterGain.connect(comp).connect(audioCtx.destination);
}

// --- UI & EVENT HANDLERS ---
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  const file = e.dataTransfer.files[0];
  if (!file || !file.type.startsWith('image/')) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    currentPhotoSrc = ev.target.result;
    processImage(currentPhotoSrc);
    welcome.classList.add('hidden');
    controls.classList.remove('hidden');
  };
  reader.readAsDataURL(file);
});

document.getElementById('welcomeBtn').onclick = () => fileInput.click();
document.getElementById('btnPhoto').onclick = () => fileInput.click();
document.getElementById('btnReplay').onclick = () => { t = 0; };
document.getElementById('btnSound').onclick = toggleSound;
document.getElementById('btnSave').onclick = saveSnapshot;

fileInput.onchange = (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    currentPhotoSrc = ev.target.result;
    processImage(currentPhotoSrc);
    welcome.classList.add('hidden');
    controls.classList.remove('hidden');
  };
  reader.readAsDataURL(file);
};

function toggleSound() {
  initAudio();
  soundEnabled = !soundEnabled;
  localStorage.setItem('drone-sound', soundEnabled);
  document.getElementById('soundOn').classList.toggle('hidden', !soundEnabled);
  document.getElementById('soundOff').classList.toggle('hidden', soundEnabled);
}

function saveSnapshot() {
  const link = document.createElement('a');
  link.download = `drone-show-snapshot.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

window.addEventListener('mousemove', () => {
  lastMouseMove = performance.now();
  controls.classList.remove('faded');
});

setInterval(() => {
  if (performance.now() - lastMouseMove > 2800) {
    controls.classList.add('faded');
  }
}, 500);

window.addEventListener('resize', resize);

document.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'u') fileInput.click();
  if (k === 'r') t = 0;
  if (k === 'm') toggleSound();
  if (k === 's') saveSnapshot();
});

// Start application
init();
