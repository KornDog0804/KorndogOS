#!/usr/bin/env node
/**
 * suggest-topic.js (CLI)
 *
 * Thin wrapper around scripts/lib/suggest-topic-core.js — the same file
 * netlify/functions/get-broadcast-state.js requires for the live Discogs
 * candidate ranking on Crate Digs days.
 *
 * Usage:
 *   node scripts/suggest-topic.js --date 2026-07-30
 */

const fs = require('fs');
const path = require('path');
const { buildSuggestion } = require('./lib/suggest-topic-core');

const ROOT = process.cwd();

function loadJson(relPath) {
  const fullPath = path.join(ROOT, relPath);
  if (!fs.existsSync(fullPath)) throw new Error(`Required file not found: ${relPath}`);
  return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
}

function loadJsonOptional(relPath) {
  const fullPath = path.join(ROOT, relPath);
  if (!fs.existsSync(fullPath)) return null;
  try { return JSON.parse(fs.readFileSync(fullPath, 'utf8')); } catch { return null; }
}

function getTargetDate(argv) {
  const i = argv.indexOf('--date');
  if (i !== -1 && argv[i + 1]) return new Date(argv[i + 1] + 'T12:00:00');
  return new Date();
}

(async () => {
  try {
    const kornbrain = loadJson('kornbrain.json');
    const queue = loadJson('queue.json');
    const contentMemory = loadJson('content-memory.json');
    const fallbackData = loadJsonOptional('fallback-candidates.json');
    const targetDate = getTargetDate(process.argv);
    const suggestion = await buildSuggestion(kornbrain, queue, contentMemory, fallbackData, targetDate);
    console.log(JSON.stringify(suggestion, null, 2));
  } catch (err) {
    console.error(`suggest-topic.js failed: ${err.message}`);
    process.exit(1);
  }
})();
