// Procedural PBR textures generated on canvas (browser only). Keeps the APK small: no texture downloads.
import * as THREE from "three";

function hash(x: number, y: number, seed: number) {
  const s = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
function valueNoise(x: number, y: number, seed: number, period: number) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const w = (i: number) => ((i % period) + period) % period;
  const a = hash(w(xi), w(yi), seed), b = hash(w(xi + 1), w(yi), seed);
  const c = hash(w(xi), w(yi + 1), seed), d = hash(w(xi + 1), w(yi + 1), seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x: number, y: number, seed: number, octaves: number, basePeriod: number) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise(x * freq, y * freq, seed + o, basePeriod * freq);
    norm += amp; amp *= 0.5; freq *= 2;
  }
  return sum / norm;
}

function canvas(size: number) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d")!;
  return { c, ctx, img: ctx.createImageData(size, size) };
}

function heightToNormal(h: Float32Array, size: number, strength: number) {
  const { c, ctx, img } = canvas(size);
  const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)] ?? 0;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      img.data[i] = ((-dx / len) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((dy / len) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
  return c;
}

function tex(c: HTMLCanvasElement, srgb: boolean, anisotropy: number, repeat = 1) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = anisotropy;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return t;
}

export function makeAsphalt(anisotropy: number, size = 1024) {
  const h = new Float32Array(size * size);
  const alb = canvas(size), rough = canvas(size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const large = fbm(x / 128, y / 128, 3, 4, size / 128);
      const grain = hash(x, y, 9);
      const stone = grain > 0.93 ? 0.35 : 0;
      const crack = Math.abs(fbm(x / 64, y / 64, 11, 3, size / 64) - 0.5) < 0.012 ? -0.4 : 0;
      const hv = large * 0.4 + grain * 0.35 + stone + crack;
      h[i] = hv;
      const g = 52 + large * 30 + grain * 26 + stone * 60 + crack * 40;
      const p = i * 4;
      alb.img.data[p] = g; alb.img.data[p + 1] = g * 0.98; alb.img.data[p + 2] = g * 0.95; alb.img.data[p + 3] = 255;
      const r = 200 + grain * 40 - stone * 120 - large * 30;
      rough.img.data[p] = rough.img.data[p + 1] = rough.img.data[p + 2] = r; rough.img.data[p + 3] = 255;
    }
  alb.ctx.putImageData(alb.img, 0, 0);
  rough.ctx.putImageData(rough.img, 0, 0);
  return {
    map: tex(alb.c, true, anisotropy),
    normalMap: tex(heightToNormal(h, size, 3), false, anisotropy),
    roughnessMap: tex(rough.c, false, anisotropy),
  };
}

export function makeConcrete(anisotropy: number, size = 512) {
  const h = new Float32Array(size * size);
  const alb = canvas(size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const n = fbm(x / 64, y / 64, 21, 4, size / 64);
      const joint = x % 128 < 2 || y % 128 < 2 ? -0.5 : 0;
      h[i] = n * 0.3 + hash(x, y, 4) * 0.1 + joint;
      const g = 150 + n * 50 + joint * 90;
      const p = i * 4;
      alb.img.data[p] = g; alb.img.data[p + 1] = g * 0.97; alb.img.data[p + 2] = g * 0.92; alb.img.data[p + 3] = 255;
    }
  alb.ctx.putImageData(alb.img, 0, 0);
  return { map: tex(alb.c, true, anisotropy), normalMap: tex(heightToNormal(h, size, 2), false, anisotropy) };
}

export function makePuddleMask(size = 512) {
  const { c, ctx, img } = canvas(size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const v = fbm(x / 96, y / 96, 42, 5, size / 96) * 255;
      const p = (y * size + x) * 4;
      img.data[p] = img.data[p + 1] = img.data[p + 2] = v; img.data[p + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
  return tex(c, false, 1);
}

export function makeRoadMarkings(anisotropy: number) {
  const c = document.createElement("canvas");
  c.width = 64; c.height = 512;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 64, 512);
  ctx.fillStyle = "rgba(235,232,220,0.92)";
  ctx.fillRect(24, 0, 16, 300);
  const t = tex(c, true, anisotropy);
  t.wrapS = THREE.ClampToEdgeWrapping;
  return t;
}

/** Facade: albedo + roughness (glass windows are smooth, walls rough) + emissive (some lit windows). */
export function makeFacade(anisotropy: number, seed: number) {
  const size = 512;
  const alb = document.createElement("canvas"); alb.width = alb.height = size;
  const rgh = document.createElement("canvas"); rgh.width = rgh.height = size;
  const emi = document.createElement("canvas"); emi.width = emi.height = size;
  const a = alb.getContext("2d")!, r = rgh.getContext("2d")!, e = emi.getContext("2d")!;
  a.fillStyle = "#ffffff"; a.fillRect(0, 0, size, size);
  // subtle wall noise
  for (let i = 0; i < 3000; i++) {
    const v = 200 + hash(i, seed, 1) * 55;
    a.fillStyle = `rgb(${v},${v},${v})`;
    a.fillRect(hash(i, seed, 2) * size, hash(i, seed, 3) * size, 3, 3);
  }
  r.fillStyle = "#e0e0e0"; r.fillRect(0, 0, size, size);
  e.fillStyle = "#000"; e.fillRect(0, 0, size, size);
  const cols = 4, rows = 4, cw = size / cols, rh = size / rows;
  for (let cx = 0; cx < cols; cx++)
    for (let ry = 0; ry < rows; ry++) {
      const x = cx * cw + cw * 0.18, y = ry * rh + rh * 0.2, w = cw * 0.64, h = rh * 0.55;
      a.fillStyle = "#3b4048"; a.fillRect(x - 4, y - 4, w + 8, h + 8);
      a.fillStyle = "#1c2128"; a.fillRect(x, y, w, h);
      a.fillStyle = "#d8d2c8"; a.fillRect(x - 6, y + h + 4, w + 12, 6);
      r.fillStyle = "#101010"; r.fillRect(x, y, w, h);
      if (hash(cx, ry, seed) > 0.78) { e.fillStyle = "#ffcf8a"; e.fillRect(x, y, w, h); }
    }
  return { map: tex(alb, true, anisotropy), roughnessMap: tex(rgh, false, anisotropy), emissiveMap: tex(emi, true, anisotropy) };
}
