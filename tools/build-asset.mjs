#!/usr/bin/env node
/**
 * Runs Blender headless to rebuild scene.glb from tools/build_cup.py.
 *
 *   node tools/build-asset.mjs
 *   BLENDER_PATH=/Applications/Blender.app/Contents/MacOS/Blender node tools/build-asset.mjs
 */
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const candidates = [
  process.env.BLENDER_PATH,
  join(ROOT, '..', '_install', 'Blender.app', 'Contents', 'MacOS', 'Blender'),
  '/Applications/Blender.app/Contents/MacOS/Blender',
  '/usr/local/bin/blender',
].filter(Boolean);

const blender = candidates.find((p) => existsSync(p));
if (!blender) {
  console.error('Blender not found. Set BLENDER_PATH or install Blender.');
  console.error('tried:\n  ' + candidates.join('\n  '));
  process.exit(2);
}

const args = ['-b', '--factory-startup', '-P', join(ROOT, 'tools', 'build_cup.py'), '--', '--out', join(ROOT, 'scene.glb')];
console.log(`[build] ${blender}`);
const res = spawnSync(blender, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const out = (res.stdout || '') + (res.stderr || '');
const line = out.split('\n').find((l) => l.startsWith('@@DSH_BUILD@@'));
if (line) {
  const summary = JSON.parse(line.slice('@@DSH_BUILD@@'.length));
  console.log(`[build] ✓ ${summary.objects} objects · ${summary.triangles} tris · ${(summary.bytes / 1048576).toFixed(2)} MB`);
  console.log(`[build]   materials: ${summary.materials.join(', ')}`);
} else {
  console.error('[build] Blender produced no summary. Output tail:\n');
  console.error(out.split('\n').slice(-40).join('\n'));
  process.exit(res.status || 1);
}

const glb = join(ROOT, 'scene.glb');
if (existsSync(glb)) console.log(`[build]   → scene.glb (${(statSync(glb).size / 1048576).toFixed(2)} MB)`);
