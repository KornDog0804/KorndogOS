# KornOS v1.1 — History (design notes, not yet built)

Do not implement any of this until PRODUCTION_CHECKLIST.md is fully checked
and KornOS v1.0 is declared complete. This file exists so the design isn't
lost between now and then — nothing more.

## The publication record

Each approved post gets one self-contained record — History reads this and
never regenerates or cross-references anything:

```json
{
  "feature_id": "joeys_ear",
  "artist": "Sleep Token",
  "song": "Gods",
  "approved_caption": {
    "facebook": "...",
    "instagram": "..."
  },
  "graphic_brief": { "artist": "...", "genre": "...", "quote": "..." },
  "approved_by": "joey",
  "published_at": "2026-07-29T14:22:17Z",
  "revision": { "count": 2 },
  "github": {
    "sha": "abc123...",
    "commit_url": "https://github.com/.../commit/abc123",
    "branch": "main"
  }
}
```

Store these in a new `history.json` (or a `publication_log` array inside
`content-memory.json` — decide when it's actually built, based on how big
this grows; a single growing file vs. per-record files is a real tradeoff
worth thinking about with real data volume in front of you, not
speculatively now).

## What changes in existing code, when this is built

**`booth.html`'s revise flow** — `generatedDrafts` currently has no
revision counter. Add one: increment on every successful `submitRevision()`
call, reset to 0 on a fresh `Generate Caption`, include it in the
`approve-post` request body.

**`approve-post.js`** — capture `commit.sha` from both `githubPut()`
responses (currently discarded), build the `commit_url` from
`repo`/`sha`, and write the full publication record above instead of
today's minimal `recent_posts` entry.

**A new read path** — `get-broadcast-state.js` doesn't need to change;
History is a separate view reading `history.json` directly, not part of
today's brief resolution.

## Why self-contained beats SHA-only

A bare commit SHA means History has to fetch the commit, parse the diff,
and re-derive "what was the caption" from a JSON patch — fragile, and slow
if History is ever browsed on mobile with a spotty connection. The full
record means History is just `history.json` plus a `<pre>` tag. The commit
SHA/URL still matters — it's the audit trail, the "prove this actually
shipped" — but it's provenance, not the primary data source.

## On the "this could work for other brands" observation

Worth being precise about what's actually true here, not just complimentary:
`kornbrain.json` is the only file with KornDog-specific content. Every
script (`weekly-theme-core.js`, `suggest-topic-core.js`, and the four
functions) operates on the *shape* of that file — `posting_schedule`,
`voice.profiles`, `business_mission` — not its contents. Swap in a
different brand's `kornbrain.json` with the same shape, and the engine
doesn't know the difference. That's a real property of the architecture,
not a stretch. It's also not evidence this should become a product — one
well-decoupled instance proves the boundaries are sound, not that there's
demand for a second one. Worth noting as an honest architectural strength,
without reading more into it than that.
