#!/usr/bin/env node
/**
 * 圓圓珍珠奶茶 — verification harness.
 *
 *   node tests/verify.mjs            # record goldens on first run, compare after
 *   node tests/verify.mjs --update   # re-record every golden
 *   node tests/verify.mjs --selftest # prove the harness can actually fail
 *
 * Checks
 *   1. glb-contract   the artifact is a valid glTF 2.0 binary with the expected
 *                     nodes/materials, a triangle budget, and < 5 MB on disk
 *   2. camera@50      scrolling to 50 % puts the camera side-on at x≈r0, z≈0
 *   3. golden@<stop>  five screenshots must match their golden images
 *   4. explode-order  at 100 % the layers are stacked straw>film>tea>cup
 *   5. no-errors      no page errors, uncaught exceptions or failed requests
 */
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const GOLDEN_DIR = join(ROOT, 'goldens');
const URL_ = process.env.URL || 'http://127.0.0.1:4173/';
const VIEWPORT = { width: 1280, height: 800 };
const STOPS = [0.0, 0.25, 0.5, 0.75, 1.0];
const LIMITS = {
  glbMaxBytes: 5 * 1024 * 1024,
  maxTriangles: 60000,
  cameraZ: 0.02,          // |z| at 50 % scroll
  cameraX: 0.06,          // |x - r0| at 50 % scroll
  meanAbsDiff: 1.2,       // 0-255 per-channel mean
  changedFraction: 0.004, // 0.4 % of pixels may differ by >12
};

const argv = new Set(process.argv.slice(2));
const UPDATE = argv.has('--update');
const SELFTEST = argv.has('--selftest');

const C = { dim: '\x1b[2m', red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', bold: '\x1b[1m', off: '\x1b[0m' };
const checks = [];
function record(id, ok, detail, extra = {}) {
  checks.push({ id, ok, detail, ...extra });
  const mark = ok ? `${C.green}✓${C.off}` : `${C.red}✗${C.off}`;
  console.log(`  ${mark} ${id.padEnd(16)} ${C.dim}${detail}${C.off}`);
}

/* ------------------------------------------------------------------ *
 * 1. glb structural contract — no browser needed
 * ------------------------------------------------------------------ */
function parseGlb(buf) {
  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  const length = buf.readUInt32LE(8);
  if (magic !== 0x46546c67) throw new Error('not a GLB (bad magic)');
  if (version !== 2) throw new Error(`unexpected glTF version ${version}`);
  if (length !== buf.length) throw new Error(`header length ${length} != file ${buf.length}`);
  const chunkLen = buf.readUInt32LE(12);
  const chunkType = buf.readUInt32LE(16);
  if (chunkType !== 0x4e4f534a) throw new Error('first chunk is not JSON');
  const json = JSON.parse(buf.subarray(20, 20 + chunkLen).toString('utf8'));
  return { version, json, bytes: buf.length };
}

function checkGlbContract() {
  const path = join(ROOT, 'scene.glb');
  if (!existsSync(path)) {
    record('glb-contract', false, 'scene.glb is missing — run `pnpm build:asset`');
    return null;
  }
  const buf = readFileSync(path);
  let parsed;
  try {
    parsed = parseGlb(buf);
  } catch (err) {
    record('glb-contract', false, `unreadable: ${err.message}`);
    return null;
  }

  const names = (parsed.json.nodes || []).map((n) => n.name || '');
  const required = ['Cup', 'Film', 'Straw', 'Tea'];
  const missing = required.filter((n) => !names.includes(n));
  const pearls = names.filter((n) => /^Pearl_\d+$/.test(n));
  const tri = (parsed.json.meshes || []).reduce(
    (sum, m) => sum + m.primitives.reduce((s, p) => s + ((parsed.json.accessors[p.indices ?? -1]?.count ?? 0) / 3), 0),
    0,
  );
  const matCount = (parsed.json.materials || []).length;

  const problems = [];
  if (missing.length) problems.push(`missing nodes: ${missing.join(', ')}`);
  if (pearls.length < 1) problems.push('no Pearl_## nodes');
  if (tri > LIMITS.maxTriangles) problems.push(`${Math.round(tri)} tris > ${LIMITS.maxTriangles}`);
  if (buf.length > LIMITS.glbMaxBytes) problems.push(`${(buf.length / 1048576).toFixed(2)} MB > 5 MB`);
  if (matCount < 5) problems.push(`only ${matCount} materials`);

  const ok = problems.length === 0;
  record(
    'glb-contract',
    ok,
    ok
      ? `glTF2 · ${(buf.length / 1048576).toFixed(2)} MB · ${Math.round(tri)} tris · ${names.length} nodes · ${matCount} materials · ${pearls.length} pearls`
      : problems.join('; '),
    { bytes: buf.length, triangles: Math.round(tri), nodes: names.length, materials: matCount, pearls: pearls.length },
  );
  return { bytes: buf.length, triangles: Math.round(tri), nodes: names.length, pearls: pearls.length, materials: matCount };
}

/* ------------------------------------------------------------------ *
 * 2. in-page pixel diff (no image libraries needed)
 * ------------------------------------------------------------------ */
async function diffPng(page, aB64, bB64) {
  return page.evaluate(async ([a, b]) => {
    const load = (src) =>
      new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => res(img);
        img.onerror = () => rej(new Error('decode failed'));
        img.src = src;
      });
    const [ia, ib] = await Promise.all([load('data:image/png;base64,' + a), load('data:image/png;base64,' + b)]);
    if (ia.width !== ib.width || ia.height !== ib.height) return { sizeMismatch: true, meanAbsDiff: 255, changedFraction: 1 };
    const w = ia.width, h = ia.height;
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    const pixels = (img) => { ctx.clearRect(0, 0, w, h); ctx.drawImage(img, 0, 0); return ctx.getImageData(0, 0, w, h).data; };
    const pa = pixels(ia).slice();
    const pb = pixels(ib);
    let sum = 0, over = 0;
    for (let i = 0; i < pa.length; i += 4) {
      const d = (Math.abs(pa[i] - pb[i]) + Math.abs(pa[i + 1] - pb[i + 1]) + Math.abs(pa[i + 2] - pb[i + 2])) / 3;
      sum += d;
      if (d > 12) over++;
    }
    const count = pa.length / 4;
    return { sizeMismatch: false, meanAbsDiff: sum / count, changedFraction: over / count };
  }, [aB64, bB64]);
}

/* ------------------------------------------------------------------ *
 * scroll + settle
 * ------------------------------------------------------------------ */
async function gotoProgress(page, p) {
  await page.evaluate((v) => {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    window.scrollTo(0, Math.round(v * max));
  }, p);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.waitForTimeout(650); // caption cross-fade is 220ms + 400ms
}

async function shoot(page) {
  const buf = await page.screenshot({ animations: 'disabled' });
  return { buf, b64: buf.toString('base64') };
}

/* ------------------------------------------------------------------ *
 * main
 * ------------------------------------------------------------------ */
const t0 = Date.now();
const report = {
  generatedAt: new Date().toISOString(),
  url: URL_,
  viewport: VIEWPORT,
  limits: LIMITS,
  checks: [],
  goldens: [],
};

console.log(`\n${C.bold}圓圓珍珠奶茶 · verification${C.off}  ${C.dim}${URL_}${C.off}`);

/* 1 — artifact contract */
console.log(`\n${C.dim}[1/5] artifact${C.off}`);
report.asset = checkGlbContract();

/* browser */
mkdirSync(GOLDEN_DIR, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, reducedMotion: 'reduce' });
const page = await context.newPage();

const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push('console: ' + m.text().slice(0, 200)); });
page.on('requestfailed', (r) => consoleErrors.push(`requestfailed: ${r.url().slice(0, 90)}`));

await page.goto(URL_, { waitUntil: 'load', timeout: 45000 });
await page.waitForFunction(() => window.__state === 'ready', null, { timeout: 45000 });
await page.evaluate(() => document.fonts && document.fonts.ready);
await page.waitForTimeout(300);

report.env = {
  chrome: browser.version(),
  dpr: await page.evaluate(() => window.devicePixelRatio),
  assetMissing: await page.evaluate(() => !!window.__asset?.missing),
};

/* 2 — camera at 50 % */
console.log(`\n${C.dim}[2/5] camera${C.off}`);
const r0 = await page.evaluate(() => window.__game.config.camera.r0);
const readCam = () => page.evaluate(() => {
  const p = window.__game.camera.position;
  return { x: p.x, y: p.y, z: p.z, progress: window.__game.progress };
});

await gotoProgress(page, 0.5);
let cam = await readCam();

if (SELFTEST) {
  // negative control: nudge the camera and require the check to fail
  await page.evaluate(() => window.__game.debugOffset.set(0, 0, 0.6));
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  cam = await readCam();          // re-read AFTER the nudge
}
const camZ = Math.abs(cam.z);
const camDx = Math.abs(cam.x - r0);
const cameraOk = camZ <= LIMITS.cameraZ && camDx <= LIMITS.cameraX;
record(
  'camera@50',
  SELFTEST ? !cameraOk : cameraOk,
  SELFTEST
    ? `negative control: camera nudged +0.6z, check ${cameraOk ? 'WRONGLY passed' : 'correctly failed'} (|z|=${camZ.toFixed(3)})`
    : `x=${cam.x.toFixed(3)} (r0=${r0}) z=${cam.z.toFixed(3)} y=${cam.y.toFixed(3)} at progress=${cam.progress.toFixed(3)}`,
  { x: cam.x, y: cam.y, z: cam.z, r0 },
);
if (SELFTEST) await page.evaluate(() => window.__game.debugOffset.set(0, 0, 0));

/* 3 — golden images */
console.log(`\n${C.dim}[3/5] goldens${C.off}`);
for (const stop of STOPS) {
  const file = join(GOLDEN_DIR, `stop-${String(Math.round(stop * 100)).padStart(3, '0')}.png`);
  await gotoProgress(page, stop);
  const { buf, b64 } = await shoot(page);

  if (!existsSync(file) || UPDATE) {
    writeFileSync(file, buf);
    record(`golden@${Math.round(stop * 100)}`, true, `${UPDATE ? 're-recorded' : 'recorded'} ${(buf.length / 1024).toFixed(0)} KB → goldens/${file.split('/').pop()}`);
    report.goldens.push({ stop, file: `goldens/${file.split('/').pop()}`, status: UPDATE ? 'updated' : 'recorded', meanAbsDiff: 0 });
    continue;
  }

  const golden = readFileSync(file).toString('base64');
  const diff = await diffPng(page, golden, b64);
  const ok = diff.meanAbsDiff <= LIMITS.meanAbsDiff && diff.changedFraction <= LIMITS.changedFraction;
  record(
    `golden@${Math.round(stop * 100)}`,
    ok,
    `meanΔ=${diff.meanAbsDiff.toFixed(3)} changed=${(diff.changedFraction * 100).toFixed(2)}%`,
    diff,
  );
  report.goldens.push({
    stop,
    file: `goldens/${file.split('/').pop()}`,
    status: 'compared',
    meanAbsDiff: diff.meanAbsDiff,
    changedFraction: diff.changedFraction,
    ok,
  });
}

/* 4 — exploded layer order */
console.log(`\n${C.dim}[4/5] structure${C.off}`);
async function layerTops(p) {
  await gotoProgress(page, p);
  return page.evaluate(() => {
    const out = {};
    for (const kind of ['cup', 'tea', 'film', 'straw']) {
      const ys = (window.__game.parts[kind] || []).map((o) => {
        o.geometry.computeBoundingBox();
        const bb = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld);
        return bb.max.y;
      });
      out[kind] = ys.length ? Math.max(...ys) : -Infinity;
    }
    return out;
  });
}
const flat = await layerTops(0);
const blown = await layerTops(1);
const orderOk =
  blown.straw > blown.film && blown.film > blown.tea && blown.tea > blown.cup &&
  blown.tea - flat.tea > 0.8 && blown.film - flat.film > 0.8;
record(
  'explode-order',
  orderOk,
  `tops @100%: straw=${blown.straw.toFixed(2)} film=${blown.film.toFixed(2)} tea=${blown.tea.toFixed(2)} cup=${blown.cup.toFixed(2)}`,
  { flat, blown },
);

/* 5 — console cleanliness */
console.log(`\n${C.dim}[5/5] runtime${C.off}`);
const noise = consoleErrors.filter((e) => !e.includes('favicon'));
record('no-errors', noise.length === 0, noise.length ? noise.slice(0, 3).join(' | ') : 'clean console, no failed requests', {
  errors: noise,
});

await browser.close();

/* ------------------------------------------------------------------ *
 * report
 * ------------------------------------------------------------------ */
report.checks = checks;
report.summary = {
  total: checks.length,
  passed: checks.filter((c) => c.ok).length,
  failed: checks.filter((c) => !c.ok).length,
  durationMs: Date.now() - t0,
};
report.mode = SELFTEST ? 'selftest' : UPDATE ? 'update' : 'verify';

const sha = createHash('sha256');
for (const c of checks) sha.update(c.id + String(c.ok));
report.reportHash = sha.digest('hex').slice(0, 16);

writeFileSync(join(ROOT, 'report.json'), JSON.stringify(report, null, 2) + '\n');

const ok = report.summary.failed === 0;
console.log(
  `\n${ok ? C.green + 'PASS' : C.red + 'FAIL'}${C.off}  ${report.summary.passed}/${report.summary.total} checks` +
  `  ${C.dim}${report.summary.durationMs} ms · report.json · hash ${report.reportHash}${C.off}\n`,
);
process.exit(ok ? 0 : 1);
