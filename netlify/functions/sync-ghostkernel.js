/**
 * netlify/functions/sync-ghostkernel.js
 *
 * Receives a sanitized GhostKernel listening snapshot and commits it to
 * ghostkernel-state.json in the KornOS GitHub repo.
 *
 * Required env vars: GITHUB_TOKEN, GITHUB_REPO, GHOSTKERNEL_SYNC_KEY
 * Optional env vars: GITHUB_BRANCH (default "main"), GITHUB_DATA_PATH (default "")
 *
 * Authentication: send header X-GhostKernel-Key with the shared sync key.
 */

const API_BASE = 'https://api.github.com';

function contentsUrl(repo, dataPath, filename, branch) {
  const prefix = dataPath ? `${dataPath.replace(/^\/+|\/+$/g, '')}/` : '';
  return `${API_BASE}/repos/${repo}/contents/${prefix}${filename}?ref=${encodeURIComponent(branch)}`;
}

function putUrl(repo, dataPath, filename) {
  const prefix = dataPath ? `${dataPath.replace(/^\/+|\/+$/g, '')}/` : '';
  return `${API_BASE}/repos/${repo}/contents/${prefix}${filename}`;
}

function decodeContent(base64Content) {
  return Buffer.from(base64Content, 'base64').toString('utf8');
}
function encodeContent(str) {
  return Buffer.from(str, 'utf8').toString('base64');
}

async function githubGet(url, token, fetchImpl) {
  const res = await fetchImpl(url, {
    headers: { Authorization: `token ${token}`, Accept: 'application/vnd.github+json' }
  });
  if (!res.ok) throw new Error(`GitHub GET failed: ${res.status} ${await res.text()}`);
  return res.json();
}

async function githubPut(url, token, payload, fetchImpl) {
  const res = await fetchImpl(url, {
    method: 'PUT',
    headers: {
      Authorization: `token ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(`GitHub PUT failed: ${res.status} ${await res.text()}`);
  return res.json();
}

function cleanString(value, max = 240) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}
function cleanCount(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}
function normalizeSong(song) {
  return {
    artist: cleanString(song && song.artist, 120),
    title: cleanString(song && song.title, 160),
    played_at: cleanString(song && song.played_at, 40) || null,
    play_count: cleanCount(song && song.play_count),
    completion_percent: Math.max(0, Math.min(100, cleanCount(song && song.completion_percent)))
  };
}
function normalizeArtist(artist) {
  return { name: cleanString(artist && artist.name, 120), play_count: cleanCount(artist && artist.play_count) };
}
function normalizeTopic(topic) {
  return {
    artist: cleanString(topic && topic.artist, 120),
    title: cleanString(topic && topic.title, 160),
    reason: cleanString(topic && topic.reason, 300),
    best_for: Array.isArray(topic && topic.best_for)
      ? topic.best_for.map(v => cleanString(v, 50)).filter(Boolean).slice(0, 5)
      : []
  };
}

function normalizeSnapshot(body, now = new Date()) {
  const recent = Array.isArray(body.recently_haunted) ? body.recently_haunted : [];
  const artists = Array.isArray(body.top_artists) ? body.top_artists : [];
  const topics = Array.isArray(body.suggested_topics) ? body.suggested_topics : [];
  const card = body.ghost_brain && typeof body.ghost_brain === 'object' ? body.ghost_brain : null;
  const generatedAt = cleanString(body.generated_at, 40) || now.toISOString();

  const normalized = {
    _meta: {
      name: 'GhostKernel Bridge State',
      schema_version: '1.0',
      description: 'Sanitized listening intelligence exported from GhostKernel for KornOS suggestions. Never auto-publishes.',
      last_updated: now.toISOString()
    },
    source: 'ghostkernel',
    generated_at: generatedAt,
    ghost_brain: card ? {
      headline: cleanString(card.headline, 220),
      subtext: cleanString(card.subtext, 400),
      action_label: cleanString(card.action_label, 80) || null,
      seed_songs: Array.isArray(card.seed_songs) ? card.seed_songs.map(normalizeSong).filter(s => s.artist && s.title).slice(0, 12) : []
    } : null,
    recently_haunted: recent.map(normalizeSong).filter(s => s.artist && s.title).slice(0, 25),
    top_artists: artists.map(normalizeArtist).filter(a => a.name).slice(0, 15),
    suggested_topics: topics.map(normalizeTopic).filter(t => t.artist && t.title && t.reason).slice(0, 12)
  };

  if (!normalized.ghost_brain && normalized.recently_haunted.length === 0 && normalized.top_artists.length === 0) {
    throw new Error('Snapshot contains no usable GhostKernel listening data.');
  }
  return normalized;
}

async function syncGhostKernel(env, requestBody, suppliedKey, fetchImpl = fetch) {
  if (!env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN environment variable is not set.');
  if (!env.GITHUB_REPO) throw new Error('GITHUB_REPO environment variable is not set.');
  if (!env.GHOSTKERNEL_SYNC_KEY) throw new Error('GHOSTKERNEL_SYNC_KEY environment variable is not set.');
  if (!suppliedKey || suppliedKey !== env.GHOSTKERNEL_SYNC_KEY) throw new Error('Unauthorized GhostKernel sync request.');

  const repo = env.GITHUB_REPO;
  const branch = env.GITHUB_BRANCH || 'main';
  const dataPath = env.GITHUB_DATA_PATH || '';
  const filename = 'ghostkernel-state.json';
  const normalized = normalizeSnapshot(requestBody);

  const current = await githubGet(contentsUrl(repo, dataPath, filename, branch), env.GITHUB_TOKEN, fetchImpl);
  const existing = JSON.parse(decodeContent(current.content));
  if (existing && existing.generated_at === normalized.generated_at) {
    return { success: true, unchanged: true, state: normalized };
  }

  const result = await githubPut(putUrl(repo, dataPath, filename), env.GITHUB_TOKEN, {
    message: `Sync GhostKernel listening state: ${normalized.generated_at}`,
    content: encodeContent(JSON.stringify(normalized, null, 2) + '\n'),
    sha: current.sha,
    branch
  }, fetchImpl);

  return { success: true, unchanged: false, commit_sha: result.commit && result.commit.sha, state: normalized };
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed, use POST.' }) };
  }
  try {
    const key = event.headers && (event.headers['x-ghostkernel-key'] || event.headers['X-GhostKernel-Key']);
    const body = JSON.parse(event.body || '{}');
    const result = await syncGhostKernel(process.env, body, key);
    return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result) };
  } catch (err) {
    const unauthorized = /Unauthorized/.test(err.message);
    return { statusCode: unauthorized ? 401 : 500, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: err.message }) };
  }
};

exports.syncGhostKernel = syncGhostKernel;
exports.normalizeSnapshot = normalizeSnapshot;
