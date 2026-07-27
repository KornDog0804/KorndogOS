/**
 * netlify/functions/generate-caption.js
 *
 * Server-side caption generation. Runs here (not in the browser) because
 * once this is deployed outside Claude.ai, a browser-side call to
 * api.anthropic.com has nowhere safe to put the API key — this function
 * holds ANTHROPIC_API_KEY as a Netlify env var instead, matching how
 * KornDog Social Engine already does it.
 *
 * Required env var: ANTHROPIC_API_KEY
 * Optional env var: GITHUB_REPO / GITHUB_BRANCH / GITHUB_DATA_PATH (to fetch
 *   live kornbrain.json for voice rules — same lookup as get-broadcast-state.js)
 *
 * POST body:
 *   {
 *     feature_id, feature_name, voice_profile,
 *     artist, song, importance, focus_points, tone
 *   }
 */

function rawUrl(repo, branch, dataPath, filename) {
  const prefix = dataPath ? `${dataPath.replace(/^\/|\/$/g, '')}/` : '';
  return `https://raw.githubusercontent.com/${repo}/${branch}/${prefix}${filename}`;
}

async function fetchKornbrain(env, fetchImpl) {
  const repo = env.GITHUB_REPO;
  const branch = env.GITHUB_BRANCH || 'main';
  const dataPath = env.GITHUB_DATA_PATH || '';
  if (!repo) throw new Error('GITHUB_REPO environment variable is not set.');
  const res = await fetchImpl(rawUrl(repo, branch, dataPath, 'kornbrain.json'));
  if (!res.ok) throw new Error(`Failed to fetch kornbrain.json: ${res.status}`);
  return res.json();
}

function buildSystemPrompt(kornbrain, voiceProfileId) {
  const profile = kornbrain.voice.profiles[voiceProfileId];
  if (!profile) throw new Error(`Unknown voice profile: ${voiceProfileId}`);
  const rules = kornbrain.voice.rules;
  const mission = kornbrain.business_mission;

  return `You are writing social copy for KornDog Records, an independent vinyl record shop. Follow this voice profile exactly:

VOICE: ${voiceProfileId}
${profile.description}
Tone words: ${profile.tone_words.join(', ')}
Example lines in this voice: ${profile.example_lines.join(' | ')}

BRAND MISSION: ${mission.purpose}

HARD RULES:
- Never use these banned words/phrases: ${rules.banned_words.join(', ')}
- Never write these hated phrases: ${rules.phrases_joey_hates.join(' | ')}
- No fake facts, no fake memories, no invented rarity claims
- This is an online-only store — never imply a physical storefront visit
- Sound like a real Gen X record store owner, not a marketing department

Respond ONLY with valid JSON, no markdown fences, no preamble, in this exact shape:
{"facebook_draft": "...", "instagram_draft": "..."}
Facebook: 60-200 words, conversational, one clear question or CTA.
Instagram: 40-100 words, tighter, strongest line first, include 4-6 relevant hashtags from: #KornDogRecords #VinylTherapy #NowSpinning #ComeDigDeeper #RealMusicForWeirdPeople.`;
}

async function callClaude(apiKey, systemPrompt, userPrompt, fetchImpl) {
  const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-6',
      max_tokens: 1000,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }]
    })
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Anthropic API error ${res.status}: ${errText}`);
  }
  const data = await res.json();
  const textBlock = (data.content || []).find(b => b.type === 'text');
  if (!textBlock) throw new Error('No text content in Anthropic response.');
  const cleaned = textBlock.text.replace(/```json|```/g, '').trim();
  return JSON.parse(cleaned);
}

async function generateCaption(env, requestBody, fetchImpl = fetch) {
  if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY environment variable is not set.');
  const kornbrain = await fetchKornbrain(env, fetchImpl);
  const systemPrompt = buildSystemPrompt(kornbrain, requestBody.voice_profile);

  const userPrompt = `Feature: ${requestBody.feature_name}
Artist: ${requestBody.artist || ''}
Song: ${requestBody.song || ''}
${requestBody.importance ? 'Why it matters: ' + requestBody.importance + '\n' : ''}${requestBody.focus_points ? 'Focus points:\n- ' + requestBody.focus_points.join('\n- ') + '\n' : ''}${requestBody.tone ? 'Tone note: ' + requestBody.tone : ''}${requestBody.revision_note ? '\n\nThis is a REVISION. Apply this feedback: ' + requestBody.revision_note : ''}`;

  return callClaude(env.ANTHROPIC_API_KEY, systemPrompt, userPrompt, fetchImpl);
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed, use POST.' }) };
  }
  try {
    const requestBody = JSON.parse(event.body || '{}');
    const result = await generateCaption(process.env, requestBody);
    return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result) };
  } catch (err) {
    return { statusCode: 500, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: err.message }) };
  }
};

exports.generateCaption = generateCaption; // exported for tests
