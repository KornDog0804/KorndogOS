#!/usr/bin/env node
/**
 * tests/run-tests.js
 *
 * Runs the actual exported function logic (resolveBroadcastState,
 * generateCaption, generateGraphicBrief, approvePost) against MOCKED
 * GitHub and Anthropic API responses. This proves the request construction,
 * response parsing, data mutation, and error handling are all correct.
 *
 * WHAT THIS DOES NOT PROVE: that your real GITHUB_TOKEN has the right
 * permissions, that your real repo path/branch match what you configure,
 * or that the real Anthropic API behaves exactly like these mocks. That
 * requires one real smoke test against your actual deployed functions —
 * this harness gets you as close as possible without network access or
 * credentials, which this environment has neither of.
 *
 * Usage: node tests/run-tests.js
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
function loadJson(relPath) { return JSON.parse(fs.readFileSync(path.join(ROOT, relPath), 'utf8')); }

let passed = 0, failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.log(`  ✗ ${name}`);
    console.log(`      ${err.message}`);
    failed++;
  }
}

// ============================================================
// Mock fetch builders
// ============================================================

function jsonResponse(data, ok = true, status = 200) {
  return {
    ok, status, statusText: ok ? 'OK' : 'Error',
    json: async () => data,
    text: async () => JSON.stringify(data)
  };
}

/** Mocks raw.githubusercontent.com reads by serving local test files. */
function mockRawGithubFetch(overrides = {}) {
  return async (url) => {
    if (url.includes('raw.githubusercontent.com')) {
      const filename = url.split('/').pop();
      if (overrides[filename] === 'fail') return { ok: false, status: 404, statusText: 'Not Found' };
      const localFiles = {
        'kornbrain.json': 'kornbrain.json',
        'queue.json': 'queue.json',
        'content-memory.json': 'content-memory.json',
        'fallback-candidates.json': 'fallback-candidates.json'
      };
      if (localFiles[filename]) return jsonResponse(loadJson(localFiles[filename]));
      return { ok: false, status: 404, statusText: 'Not Found' };
    }
    if (url.includes('api.discogs.com')) {
      if (overrides.discogs === 'fail') throw new Error('simulated network failure');
      return jsonResponse(overrides.discogsData || { releases: [] });
    }
    throw new Error(`mockRawGithubFetch: unhandled URL ${url}`);
  };
}

/** Mocks api.anthropic.com with a canned JSON-in-text response. */
function mockAnthropicFetch(responseObj, ok = true) {
  return async (url) => {
    if (!url.includes('api.anthropic.com')) throw new Error(`mockAnthropicFetch: unexpected URL ${url}`);
    if (!ok) return { ok: false, status: 500, text: async () => 'simulated Anthropic error' };
    return jsonResponse({ content: [{ type: 'text', text: JSON.stringify(responseObj) }] });
  };
}

/** Mocks GitHub's Contents API for approve-post.js: GET returns sha+content, PUT records the call. */
function mockGithubContentsApi(initialFiles) {
  const files = JSON.parse(JSON.stringify(initialFiles)); // deep clone
  const puts = [];
  const fetchImpl = async (url, opts) => {
    if (!opts || !opts.method || opts.method === 'GET') {
      const filename = url.split('/').pop().split('?')[0];
      if (!files[filename]) return { ok: false, status: 404, text: async () => 'not found' };
      const content = Buffer.from(JSON.stringify(files[filename]), 'utf8').toString('base64');
      return jsonResponse({ content, sha: `sha-${filename}-v${puts.filter(p => p.filename === filename).length}` });
    }
    if (opts.method === 'PUT') {
      const filename = url.split('/').pop();
      const body = JSON.parse(opts.body);
      const decoded = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8'));
      files[filename] = decoded; // simulate the commit landing
      puts.push({ filename, sha: body.sha, decoded });
      return jsonResponse({ commit: { sha: 'new-commit-sha' } });
    }
    throw new Error(`mockGithubContentsApi: unhandled method ${opts.method}`);
  };
  return { fetchImpl, files, puts };
}

// ============================================================
// Tests: get-broadcast-state.js
// ============================================================

async function testGetBroadcastState() {
  console.log('\nget-broadcast-state.js');
  const { resolveBroadcastState } = require('../netlify/functions/get-broadcast-state');
  const env = { GITHUB_REPO: 'KornDog0804/test-repo', GITHUB_BRANCH: 'main' };

  await test('resolves the locked Wednesday queue entry with correct voice profile (the original bug)', async () => {
    const fetchImpl = mockRawGithubFetch();
    const result = await resolveBroadcastState(env, '2026-07-29', fetchImpl);
    assert.strictEqual(result.brief.feature_id, 'joeys_ear');
    assert.strictEqual(result.brief.voice_profile, 'joeySocial', 'THE ORIGINAL BUG: joeys_ear must resolve to joeySocial, not joeyTherapy');
    assert.strictEqual(result.brief.status, 'ready_from_queue');
  });

  await test('a quiet Saturday returns no_post_scheduled with no suggestion attempted', async () => {
    const fetchImpl = mockRawGithubFetch();
    const result = await resolveBroadcastState(env, '2026-08-01', fetchImpl);
    assert.strictEqual(result.brief.status, 'no_post_scheduled');
    assert.strictEqual(result.suggestion, null);
  });

  await test('a Crate Digs day with no queue entry actually invokes buildSuggestion (Discogs down -> needs_input)', async () => {
    const fetchImpl = mockRawGithubFetch({ discogs: 'fail' });
    const result = await resolveBroadcastState(env, '2026-08-04', fetchImpl);
    assert.strictEqual(result.brief.feature_id, 'crate_digs');
    assert.ok(result.suggestion, 'expected a suggestion object to be present');
    assert.strictEqual(result.suggestion.status, 'needs_input');
  });

  await test('a Crate Digs day with live Discogs data returns ranked recommendations', async () => {
    const discogsData = {
      releases: [
        { date_added: '2026-07-20T00:00:00Z', basic_information: { title: 'Animosity', artists: [{ name: 'Sevendust' }], genres: ['Metal'], formats: [{ name: 'Vinyl LP' }] } }
      ]
    };
    const fetchImpl = mockRawGithubFetch({ discogsData });
    const result = await resolveBroadcastState(env, '2026-08-04', fetchImpl);
    assert.strictEqual(result.suggestion.status, 'recommendations_ready');
    assert.strictEqual(result.suggestion.recommendations[0].artist, 'Sevendust');
  });

  await test('missing GITHUB_REPO throws a clear error', async () => {
    await assert.rejects(
      () => resolveBroadcastState({}, '2026-07-29', mockRawGithubFetch()),
      /GITHUB_REPO/
    );
  });

  await test('a GitHub read failure surfaces a clear error, not a silent empty state', async () => {
    await assert.rejects(
      () => resolveBroadcastState(env, '2026-07-29', mockRawGithubFetch({ 'kornbrain.json': 'fail' })),
      /Failed to fetch/
    );
  });
}

// ============================================================
// Tests: generate-caption.js
// ============================================================

async function testGenerateCaption() {
  console.log('\ngenerate-caption.js');
  const { generateCaption } = require('../netlify/functions/generate-caption');
  const env = { ANTHROPIC_API_KEY: 'test-key', GITHUB_REPO: 'KornDog0804/test-repo' };

  await test('builds a caption request and parses the JSON response correctly', async () => {
    const mockResponse = { facebook_draft: 'Test FB draft.', instagram_draft: 'Test IG draft. #KornDogRecords' };
    // needs both a raw-github fetch (for kornbrain.json) and an anthropic fetch — combine them
    const fetchImpl = async (url, opts) => {
      if (url.includes('raw.githubusercontent.com')) return mockRawGithubFetch()(url);
      if (url.includes('api.anthropic.com')) return mockAnthropicFetch(mockResponse)(url);
      throw new Error('unexpected URL: ' + url);
    };
    const result = await generateCaption(env, {
      feature_name: "Joey's Ear", voice_profile: 'joeySocial', artist: 'Sleep Token', song: 'Gods'
    }, fetchImpl);
    assert.strictEqual(result.facebook_draft, 'Test FB draft.');
    assert.strictEqual(result.instagram_draft, 'Test IG draft. #KornDogRecords');
  });

  await test('rejects an unknown voice profile before ever calling the API', async () => {
    const fetchImpl = mockRawGithubFetch();
    await assert.rejects(
      () => generateCaption(env, { feature_name: 'x', voice_profile: 'not_a_real_voice' }, fetchImpl),
      /Unknown voice profile/
    );
  });

  await test('missing ANTHROPIC_API_KEY throws before any network call', async () => {
    await assert.rejects(
      () => generateCaption({ GITHUB_REPO: 'x' }, { voice_profile: 'joeySocial' }, mockRawGithubFetch()),
      /ANTHROPIC_API_KEY/
    );
  });

  await test('an Anthropic API failure surfaces the status code, not a swallowed error', async () => {
    const fetchImpl = async (url) => {
      if (url.includes('raw.githubusercontent.com')) return mockRawGithubFetch()(url);
      return mockAnthropicFetch({}, false)(url);
    };
    await assert.rejects(
      () => generateCaption(env, { voice_profile: 'joeySocial' }, fetchImpl),
      /Anthropic API error 500/
    );
  });
}

// ============================================================
// Tests: generate-graphic-brief.js
// ============================================================

async function testGenerateGraphicBrief() {
  console.log('\ngenerate-graphic-brief.js');
  const { generateGraphicBrief } = require('../netlify/functions/generate-graphic-brief');
  const env = { ANTHROPIC_API_KEY: 'test-key' };

  await test('parses a well-formed graphic brief response', async () => {
    const mockData = { artist: 'Sleep Token', start_with: 'S', genre: 'Alt Metal', sounds_like: 'Bad Omens', kitty_rating: '9', why_we_dig_it: 'Layered and strange.', quote: 'Come Dig Deeper.' };
    const fetchImpl = mockAnthropicFetch(mockData);
    const result = await generateGraphicBrief(env, { artist: 'Sleep Token', song: 'Gods' }, fetchImpl);
    assert.strictEqual(result.artist, 'Sleep Token');
    assert.strictEqual(result.kitty_rating, '9');
  });
}

// ============================================================
// Tests: approve-post.js — the most important one, since it WRITES
// ============================================================

async function testApprovePost() {
  console.log('\napprove-post.js');
  const { approvePost } = require('../netlify/functions/approve-post');
  const env = { GITHUB_TOKEN: 'test-token', GITHUB_REPO: 'KornDog0804/test-repo' };

  await test('marks the correct queue entry published and preserves all other entries untouched', async () => {
    const initialFiles = { 'queue.json': loadJson('queue.json'), 'content-memory.json': loadJson('content-memory.json') };
    const { fetchImpl, files } = mockGithubContentsApi(initialFiles);

    const result = await approvePost(env, {
      queueEntryId: 'q-2026-w-joeysear-sleeptoken',
      facebook: 'Approved FB text', instagram: 'Approved IG text'
    }, fetchImpl);

    assert.strictEqual(result.success, true);
    const updatedEntry = files['queue.json'].queued_posts.find(p => p.id === 'q-2026-w-joeysear-sleeptoken');
    assert.strictEqual(updatedEntry.status, 'published');
    assert.strictEqual(updatedEntry.approved_facebook, 'Approved FB text');
    assert.strictEqual(updatedEntry.approved_instagram, 'Approved IG text');
  });

  await test('appends to content-memory.json recent_posts AND recent_artists_used', async () => {
    const initialFiles = { 'queue.json': loadJson('queue.json'), 'content-memory.json': loadJson('content-memory.json') };
    const { fetchImpl, files } = mockGithubContentsApi(initialFiles);

    await approvePost(env, { queueEntryId: 'q-2026-w-joeysear-sleeptoken', facebook: 'x', instagram: 'y' }, fetchImpl);

    const memory = files['content-memory.json'];
    assert.strictEqual(memory.recent_posts.length, 1);
    assert.strictEqual(memory.recent_posts[0].artist, 'Sleep Token');
    assert.strictEqual(memory.recent_artists_used.length, 1);
    assert.strictEqual(memory.recent_artists_used[0].name, 'Sleep Token');
    assert.ok(memory.recent_artists_used[0].last_used, 'last_used date must be set');
  });

  await test('makes exactly two PUT calls (queue.json, content-memory.json) — no extra writes', async () => {
    const initialFiles = { 'queue.json': loadJson('queue.json'), 'content-memory.json': loadJson('content-memory.json') };
    const { fetchImpl, puts } = mockGithubContentsApi(initialFiles);
    await approvePost(env, { queueEntryId: 'q-2026-w-joeysear-sleeptoken' }, fetchImpl);
    assert.strictEqual(puts.length, 2);
    assert.strictEqual(puts[0].filename, 'queue.json');
    assert.strictEqual(puts[1].filename, 'content-memory.json');
  });

  await test('an unknown queueEntryId fails clearly and writes NOTHING (no partial commit)', async () => {
    const initialFiles = { 'queue.json': loadJson('queue.json'), 'content-memory.json': loadJson('content-memory.json') };
    const { fetchImpl, puts } = mockGithubContentsApi(initialFiles);
    await assert.rejects(
      () => approvePost(env, { queueEntryId: 'q-does-not-exist' }, fetchImpl),
      /No queue entry found/
    );
    assert.strictEqual(puts.length, 0, 'must not have written content-memory.json when queue.json update failed');
  });

  await test('missing queueEntryId is rejected before any GitHub call', async () => {
    const { fetchImpl, puts } = mockGithubContentsApi({});
    await assert.rejects(() => approvePost(env, {}, fetchImpl), /queueEntryId is required/);
    assert.strictEqual(puts.length, 0);
  });

  await test('missing GITHUB_TOKEN is rejected before any GitHub call', async () => {
    const { fetchImpl, puts } = mockGithubContentsApi({});
    await assert.rejects(
      () => approvePost({ GITHUB_REPO: 'x' }, { queueEntryId: 'a' }, fetchImpl),
      /GITHUB_TOKEN/
    );
    assert.strictEqual(puts.length, 0);
  });

  await test('PUT uses the SHA that was just fetched, not a stale one', async () => {
    const initialFiles = { 'queue.json': loadJson('queue.json'), 'content-memory.json': loadJson('content-memory.json') };
    const { fetchImpl, puts } = mockGithubContentsApi(initialFiles);
    await approvePost(env, { queueEntryId: 'q-2026-w-joeysear-sleeptoken' }, fetchImpl);
    assert.strictEqual(puts[0].sha, 'sha-queue.json-v0');
  });

  await test('dryRun:true does the real GET but makes ZERO PUT calls', async () => {
    const initialFiles = { 'queue.json': loadJson('queue.json'), 'content-memory.json': loadJson('content-memory.json') };
    const { fetchImpl, puts, files } = mockGithubContentsApi(initialFiles);
    const result = await approvePost(env, { queueEntryId: 'q-2026-w-joeysear-sleeptoken', dryRun: true }, fetchImpl);
    assert.strictEqual(puts.length, 0, 'dry run must not write anything');
    assert.strictEqual(result.dryRun, true);
    assert.strictEqual(result.queueUpdated, false);
    assert.strictEqual(result.contentMemoryUpdated, false);
    // the underlying file must be unchanged since no PUT happened
    const originalStatus = files['queue.json'].queued_posts.find(p => p.id === 'q-2026-w-joeysear-sleeptoken').status;
    assert.strictEqual(originalStatus, 'locked_not_yet_published', 'dry run must not mutate the actual stored file');
  });

  await test('dryRun:true still returns an accurate PREVIEW of what would change', async () => {
    const initialFiles = { 'queue.json': loadJson('queue.json'), 'content-memory.json': loadJson('content-memory.json') };
    const { fetchImpl } = mockGithubContentsApi(initialFiles);
    const result = await approvePost(env, { queueEntryId: 'q-2026-w-joeysear-sleeptoken', facebook: 'preview fb text', dryRun: true }, fetchImpl);
    assert.ok(result.preview, 'expected a preview object');
    assert.strictEqual(result.preview.queueEntryAfterChange.status, 'published', 'preview should show the WOULD-BE status');
    assert.strictEqual(result.preview.queueEntryAfterChange.approved_facebook, 'preview fb text');
    assert.strictEqual(result.preview.contentMemoryNewEntries.recent_artists_used[0].name, 'Sleep Token');
  });

  await test('dryRun:true still fails cleanly on an unknown queueEntryId (no false confidence)', async () => {
    const initialFiles = { 'queue.json': loadJson('queue.json'), 'content-memory.json': loadJson('content-memory.json') };
    const { fetchImpl, puts } = mockGithubContentsApi(initialFiles);
    await assert.rejects(
      () => approvePost(env, { queueEntryId: 'q-does-not-exist', dryRun: true }, fetchImpl),
      /No queue entry found/
    );
    assert.strictEqual(puts.length, 0);
  });
}

// ============================================================
// Run everything
// ============================================================

(async () => {
  console.log('Running Broadcast Booth function tests (mocked GitHub + Anthropic APIs)...');
  await testGetBroadcastState();
  await testGenerateCaption();
  await testGenerateGraphicBrief();
  await testApprovePost();

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    console.log('\nSome tests failed — do not deploy until these pass.');
    process.exit(1);
  } else {
    console.log('\nAll mocked tests pass. Real network smoke test against your live repo/keys is still required — see README.');
    process.exit(0);
  }
})();
