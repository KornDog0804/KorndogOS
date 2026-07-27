/**
 * weekly-theme-core.js
 *
 * The actual decision logic for "what should today's post be." Pure
 * functions only — no fs, no process.cwd, no network. Data goes in as
 * arguments, a brief comes out. This is what makes it safe to call from
 * three different places (the CLI script, a Netlify Function, and tests)
 * without three copies of the logic drifting apart.
 */

const { DAYS, STATUS, INACTIVE_STATUSES, PIPELINE_STATUS, FEATURES, getFeatureName, getFeatureVoiceProfile } = require('../constants');

function daysSince(dateStr, referenceDate = new Date()) {
  if (!dateStr) return Infinity;
  const then = new Date(`${dateStr}T12:00:00`);
  const reference = new Date(referenceDate);
  reference.setHours(12, 0, 0, 0);
  return Math.floor((reference - then) / (1000 * 60 * 60 * 24));
}

function buildAvoidList(contentMemory, windows, referenceDate) {
  const avoid = { artists: [], topics: [], opening_lines: [] };
  const withinWindow = (entry, windowDays) => {
    if (typeof entry === 'string') return false;
    if (!entry || !entry.last_used) return false;
    return daysSince(entry.last_used, referenceDate) < windowDays;
  };
  for (const entry of contentMemory.recent_artists_used || []) {
    if (withinWindow(entry, windows.same_song_days)) avoid.artists.push(typeof entry === 'string' ? entry : entry.name);
  }
  for (const entry of contentMemory.recent_topics_used || []) {
    if (withinWindow(entry, windows.same_song_days)) avoid.topics.push(typeof entry === 'string' ? entry : entry.name);
  }
  for (const entry of contentMemory.topics_to_avoid_for_now || []) {
    avoid.topics.push(typeof entry === 'string' ? entry : entry.name);
  }
  for (const entry of contentMemory.recent_questions_used || []) {
    if (withinWindow(entry, windows.same_question_days)) avoid.opening_lines.push(typeof entry === 'string' ? entry : entry.name);
  }
  return avoid;
}

function isLockedQueueEntry(entry) {
  return entry.status === STATUS.LOCKED_NOT_YET_PUBLISHED;
}

function findQueuedPostForToday(queue, dateStr, dayName) {
  const posts = queue.queued_posts || [];
  return posts.find(p => {
    if (INACTIVE_STATUSES.includes(p.status)) return false;
    if (p.publish_date && p.publish_date === dateStr) return true;
    if (!p.publish_date && p.target_day === dayName) return true;
    return false;
  }) || null;
}

function getWebsiteFeaturesAllowed(kornbrain) {
  const modules = kornbrain.website_context.website_modules || {};
  return Object.entries(modules).filter(([, isLive]) => isLive === true).map(([name]) => name);
}

function determineApprovalRequired(kornbrain) {
  return kornbrain.approval_style.never_publish_without_confirmation === true
    || kornbrain.automation_rules.auto_publish !== true;
}

function buildSourceRequirements(daySchedule, dayName) {
  const reqs = [];
  if (daySchedule.requires_real_album_or_topic) reqs.push("Joey's confirmed current spin (not invented)");
  if (daySchedule.requires_live_product_data) reqs.push('Live product data from site/Discogs/Whatnot — verified price, condition, availability');
  if (dayName === 'tuesday' || dayName === 'thursday') reqs.push("Discogs recent-activity feed for a fresh, unused artist/album");
  if (dayName === 'wednesday') reqs.push("Check queue.json for a locked Joey's Ear / Vinyl Therapy item before generating fresh");
  return reqs;
}

/**
 * @param {object} kornbrain - parsed kornbrain.json
 * @param {object} queue - parsed queue.json
 * @param {object} contentMemory - parsed content-memory.json
 * @param {Date} targetDate - the date to resolve for
 * @returns {object} the brief
 */
function buildBrief(kornbrain, queue, contentMemory, targetDate) {
  const dateStr = targetDate.toISOString().slice(0, 10);
  const dayName = DAYS[targetDate.getDay()];
  const daySchedule = kornbrain.posting_schedule[dayName];

  if (!daySchedule) {
    throw new Error(`No posting_schedule entry found for day "${dayName}" — check kornbrain.json.`);
  }

  const queuedPost = findQueuedPostForToday(queue, dateStr, dayName);
  const avoid = buildAvoidList(contentMemory, contentMemory.minimum_repeat_windows, targetDate);
  const websiteFeaturesAllowed = getWebsiteFeaturesAllowed(kornbrain);
  const approvalRequired = determineApprovalRequired(kornbrain);

  const isQuietDay = daySchedule.id === FEATURES.QUIET.id && !queuedPost;
  const lockedQueuedPost = queuedPost && isLockedQueueEntry(queuedPost) ? queuedPost : null;

  const resolvedFeatureId = (lockedQueuedPost && lockedQueuedPost.feature_id) || daySchedule.default_variant_id || daySchedule.id;
  const resolvedVoiceProfile = (lockedQueuedPost && lockedQueuedPost.voice_profile) || getFeatureVoiceProfile(resolvedFeatureId) || daySchedule.voice_profile || null;
  const resolvedFeatureName = (lockedQueuedPost && lockedQueuedPost.feature_name) || getFeatureName(resolvedFeatureId) || daySchedule.name;

  let status;
  const reasoning = [];
  if (queuedPost) {
    reasoning.push(`Found queue entry "${queuedPost.id}"`);
    reasoning.push(queuedPost.publish_date === dateStr ? `Matched publish_date exactly (${dateStr})` : `Matched via target_day fallback (${dayName})`);
  } else {
    reasoning.push(`No active queue entry found for ${dateStr} / ${dayName}`);
  }
  reasoning.push(`Resolved feature ID: ${resolvedFeatureId}`);
  reasoning.push(resolvedVoiceProfile ? `Applied voice profile: ${resolvedVoiceProfile} (resolved from the feature, not the calendar slot)` : 'No voice profile applies');

  const artistEntries = (contentMemory.recent_artists_used || []).filter(e => typeof e === 'object' && e.last_used);
  reasoning.push(artistEntries.length === 0
    ? 'Checked repeat memory — no logged artists yet, nothing excluded'
    : `Checked repeat memory against ${artistEntries.length} logged artist(s)`);

  if (isQuietDay) {
    status = PIPELINE_STATUS.NO_POST_SCHEDULED;
  } else if (lockedQueuedPost) {
    status = PIPELINE_STATUS.READY_FROM_QUEUE;
  } else if (queuedPost) {
    status = PIPELINE_STATUS.PENDING_QUEUE_ITEM;
    reasoning.push(`Queue entry status is "${queuedPost.status}" — not locked, so shown for visibility only`);
  } else {
    status = PIPELINE_STATUS.NEEDS_INPUT;
  }
  reasoning.push('Approval required before anything publishes');

  const assetLibrary = (kornbrain.visual_identity && kornbrain.visual_identity.logo_assets && kornbrain.visual_identity.logo_assets.asset_library) || [];
  // Relevant-to-this-feature assets first, everything else after — nothing is ever hidden,
  // just ordered so the likely pick is at the top of the list.
  const assetOptions = [...assetLibrary].sort((a, b) => {
    const aMatch = (a.use_for || []).includes(resolvedFeatureId) ? 0 : 1;
    const bMatch = (b.use_for || []).includes(resolvedFeatureId) ? 0 : 1;
    return aMatch - bMatch;
  });

  const brief = {
    date: dateStr,
    day: dayName,
    feature_id: resolvedFeatureId,
    feature_name: resolvedFeatureName,
    voice_profile: resolvedVoiceProfile,
    queued_post: queuedPost,
    source_requirements: isQuietDay ? [] : buildSourceRequirements(daySchedule, dayName),
    avoid,
    website_features_allowed: websiteFeaturesAllowed,
    asset_options: assetOptions,
    live_platform_state_note: 'Fetch platform-state.json for any current numbers — do not rely on values baked into a prior brief.',
    approval_required: approvalRequired,
    status,
    reasoning
  };
  if (isQuietDay) brief.note = daySchedule.purpose;
  return brief;
}

module.exports = { buildBrief, daysSince, buildAvoidList, findQueuedPostForToday, isLockedQueueEntry };
