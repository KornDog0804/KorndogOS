/**
 * netlify/functions/lock-topic.js
 *
 * Writes a NEW entry to queue.json — this is what was missing before:
 * approve-post.js can only finish a post that's already queued, this is
 * what starts one. Same SHA-fetch-then-PUT pattern as approve-post.js,
 * same dryRun support, same "day belongs to exactly one active entry" rule
 * enforced by the invariant checks in validate-brand-data.js.
 *
 * Required env vars: GITHUB_TOKEN, GITHUB_REPO
 * Optional env vars: GITHUB_BRANCH (default "main"), GITHUB_DATA_PATH (default "")
 *
 * POST body:
 *   {
 *     date: "2026-08-03",           // YYYY-MM-DD, required
 *     feature_id: "crate_digs",     // required, must be a real feature id
 *     artist: "...",                // optional
 *     song: "...",                  // optional
 *     importance: "...",            // optional — freeform context/notes.
 *                                   // For features with no artist/song
 *                                   // (Question of the Week, For Sale
 *                                   // Friday), put the actual content here.
 *     focus_points: ["...", "..."], // optional array
 *     tone: "...",                  // optional
 *     dryRun: true                  // optional, same semantics as approve-post.js
 *   }
 */

const API_BASE = 'https://api.github.com';

// Mirrors scripts/constants.js FEATURES — keep in sync if that file changes.
const FEATURES = {
  whats_spinning_today: { name: "What's Spinning Today" },
  korndog_question_of_the_week: { name: 'KornDog Question of the Week' },
  crate_digs: { name: "Zombie Kitty's Crate Digs" },
  vinyl_therapy: { name: 'Vinyl Therapy Wednesday' },
  joeys_ear: { name: "Joey's Ear" },
  for_sale_friday: { name: 'For Sale Friday' },
  special_announcement: { name: 'Special Announcement' }
};
const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function contentsUrl(repo, dataPath, filename, branch) {
  const prefix = dataPath ? `${dataPath.replace(/^\/|\/$/g, '')}/` : '';
  return `${API_BASE}/repos/${repo}/contents/${prefix}${filename}?ref=${encodeURIComponent(branch)}`;
}

function decodeContent(base64Content) {
  return Buffer.from(base64Content, 'base64').toString('utf8');
}

function encodeContent(str) {
  return Buffer.from(str, 'utf8').toString('base64');
}

async function githubGet(url, token, fetchImpl) {
  const res = await fetchImpl(url, {
    headers: { 'Authorization': `token ${token}`, 'Accept': 'application/vnd.github+json' }
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub GET ${url} failed: ${res.status} ${body}`);
  }
  return res.json();
}

async function githubPut(url, token, payload, fetchImpl) {
  const res = await fetchImpl(url, {
    method: 'PUT',
    headers: {
      'Authorization': `token ${token}`,
      'Accept': 'application/vnd.github+json',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub PUT ${url} failed: ${res.status} ${body}`);
  }
  return res.json();
}

function slugify(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
}

function buildEntryId(date, featureId, artist) {
  const slug = slugify(artist) || 'post';
  return `q-${date}-${featureId}-${slug}`;
}

async function lockTopic(env, requestBody, fetchImpl = fetch) {
  if (!env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN environment variable is not set.');
  if (!env.GITHUB_REPO) throw new Error('GITHUB_REPO environment variable is not set.');

  const { date, feature_id, artist, song, importance, focus_points, tone, dryRun } = requestBody;

  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('A valid date (YYYY-MM-DD) is required.');
  if (!feature_id || !FEATURES[feature_id]) throw new Error(`feature_id must be one of: ${Object.keys(FEATURES).join(', ')}`);

  const dayName = DAY_NAMES[new Date(date + 'T12:00:00').getDay()];
  const nowIso = new Date().toISOString();
  const newEntry = {
    id: buildEntryId(date, feature_id, artist),
    feature_id,
    feature_name: FEATURES[feature_id].name,
    target_day: dayName,
    publish_date: date,
    status: 'locked_not_yet_published',
    created_at: nowIso,
    updated_at: nowIso,
    created_by: 'joey',
    artist: artist || null,
    song: song || null,
    importance: importance || null,
    focus_points: Array.isArray(focus_points) && focus_points.length > 0 ? focus_points : null,
    tone: tone || null
  };

  const repo = env.GITHUB_REPO;
  const branch = env.GITHUB_BRANCH || 'main';
  const dataPath = env.GITHUB_DATA_PATH || '';
  const url = contentsUrl(repo, dataPath, 'queue.json', branch);

  const current = await githubGet(url, env.GITHUB_TOKEN, fetchImpl);
  const queueData = JSON.parse(decodeContent(current.content));
  queueData.queued_posts = queueData.queued_posts || [];

  // Same rule the invariant checker enforces: no two active entries for the
  // same date + feature. Catch it here too, before it ever reaches GitHub.
  const conflict = queueData.queued_posts.find(p =>
    p.publish_date === date && p.feature_id === feature_id &&
    p.status !== 'published' && p.status !== 'cancelled'
  );
  if (conflict) {
    throw new Error(`An active entry already exists for ${date} / ${feature_id}: "${conflict.id}". Cancel or approve it first, or pick a different date.`);
  }

  queueData.queued_posts.push(newEntry);

  if (dryRun) {
    return { success: true, dryRun: true, preview: { newEntry } };
  }

  const putUrl = `${API_BASE}/repos/${repo}/contents/${dataPath ? dataPath.replace(/^\/|\/$/g, '') + '/' : ''}queue.json`;
  await githubPut(putUrl, env.GITHUB_TOKEN, {
    message: `Lock new topic: ${newEntry.id}`,
    content: encodeContent(JSON.stringify(queueData, null, 2) + '\n'),
    sha: current.sha,
    branch
  }, fetchImpl);

  return { success: true, dryRun: false, newEntry };
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed, use POST.' }) };
  }
  try {
    const requestBody = JSON.parse(event.body || '{}');
    const result = await lockTopic(process.env, requestBody);
    return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result) };
  } catch (err) {
    return { statusCode: 500, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: err.message }) };
  }
};

exports.lockTopic = lockTopic; // exported for tests
exports.FEATURES = FEATURES;
