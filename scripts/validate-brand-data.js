#!/usr/bin/env node
/**
 * validate-brand-data.js
 *
 * Zero-dependency structural validator for the KornDog Brand Brain data files.
 * No npm install required — this is intentional so it runs anywhere Node runs,
 * including plain Termux with no network access.
 *
 * It does NOT do full JSON Schema (no $ref, no allOf, no complex patterns).
 * It checks the things that actually cause outages in a shared-data system:
 *   - the file is valid JSON at all (one bad comma shouldn't take the site down)
 *   - required top-level keys exist
 *   - required nested keys exist (one level deep, where declared)
 *   - basic type checks (object/array/string/etc.)
 *   - enum values are one of the allowed set
 *   - array items match their declared item schema
 *
 * Usage:
 *   node scripts/validate-brand-data.js
 *   npm run validate:brand   (see package.json snippet)
 *
 * Exit code 0 = all files valid. Exit code 1 = at least one file failed.
 * Intended to be wired into CI so a malformed commit is blocked automatically.
 */

const fs = require('fs');
const path = require('path');

const ROOT = process.cwd();

// Pairs of [schema file, data file] to validate together.
// Adjust paths here if the repo layout changes.
const PAIRS = [
  ['kornbrain.schema.json', 'kornbrain.json'],
  ['platform-state.schema.json', 'platform-state.json'],
  ['queue.schema.json', 'queue.json'],
  ['content-memory.schema.json', 'content-memory.json'],
  ['ghostkernel-state.schema.json', 'ghostkernel-state.json'],
];

let hadFailure = false;

function loadJson(relPath) {
  const fullPath = path.join(ROOT, relPath);
  if (!fs.existsSync(fullPath)) {
    return { error: `File not found: ${relPath}` };
  }
  const raw = fs.readFileSync(fullPath, 'utf8');
  try {
    return { data: JSON.parse(raw) };
  } catch (err) {
    return { error: `Invalid JSON in ${relPath}: ${err.message}` };
  }
}

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value; // 'object', 'string', 'number', 'boolean', 'undefined'
}

/**
 * Validates `data` against `schema`, collecting human-readable errors into `errors`.
 * `pathLabel` is used to build readable error messages like "posting_schedule.sunday".
 */
function validateNode(data, schema, pathLabel, errors) {
  if (!schema || typeof schema !== 'object') return;

  if (schema.type) {
    const actual = typeOf(data);
    if (actual !== schema.type) {
      errors.push(`${pathLabel}: expected type "${schema.type}", got "${actual}"`);
      return; // don't cascade further checks on a type mismatch
    }
  }

  if (schema.enum && !schema.enum.includes(data)) {
    errors.push(`${pathLabel}: value "${data}" is not one of [${schema.enum.join(', ')}]`);
  }

  if (schema.type === 'string' && typeof schema.minLength === 'number') {
    if (data.length < schema.minLength) {
      errors.push(`${pathLabel}: string is shorter than minLength ${schema.minLength} (got "${data}")`);
    }
  }

  if (schema.type === 'object') {
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!(key in data)) {
          errors.push(`${pathLabel}: missing required key "${key}"`);
        }
      }
    }
    if (schema.properties) {
      for (const [key, subSchema] of Object.entries(schema.properties)) {
        if (key in data) {
          validateNode(data[key], subSchema, `${pathLabel}.${key}`, errors);
        }
      }
    }
    // Special-case: posting_schedule.each_day_requires (used only by kornbrain.schema.json)
    if (Array.isArray(schema.each_day_requires)) {
      for (const dayKey of Object.keys(data)) {
        const dayObj = data[dayKey];
        for (const reqField of schema.each_day_requires) {
          if (!dayObj || !(reqField in dayObj)) {
            errors.push(`${pathLabel}.${dayKey}: missing required field "${reqField}"`);
          }
        }
      }
    }
  }

  if (schema.type === 'array' && schema.items) {
    data.forEach((item, i) => {
      validateNode(item, schema.items, `${pathLabel}[${i}]`, errors);
    });
  }
}

function validatePair(schemaFile, dataFile) {
  const schemaResult = loadJson(schemaFile);
  if (schemaResult.error) {
    console.error(`✗ ${dataFile}: could not load schema — ${schemaResult.error}`);
    hadFailure = true;
    return;
  }

  const dataResult = loadJson(dataFile);
  if (dataResult.error) {
    console.error(`✗ ${dataFile}: ${dataResult.error}`);
    hadFailure = true;
    return;
  }

  const errors = [];
  validateNode(dataResult.data, schemaResult.data, dataFile, errors);

  if (errors.length > 0) {
    console.error(`✗ ${dataFile}: ${errors.length} problem(s) found:`);
    for (const e of errors) console.error(`    - ${e}`);
    hadFailure = true;
  } else {
    console.log(`✓ ${dataFile} is valid`);
  }
}

/**
 * Invariant checks — rules that span multiple files or require actual logic,
 * which a plain schema can't express. This is the guard against constants.js,
 * the schemas, and the JSON data quietly drifting into three competing
 * sources of truth.
 */
function runInvariantChecks() {
  const errors = [];
  let constants;
  try {
    constants = require(path.join(ROOT, 'scripts', 'constants.js'));
  } catch (err) {
    console.error(`✗ invariants: could not load scripts/constants.js — ${err.message}`);
    hadFailure = true;
    return;
  }

  const kornbrainResult = loadJson('kornbrain.json');
  const queueResult = loadJson('queue.json');
  if (kornbrainResult.error || queueResult.error) {
    // Already reported by validatePair above — skip invariants on unreadable files.
    return;
  }
  const kornbrain = kornbrainResult.data;
  const queue = queueResult.data;

  const validFeatureIds = new Set(Object.values(constants.FEATURES).map(f => f.id));
  const validVoiceProfiles = new Set(Object.values(constants.VOICE_PROFILES));

  // 1 & 2: every queue feature_id exists in constants, and feature_name matches exactly.
  const seenActiveSlots = new Map(); // "publish_date|feature_id" -> queue entry id, for duplicate check
  for (const post of queue.queued_posts || []) {
    if (!validFeatureIds.has(post.feature_id)) {
      errors.push(`queue.json: entry "${post.id}" has feature_id "${post.feature_id}" which does not exist in constants.js FEATURES`);
      continue;
    }
    const expectedName = constants.getFeatureName(post.feature_id);
    if (post.feature_name !== expectedName) {
      errors.push(`queue.json: entry "${post.id}" has feature_name "${post.feature_name}" but constants.js says feature_id "${post.feature_id}" should be named "${expectedName}"`);
    }
    if (post.voice_profile && !validVoiceProfiles.has(post.voice_profile)) {
      errors.push(`queue.json: entry "${post.id}" has voice_profile "${post.voice_profile}" which does not exist in constants.js VOICE_PROFILES`);
    }

    // 6: no duplicate active entries for the same publish_date + feature_id.
    if (post.status !== 'published' && post.status !== 'cancelled' && post.publish_date) {
      const slotKey = `${post.publish_date}|${post.feature_id}`;
      if (seenActiveSlots.has(slotKey)) {
        errors.push(`queue.json: duplicate active entries for ${post.publish_date} / ${post.feature_id} — "${seenActiveSlots.get(slotKey)}" and "${post.id}"`);
      } else {
        seenActiveSlots.set(slotKey, post.id);
      }
    }
  }

  // 3, 4, 5: schedule slot variant_ids / default_variant_id / voice_profile all check out.
  for (const [dayName, daySchedule] of Object.entries(kornbrain.posting_schedule || {})) {
    if (daySchedule.voice_profile && !validVoiceProfiles.has(daySchedule.voice_profile)) {
      errors.push(`kornbrain.json: posting_schedule.${dayName}.voice_profile "${daySchedule.voice_profile}" does not exist in constants.js VOICE_PROFILES`);
    }
    if (Array.isArray(daySchedule.variant_ids)) {
      for (const variantId of daySchedule.variant_ids) {
        if (!validFeatureIds.has(variantId)) {
          errors.push(`kornbrain.json: posting_schedule.${dayName}.variant_ids includes "${variantId}" which does not exist in constants.js FEATURES`);
        }
      }
      if (daySchedule.default_variant_id && !daySchedule.variant_ids.includes(daySchedule.default_variant_id)) {
        errors.push(`kornbrain.json: posting_schedule.${dayName}.default_variant_id "${daySchedule.default_variant_id}" is not present in its own variant_ids list`);
      }
    }
  }

  if (errors.length > 0) {
    console.error(`✗ invariants: ${errors.length} problem(s) found:`);
    for (const e of errors) console.error(`    - ${e}`);
    hadFailure = true;
  } else {
    console.log('✓ cross-file invariants (constants.js vs. JSON data) are consistent');
  }
}

console.log('Validating KornDog brand data files...\n');
for (const [schemaFile, dataFile] of PAIRS) {
  validatePair(schemaFile, dataFile);
}

console.log('');
runInvariantChecks();

console.log('');
if (hadFailure) {
  console.error('Validation FAILED. Fix the issues above before committing/saving.');
  process.exit(1);
} else {
  console.log('All brand data files are structurally valid.');
  process.exit(0);
}
