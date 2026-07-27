/**
 * constants.js
 *
 * Shared vocabulary for the KornDog content pipeline. Every script should
 * import from here instead of hardcoding strings — that's the whole point.
 * If a status or feature name ever needs to change, it changes in exactly
 * one place.
 *
 * IDs (feature_id, status values) are permanent contracts — scripts make
 * decisions based on these. Display names (feature_name) are presentation
 * only and can be edited freely without touching any script logic.
 */

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

const STATUS = {
  LOCKED_NOT_YET_PUBLISHED: 'locked_not_yet_published',
  PENDING: 'pending',
  PUBLISHED: 'published',
  CANCELLED: 'cancelled'
};

// Statuses that mean "don't use this queue entry anymore" — used by both
// weekly-theme.js and suggest-topic.js when filtering queue.json.
const INACTIVE_STATUSES = [STATUS.PUBLISHED, STATUS.CANCELLED];

// Statuses used in weekly-theme.js / suggest-topic.js OUTPUT (the brief/suggestion
// itself) — distinct from STATUS above, which describes a queue.json entry's state.
const PIPELINE_STATUS = {
  NOT_APPLICABLE: 'not_applicable',
  NO_POST_SCHEDULED: 'no_post_scheduled',
  LOCKED_FROM_QUEUE: 'locked_from_queue',
  READY_FROM_QUEUE: 'ready_from_queue',
  PENDING_QUEUE_ITEM: 'pending_queue_item',
  RECOMMENDATIONS_READY: 'recommendations_ready',
  NEEDS_INPUT: 'needs_input'
};

const VOICE_PROFILES = {
  JOEY_SOCIAL: 'joeySocial',
  JOEY_THERAPY: 'joeyTherapy',
  ZOMBIE_KITTY: 'zombieKitty'
};

// Mirrors kornbrain.json's posting_schedule ids. Wednesday's slot in
// kornbrain.json uses id "wednesday_feature" (a calendar slot, not a real
// content feature) with a default_variant_id pointing at one of these two
// real features. Queue entries and generated content always use a SPECIFIC
// feature_id (vinyl_therapy or joeys_ear) — never a slot id.
//
// voiceProfile lives HERE, on the feature, not on the schedule slot —
// that's the fix for the bug where a queued joeys_ear post was inheriting
// Wednesday's slot-level joeyTherapy default instead of its own joeySocial.
const FEATURES = {
  WHATS_SPINNING_TODAY: { id: 'whats_spinning_today', name: "What's Spinning Today", voiceProfile: VOICE_PROFILES.JOEY_SOCIAL },
  KORNDOG_QUESTION_OF_THE_WEEK: { id: 'korndog_question_of_the_week', name: 'KornDog Question of the Week', voiceProfile: VOICE_PROFILES.JOEY_SOCIAL },
  CRATE_DIGS: { id: 'crate_digs', name: "Zombie Kitty's Crate Digs", voiceProfile: VOICE_PROFILES.ZOMBIE_KITTY },
  VINYL_THERAPY: { id: 'vinyl_therapy', name: 'Vinyl Therapy Wednesday', voiceProfile: VOICE_PROFILES.JOEY_THERAPY },
  JOEYS_EAR: { id: 'joeys_ear', name: "Joey's Ear", voiceProfile: VOICE_PROFILES.JOEY_SOCIAL },
  FOR_SALE_FRIDAY: { id: 'for_sale_friday', name: 'For Sale Friday', voiceProfile: VOICE_PROFILES.JOEY_SOCIAL },
  SPECIAL_ANNOUNCEMENT: { id: 'special_announcement', name: 'Special Announcement', voiceProfile: VOICE_PROFILES.JOEY_SOCIAL },
  QUIET: { id: 'quiet', name: 'Quiet', voiceProfile: null }
};

// Fast lookup: feature_id -> { id, name, voiceProfile }
const FEATURE_BY_ID = Object.fromEntries(
  Object.values(FEATURES).map(f => [f.id, f])
);

function getFeatureById(featureId) {
  return FEATURE_BY_ID[featureId] || null;
}

function getFeatureName(featureId) {
  const f = getFeatureById(featureId);
  return f ? f.name : null;
}

function getFeatureVoiceProfile(featureId) {
  const f = getFeatureById(featureId);
  return f ? f.voiceProfile || null : null;
}

module.exports = {
  DAYS,
  STATUS,
  INACTIVE_STATUSES,
  PIPELINE_STATUS,
  VOICE_PROFILES,
  FEATURES,
  FEATURE_BY_ID,
  getFeatureById,
  getFeatureName,
  getFeatureVoiceProfile
};
