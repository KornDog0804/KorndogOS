/**
 * netlify/functions/generate-graphic-brief.js
 *
 * Same server-side pattern as generate-caption.js, producing the fields
 * for the Zombie Kitty Crate Digs graphic template (discovery-template.png):
 * Artist, Song, Genre, Sounds Like, Kitty Rating, Why We Dig It.
 *
 * This returns a structured BRIEF, not a rendered image — the actual
 * compositing happens client-side in index.html using the real template.
 *
 * why_we_dig_it has a hard length limit because it renders into a fixed-size
 * box on the template — overflow collides with the footer ticker text below
 * it. Enforced three ways: a strict prompt constraint, server-side
 * validation with one stricter retry if it's violated, and a word-boundary
 * trim as the absolute last resort (so a retry failure never breaks the
 * layout, even if it means an imperfect final sentence).
 *
 * Required env var: ANTHROPIC_API_KEY
 * POST body: { artist, song, importance }
 */

const WHY_WE_DIG_IT_MAX_CHARS = 125;
const WHY_WE_DIG_IT_MAX_WORDS = 22;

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
      max_tokens: 600,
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

function buildSystemPrompt() {
  return `You are filling in KornDog Records' Zombie Kitty Crate Digs graphic template. Respond ONLY with valid JSON, no markdown fences: {"artist":"...","song":"...","genre":"a short genre/vibe descriptor","sounds_like":"a short comparison, e.g. similar artists, separated by • if more than one","kitty_rating":"a number 1-10, digits only","why_we_dig_it":"see hard rules below"}.

HARD RULES for why_we_dig_it — this renders into a small fixed-size box on the actual graphic, overflow breaks the layout:
- Exactly 1 sentence.
- Maximum 22 words.
- Maximum 125 characters, counting spaces.
- No artist bio, no life story, no discography facts.
- Do not repeat the artist name or song title — they're already shown elsewhere on the graphic.
- Focus on ONE musical detail: a sound, a feeling, a specific sonic element. Not a summary of the whole song.

Never invent facts not implied by what's given — if genre isn't given, infer conservatively from the artist/song, don't fabricate specifics like pressing details.`;
}

function buildStricterRetryPrompt(previousAttempt) {
  return buildSystemPrompt() + `\n\nYour previous why_we_dig_it was too long: "${previousAttempt}" (${previousAttempt.length} characters). This is a HARD FAILURE. Try again — count your words before responding. 22 words maximum. 125 characters maximum. Cut ruthlessly; a short punchy line beats a complete thought that runs long.`;
}

function violatesLimits(text) {
  if (!text) return false; // empty is fine, just means nothing to show — not a violation
  const charCount = text.length;
  const wordCount = text.trim().split(/\s+/).filter(Boolean).length;
  return charCount > WHY_WE_DIG_IT_MAX_CHARS || wordCount > WHY_WE_DIG_IT_MAX_WORDS;
}

/**
 * Last-resort trim: cuts at the last full word that still fits within the
 * character limit. This only runs if the model violated the limit twice in
 * a row — a real fallback, not the primary mechanism.
 */
function trimToWordBoundary(text, maxChars) {
  if (text.length <= maxChars) return text;
  const cut = text.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(' ');
  const safe = lastSpace > 20 ? cut.slice(0, lastSpace) : cut;
  return safe.replace(/[,;:]$/, '').trim();
}

async function generateGraphicBrief(env, requestBody, fetchImpl = fetch) {
  if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY environment variable is not set.');

  const userPrompt = `Artist: ${requestBody.artist || ''}\nSong: ${requestBody.song || ''}\n${requestBody.importance ? 'Context: ' + requestBody.importance : ''}`;

  let result = await callClaude(env.ANTHROPIC_API_KEY, buildSystemPrompt(), userPrompt, fetchImpl);
  let wasTrimmed = false;

  if (violatesLimits(result.why_we_dig_it)) {
    const retryPrompt = buildStricterRetryPrompt(result.why_we_dig_it);
    const retryResult = await callClaude(env.ANTHROPIC_API_KEY, retryPrompt, userPrompt, fetchImpl);
    result = retryResult;

    if (violatesLimits(result.why_we_dig_it)) {
      // Two strikes — trim rather than loop indefinitely burning API calls.
      result.why_we_dig_it = trimToWordBoundary(result.why_we_dig_it, WHY_WE_DIG_IT_MAX_CHARS);
      wasTrimmed = true;
    }
  }

  result._why_we_dig_it_trimmed = wasTrimmed; // informational, lets the UI flag it if desired
  return result;
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed, use POST.' }) };
  }
  try {
    const requestBody = JSON.parse(event.body || '{}');
    const result = await generateGraphicBrief(process.env, requestBody);
    return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result) };
  } catch (err) {
    return { statusCode: 500, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: err.message }) };
  }
};

exports.generateGraphicBrief = generateGraphicBrief; // exported for tests
exports.violatesLimits = violatesLimits; // exported for tests
exports.trimToWordBoundary = trimToWordBoundary; // exported for tests
exports.WHY_WE_DIG_IT_MAX_CHARS = WHY_WE_DIG_IT_MAX_CHARS;
exports.WHY_WE_DIG_IT_MAX_WORDS = WHY_WE_DIG_IT_MAX_WORDS;
