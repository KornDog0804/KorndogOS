# Broadcast Booth — Production Readiness Checklist

Work through this in order. Don't check a box on faith — each one has a
concrete thing to look at. If any box fails, stop and fix it before moving
to the next one; later steps assume earlier ones actually work.

Use a disposable test queue entry for all of this (see README.md's
"real end-to-end run" section for the exact throwaway-entry setup). Stay in
**Preview Mode** through step 6 — don't flip to Live until step 6 passes.

---

- [ ] **1. Deploy to Netlify**
  Site builds without errors. Visiting the deployed `booth.html` URL loads
  the page (even if it then errors on data — that's step 3, not this one).

- [ ] **2. Set GITHUB_TOKEN**
  Set in Netlify env vars. Scoped to contents read/write on the specific
  repo, not broader than it needs to be.

- [ ] **3. Set ANTHROPIC_API_KEY**
  Set in Netlify env vars. Same key your other KornDog tools already use is fine.

- [ ] **4. Generate one caption**
  Open the Booth, load a real (or disposable test) queue entry, click
  Generate Caption. Pass = real, sensible text in your actual voice — not
  an error, not a 401, not garbled JSON.

- [ ] **5. Generate one graphic brief**
  Click Generate Graphic on the same entry. Pass = Artist/Genre/Sounds
  Like/Kitty Rating/Quote all populate with real content, no placeholders.

- [ ] **6. Approve one post — in Preview Mode first**
  Click "Preview Approve." Pass = you get a JSON preview showing
  `queueEntryAfterChange.status: "published"` and a matching
  `content-memory` entry with the right artist. Nothing in your repo
  changes yet — confirm that too (repo commit history unchanged).

  **Now switch to Live Mode and do it for real.**

- [ ] **7. Verify GitHub commit**
  Check your repo's commit history. Two new commits should exist, a few
  seconds apart: one touching `queue.json`, one touching
  `content-memory.json`. Open the diffs — do they look like what you'd expect?

- [ ] **8. Verify content-memory.json updated**
  Open the file (or the commit diff from step 7). Confirm `recent_posts`
  has a new entry with the right `feature_id`/`artist`, and
  `recent_artists_used` has a new `{name, last_used}` entry with today's date.

- [ ] **9. Verify queue entry marked published**
  Reload `booth.html` for the same date. Pass = the entry no longer shows
  as "Locked and ready" — because its status is now `published`,
  `get-broadcast-state.js` correctly stops surfacing it as active.

---

If all nine pass: this is v1.0. Not "basically working" — actually proven,
end to end, against your real infrastructure. Everything before this
checklist was tested against mocks, which is real evidence but a different
claim than "runs in production." This is the thing that upgrades it from
one to the other.

**Do not add the History page, or anything else, until this checklist is
fully checked.** A feature built on top of an unverified foundation just
means you find out about both problems at once, later, when it's harder to
tell which one is which.
