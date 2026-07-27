#!/usr/bin/env node
/**
 * weekly-theme.js (CLI)
 *
 * Thin wrapper. All real logic lives in scripts/lib/weekly-theme-core.js,
 * which is the exact same file netlify/functions/get-broadcast-state.js
 * requires — this script and the live Booth run identical code, not two
 * versions that can drift apart.
 *
 * Usage:
 *   node scripts/weekly-theme.js
 *   node scripts/weekly-theme.js --date 2026-07-29
 */

const fs = require('fs');
const path = require('path');
const { buildBrief } = require('./lib/weekly-theme-core');

const ROOT = process.cwd();

function loadJson(relPath) {
  const fullPath = path.join(ROOT, relPath);
  if (!fs.existsSync(fullPath)) throw new Error(`Required file not found: ${relPath}`);
  return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
}

function getTargetDate(argv) {
  const i = argv.indexOf('--date');
  if (i !== -1 && argv[i + 1]) return new Date(argv[i + 1] + 'T12:00:00');
  return new Date();
}

try {
  const kornbrain = loadJson('kornbrain.json');
  const queue = loadJson('queue.json');
  const contentMemory = loadJson('content-memory.json');
  const targetDate = getTargetDate(process.argv);
  const brief = buildBrief(kornbrain, queue, contentMemory, targetDate);
  console.log(JSON.stringify(brief, null, 2));
} catch (err) {
  console.error(`weekly-theme.js failed: ${err.message}`);
  process.exit(1);
}
