/**
 * suggest-topic-core.js
 *
 * Same principle as weekly-theme-core.js — the real recommendation logic,
 * with data passed in rather than loaded from fs, so the CLI script, the
 * Netlify Function, and tests all call the exact same code.
 *
 * The one side effect this module has is the live Discogs fetch — that's
 * unavoidable (it's the whole point), but it's isolated in one function
 * (fetchDiscogsRecentAdditions) so tests can substitute a mock fetch.
 */

const { DAYS, STATUS, PIPELINE_STATUS, FEATURES } = require('../constants');

const DISCOGS_USER_AGENT = 'KornDogBroadcastBooth/1.0 +https://korndogrecords.com';

function daysSince(dateStr, referenceDate = new Date()) {
  if (!dateStr) return Infinity;
  const then = new Date(`${dateStr}T12:00:00`);
  const reference = new Date(referenceDate);
  reference.setHours(12, 0, 0, 0);
  return Math.floor((reference - then) / (1000 * 60 * 60 * 24));
}

function isoDate(d) { return d.toISOString().slice(0, 10); }

function getTuesdayOfSameWeek(targetDate) {
  const d = new Date(targetDate);
  const day = d.getDay();
  d.setDate(d.getDate() + (2 - day));
  return isoDate(d);
}

function isUsableCrateDigsEntry(entry) {
  return entry.status === STATUS.LOCKED_NOT_YET_PUBLISHED && entry.feature_id === FEATURES.CRATE_DIGS.id;
}

function findLockedCrateDigsTopic(queue, dateStr, dayName) {
  const posts = queue.queued_posts || [];
  return posts.find(p => {
    if (!isUsableCrateDigsEntry(p)) return false;
    if (p.publish_date && p.publish_date === dateStr) return true;
    if (!p.publish_date && p.target_day === dayName) return true;
    return false;
  }) || null;
}

function buildExclusionSet(contentMemory, windows, targetDate, dayName) {
  const excluded = new Set();
  for (const entry of contentMemory.recent_artists_used || []) {
    if (typeof entry !== 'object' || !entry.name || !entry.last_used) continue;
    if (daysSince(entry.last_used, targetDate) < windows.same_song_days) excluded.add(entry.name.toLowerCase());
  }
  if (dayName === 'thursday') {
    const tuesdayDate = getTuesdayOfSameWeek(targetDate);
    for (const entry of contentMemory.recent_artists_used || []) {
      if (typeof entry !== 'object' || !entry.name || !entry.last_used) continue;
      if (entry.last_used === tuesdayDate) excluded.add(entry.name.toLowerCase());
    }
  }
  return excluded;
}

/**
 * @param {string} username - Discogs username
 * @param {number} limit
 * @param {function} fetchImpl - injectable, defaults to global fetch (so tests can mock it)
 */
async function fetchDiscogsRecentAdditions(username, limit = 15, fetchImpl = fetch) {
  const url = `https://api.discogs.com/users/${encodeURIComponent(username)}/collection/folders/0/releases?sort=added&sort_order=desc&per_page=${limit}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetchImpl(url, { headers: { 'User-Agent': DISCOGS_USER_AGENT }, signal: controller.signal });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data.releases || !Array.isArray(data.releases)) return null;
    return data.releases.map(r => {
      const info = r.basic_information || {};
      const rawArtist = info.artists && info.artists[0] && info.artists[0].name;
      const rawTitle = info.title;
      if (!rawArtist || !rawTitle) return null;
      return {
        artist: rawArtist.replace(/\s*\(\d+\)\s*$/, ''),
        title: rawTitle,
        genres: info.genres || [],
        styles: info.styles || [],
        year: info.year || null,
        format: (info.formats && info.formats[0] && info.formats[0].name) || null,
        date_added: r.date_added ? r.date_added.slice(0, 10) : null
      };
    }).filter(Boolean);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function loadFallbackCandidates(fallbackData) {
  if (!fallbackData || !Array.isArray(fallbackData.candidates) || fallbackData.candidates.length === 0) return null;
  return fallbackData.candidates
    .filter(c => c.artist && (c.title || c.album || c.song))
    .map(c => ({
      artist: c.artist, title: c.title || c.album || c.song,
      genres: c.genres || [], styles: c.styles || [], year: c.year || null,
      format: c.format || null, date_added: c.date_added || null
    }));
}

function deriveAngle(candidate) {
  if (candidate.genres.length > 0) return `genre: ${candidate.genres[0]}`;
  if (candidate.styles.length > 0) return `style: ${candidate.styles[0]}`;
  if (candidate.format) return `format: ${candidate.format}`;
  return 'recently added to the collection';
}

function scoreAndRank(candidates, excludedArtists, source, referenceDate) {
  const filtered = candidates.filter(c => !excludedArtists.has((c.artist || '').toLowerCase()));
  const withRecency = filtered.map((c, idx) => ({ ...c, recencyRank: c.date_added ? daysSince(c.date_added, referenceDate) : idx }));
  withRecency.sort((a, b) => a.recencyRank - b.recencyRank);
  return withRecency.slice(0, 3).map((c, i) => ({
    rank: i + 1,
    artist: c.artist,
    song_or_album: c.title,
    candidate_type: c.format && /LP|album|vinyl/i.test(c.format) ? 'album' : 'release',
    reason: c.date_added ? `Added to the collection ${daysSince(c.date_added, referenceDate)} day(s) ago; outside all repeat windows.` : 'Verified fallback candidate; outside all repeat windows.',
    suggested_angle: deriveAngle(c),
    source,
    confidence: (c.genres.length > 0 || c.styles.length > 0) ? 'high' : 'medium'
  }));
}

/**
 * @param {object} kornbrain
 * @param {object} queue
 * @param {object} contentMemory
 * @param {object|null} fallbackData - parsed fallback-candidates.json, or null
 * @param {Date} targetDate
 * @param {function} fetchImpl - injectable fetch, for tests
 */
async function buildSuggestion(kornbrain, queue, contentMemory, fallbackData, targetDate, fetchImpl = fetch) {
  const dateStr = isoDate(targetDate);
  const dayName = DAYS[targetDate.getDay()];

  if (dayName !== 'tuesday' && dayName !== 'thursday') {
    return { date: dateStr, status: PIPELINE_STATUS.NOT_APPLICABLE, reason: `${dateStr} is a ${dayName}, not a Crate Digs day.` };
  }

  const queuedTopic = findLockedCrateDigsTopic(queue, dateStr, dayName);
  if (queuedTopic) {
    return {
      date: dateStr, feature_id: FEATURES.CRATE_DIGS.id, feature_name: FEATURES.CRATE_DIGS.name,
      status: PIPELINE_STATUS.LOCKED_FROM_QUEUE,
      source_status: { discogs_live: false, fallback_used: false, queue_locked: true },
      recommendations: [{
        rank: 1, artist: queuedTopic.artist || null, song_or_album: queuedTopic.song || queuedTopic.album || null,
        candidate_type: queuedTopic.song ? 'song' : 'album',
        reason: 'Manually locked in queue.json by Joey.',
        suggested_angle: queuedTopic.focus_points ? queuedTopic.focus_points[0] : null,
        source: 'queue', confidence: 'high'
      }],
      approval_required: true
    };
  }

  const windows = contentMemory.minimum_repeat_windows || { same_song_days: 90 };
  const excluded = buildExclusionSet(contentMemory, windows, targetDate, dayName);

  const discogsUsername = kornbrain.data_sources.platforms.discogs_username;
  const discogsCandidates = await fetchDiscogsRecentAdditions(discogsUsername, 15, fetchImpl);

  if (discogsCandidates && discogsCandidates.length > 0) {
    const recommendations = scoreAndRank(discogsCandidates, excluded, 'discogs_recent_activity', targetDate);
    if (recommendations.length > 0) {
      return {
        date: dateStr, feature_id: FEATURES.CRATE_DIGS.id, feature_name: FEATURES.CRATE_DIGS.name,
        status: PIPELINE_STATUS.RECOMMENDATIONS_READY,
        source_status: { discogs_live: true, fallback_used: false, queue_locked: false },
        recommendations, approval_required: true
      };
    }
  }

  const fallbackCandidates = loadFallbackCandidates(fallbackData);
  if (fallbackCandidates) {
    const recommendations = scoreAndRank(fallbackCandidates, excluded, 'fallback_candidates', targetDate);
    if (recommendations.length > 0) {
      return {
        date: dateStr, feature_id: FEATURES.CRATE_DIGS.id, feature_name: FEATURES.CRATE_DIGS.name,
        status: PIPELINE_STATUS.RECOMMENDATIONS_READY,
        source_status: { discogs_live: false, fallback_used: true, queue_locked: false },
        recommendations, approval_required: true
      };
    }
  }

  return {
    date: dateStr, feature_id: FEATURES.CRATE_DIGS.id, feature_name: FEATURES.CRATE_DIGS.name,
    status: PIPELINE_STATUS.NEEDS_INPUT,
    source_status: { discogs_live: false, fallback_used: false, queue_locked: false },
    reason: 'No live Discogs data available, and no verified fallback candidates provided.',
    approval_required: true
  };
}

module.exports = { buildSuggestion, fetchDiscogsRecentAdditions, buildExclusionSet, findLockedCrateDigsTopic };
