/**
 * netlify/functions/approve-post.js
 *
 * The write side of the pipeline. Marks a queue.json entry as published and
 * appends an entry to content-memory.json — using the SHA-fetch-then-PUT
 * pattern (same as admin.html's GitHub API calls: always fetch the live SHA
 * immediately before writing, never assume a stale one is still valid).
 *
 * Required env vars:
 *   GITHUB_TOKEN      - a token with repo write access (fine-grained PAT
 *                       scoped to just this repo's contents, ideally)
 *   GITHUB_REPO       - e.g. "KornDog0804/korndog-records-site"
 *   GITHUB_BRANCH     - optional, defaults to "main"
 *   GITHUB_DATA_PATH  - optional, folder inside the repo, defaults to ""
 *
 * POST body:
 *   {
 *     queueEntryId: "q-2026-w-joeysear-sleeptoken",
 *     facebook: "...",       // approved caption text, for the audit trail
 *     instagram: "...",
 *     graphicBrief: {...},   // optional
 *     dryRun: true           // optional. If true: does the real GET against
 *                            // GitHub (so you see real current data and the
 *                            // real mutation applied), but skips the PUT —
 *                            // nothing in your repo actually changes.
 *   }
 */

const API_BASE = 'https://api.github.com';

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

/**
 * Fetches the live SHA + content for a file, mutates it via `mutateFn`,
 * then writes it back with that same fresh SHA — UNLESS dryRun is true, in
 * which case it does the real GET (so the preview reflects real current
 * data) but skips the PUT entirely. This is the "always fetch SHA
 * immediately before saving" pattern from admin.html — it does not fully
 * eliminate race conditions (two simultaneous approvals could still race
 * between the GET and the PUT), but for a single-operator tool that's an
 * acceptable, well-understood tradeoff rather than an oversight.
 */
async function updateGithubFile(env, filename, mutateFn, commitMessage, fetchImpl, dryRun) {
  const repo = env.GITHUB_REPO;
  const branch = env.GITHUB_BRANCH || 'main';
  const dataPath = env.GITHUB_DATA_PATH || '';
  const url = contentsUrl(repo, dataPath, filename, branch);

  const current = await githubGet(url, env.GITHUB_TOKEN, fetchImpl);
  const currentData = JSON.parse(decodeContent(current.content));
  const updatedData = mutateFn(currentData);

  if (dryRun) {
    return updatedData; // real data, real mutation applied in memory — just never sent back to GitHub
  }

  const putUrl = `${API_BASE}/repos/${repo}/contents/${dataPath ? dataPath.replace(/^\/|\/$/g, '') + '/' : ''}${filename}`;
  await githubPut(putUrl, env.GITHUB_TOKEN, {
    message: commitMessage,
    content: encodeContent(JSON.stringify(updatedData, null, 2) + '\n'),
    sha: current.sha,
    branch
  }, fetchImpl);

  return updatedData;
}

async function approvePost(env, requestBody, fetchImpl = fetch) {
  if (!env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN environment variable is not set.');
  if (!env.GITHUB_REPO) throw new Error('GITHUB_REPO environment variable is not set.');
  const { queueEntryId, facebook, instagram, graphicBrief, dryRun } = requestBody;
  if (!queueEntryId) throw new Error('queueEntryId is required in the request body.');

  const nowIso = new Date().toISOString();
  let matchedEntry = null;

  // 1. Update queue.json: mark the entry published, attach the approved copy for the audit trail.
  const updatedQueue = await updateGithubFile(env, 'queue.json', (queueData) => {
    const entry = (queueData.queued_posts || []).find(p => p.id === queueEntryId);
    if (!entry) throw new Error(`No queue entry found with id "${queueEntryId}".`);
    entry.status = 'published';
    entry.updated_at = nowIso;
    entry.approved_facebook = facebook || null;
    entry.approved_instagram = instagram || null;
    entry.approved_graphic_brief = graphicBrief || null;
    matchedEntry = { ...entry };
    return queueData;
  }, `Approve + mark published: ${queueEntryId}`, fetchImpl, dryRun);

  // 2. Append to content-memory.json: this is what makes the repeat-window
  //    logic in weekly-theme-core.js / suggest-topic-core.js actually work
  //    for the NEXT post — skipping this step would make approvals silently
  //    invisible to future repeat-avoidance checks.
  const updatedMemory = await updateGithubFile(env, 'content-memory.json', (memoryData) => {
    memoryData.recent_posts = memoryData.recent_posts || [];
    memoryData.recent_posts.push({
      id: queueEntryId,
      feature_id: matchedEntry.feature_id,
      feature_name: matchedEntry.feature_name,
      artist: matchedEntry.artist || null,
      published_at: nowIso
    });
    if (matchedEntry.artist) {
      memoryData.recent_artists_used = memoryData.recent_artists_used || [];
      memoryData.recent_artists_used.push({ name: matchedEntry.artist, last_used: nowIso.slice(0, 10) });
    }
    memoryData._meta = memoryData._meta || {};
    memoryData._meta.last_updated = nowIso.slice(0, 10);
    return memoryData;
  }, `Log approved post to content memory: ${queueEntryId}`, fetchImpl, dryRun);

  return {
    success: true,
    dryRun: !!dryRun,
    queueEntryId,
    queueUpdated: !dryRun,
    contentMemoryUpdated: !dryRun,
    publishedAt: dryRun ? null : nowIso,
    preview: dryRun ? {
      queueEntryAfterChange: updatedQueue.queued_posts.find(p => p.id === queueEntryId),
      contentMemoryNewEntries: {
        recent_posts: updatedMemory.recent_posts.slice(-1),
        recent_artists_used: updatedMemory.recent_artists_used ? updatedMemory.recent_artists_used.slice(-1) : []
      }
    } : null
  };
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed, use POST.' }) };
  }
  try {
    const requestBody = JSON.parse(event.body || '{}');
    const result = await approvePost(process.env, requestBody);
    return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result) };
  } catch (err) {
    return { statusCode: 500, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: err.message }) };
  }
};

exports.approvePost = approvePost; // exported for tests
