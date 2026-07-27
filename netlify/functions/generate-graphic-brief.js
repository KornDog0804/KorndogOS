/**
 * netlify/functions/generate-graphic-brief.js
 *
 * Same server-side pattern as generate-caption.js, producing the fields
 * for the Zombie Kitty Crate Digs graphic template (discovery-template.png):
 * Artist, Start With, Genre, Sounds Like, Kitty Rating, Why We Dig It, Quote.
 *
 * This returns a structured BRIEF, not a rendered image — no image
 * generation is wired up here.
 *
 * Required env var: ANTHROPIC_API_KEY
 * POST body: { artist, song, importance }
 */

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

async function generateGraphicBrief(env, requestBody, fetchImpl = fetch) {
  if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY environment variable is not set.');

  const systemPrompt = `You are filling in KornDog Records' Zombie Kitty Crate Digs graphic template. Respond ONLY with valid JSON, no markdown fences: {"artist":"...","start_with":"a real song title","genre":"...","sounds_like":"a short comparison, e.g. similar artists","kitty_rating":"a number 1-10","why_we_dig_it":"one sentence, in Zombie Kitty's voice: playful, dark, punchy","quote":"a short punchy quote ending in Come Dig Deeper"}. CRITICAL: "start_with" must be a REAL, verifiable song title — never invent or guess one. If you are not highly confident a title is real, use the exact song already given in the input rather than naming a different one. Never invent facts not implied by what's given — if genre isn't given, infer conservatively from the artist/song, don't fabricate specifics like pressing details, band lineup, or release years unless explicitly provided.`;

  const userPrompt = `Artist: ${requestBody.artist || ''}
Song: ${requestBody.song || ''}
${requestBody.importance ? 'Context: ' + requestBody.importance : ''}`;

  return callClaude(env.ANTHROPIC_API_KEY, systemPrompt, userPrompt, fetchImpl);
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
