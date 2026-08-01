/**
 * netlify/functions/get-broadcast-state.js
 *
 * Reads live kornbrain.json/queue.json/content-memory.json/fallback-candidates.json
 * from GitHub (public raw content — no token needed for reads), then calls the
 * EXACT SAME buildBrief/buildSuggestion logic as the CLI scripts. This is not a
 * reimplementation of weekly-theme.js/suggest-topic.js — it requires the same
 * lib files.
 *
 * Query params:
 *   ?date=YYYY-MM-DD   (optional, defaults to today)
 *
 * Required env vars:
 *   GITHUB_REPO          e.g. "KornDog0804/korndog-records-site"
 *   GITHUB_BRANCH        e.g. "main" (optional, defaults to "main")
 *   GITHUB_DATA_PATH     folder inside the repo where the JSON files live,
 *                        e.g. "data" or "" for repo root (optional, defaults to "")
 *
 * NOTE ON PRIVATE REPOS: this reads via raw.githubusercontent.com, which only
 * works for PUBLIC repos without a token. If the data files live in a private
 * repo, switch these reads to the authenticated GitHub Contents API (same
 * pattern as approve-post.js's writes) using GITHUB_TOKEN.
 */

const { buildBrief } = require('../../scripts/lib/weekly-theme-core');
const { buildSuggestion } = require('../../scripts/lib/suggest-topic-core');

function rawUrl(repo, branch, dataPath, filename) {
  const prefix = dataPath ? `${dataPath.replace(/^\/|\/$/g, '')}/` : '';
  return `https://raw.githubusercontent.com/${repo}/${branch}/${prefix}${filename}`;
}

async function fetchJson(url, fetchImpl) {
  const res = await fetchImpl(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: ${res.status} ${res.statusText}`);
  }
  return res.json();
}

async function fetchJsonOptional(url, fetchImpl) {
  try {
    const res = await fetchImpl(url);
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

/**
 * Exported separately from the Netlify handler so tests can call it directly
 * with an injected fetchImpl, without needing to construct a fake Lambda event.
 */
async function resolveBroadcastState(env, dateStr, fetchImpl = fetch) {
  const repo = env.GITHUB_REPO;
  const branch = env.GITHUB_BRANCH || 'main';
  const dataPath = env.GITHUB_DATA_PATH || '';

  if (!repo) {
    throw new Error('GITHUB_REPO environment variable is not set.');
  }

  const [kornbrain, queue, contentMemory] = await Promise.all([
    fetchJson(rawUrl(repo, branch, dataPath, 'kornbrain.json'), fetchImpl),
    fetchJson(rawUrl(repo, branch, dataPath, 'queue.json'), fetchImpl),
    fetchJson(rawUrl(repo, branch, dataPath, 'content-memory.json'), fetchImpl)
  ]);
  const [fallbackData, ghostkernelState] = await Promise.all([
    fetchJsonOptional(rawUrl(repo, branch, dataPath, 'fallback-candidates.json'), fetchImpl),
    fetchJsonOptional(rawUrl(repo, branch, dataPath, 'ghostkernel-state.json'), fetchImpl)
  ]);

  const targetDate = dateStr ? new Date(dateStr + 'T12:00:00') : new Date();
  const brief = buildBrief(kornbrain, queue, contentMemory, targetDate);

  let suggestion = null;
  if (brief.feature_id === 'crate_digs' && brief.status === 'needs_input') {
    // No locked queue entry for a Crate Digs day — actually run the recommendation engine.
    suggestion = await buildSuggestion(kornbrain, queue, contentMemory, fallbackData, targetDate, fetchImpl);
  }

  return { brief, suggestion, ghostkernel_state: ghostkernelState };
}

exports.handler = async (event) => {
  try {
    const dateStr = event.queryStringParameters && event.queryStringParameters.date;
    const result = await resolveBroadcastState(process.env, dateStr);
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(result)
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: err.message })
    };
  }
};

exports.resolveBroadcastState = resolveBroadcastState; // exported for tests
