# KornDog Broadcast Booth — v2 (live pipeline)

This is the version where pressing buttons actually runs the pipeline:
`Generate Caption` → `generate-caption.js` (real Anthropic call, server-side)
`Approve` → `approve-post.js` → commits to `queue.json` and `content-memory.json`
in your GitHub repo, for real.

## What changed from the first version

- **`scripts/lib/weekly-theme-core.js`** and **`scripts/lib/suggest-topic-core.js`**
  hold the actual decision logic as pure, dependency-injected functions.
  `scripts/weekly-theme.js` and `scripts/suggest-topic.js` (the CLI tools)
  and `netlify/functions/get-broadcast-state.js` (what the Booth calls)
  both `require()` these same files. There is exactly one implementation,
  not a CLI version and a separate "for the web" version that can drift apart.
- **`booth.html`** no longer has embedded sample data or a Crate tab. It's a
  thin client that calls `/.netlify/functions/*` and shows you what comes back.
- **Four Netlify Functions** do the real work:
  - `get-broadcast-state.js` — reads live JSON from your GitHub repo, runs
    the real `buildBrief`/`buildSuggestion` logic, returns the resolved brief.
  - `generate-caption.js` — calls Anthropic server-side (your API key never
    reaches the browser).
  - `generate-graphic-brief.js` — same, for the Crate Digs graphic template fields.
  - `approve-post.js` — the SHA-fetch-then-PUT write, same pattern as
    `admin.html`'s GitHub calls: fetch the live SHA immediately before saving,
    never assume a stale one.

## What is and isn't tested — read this before you trust it

**Tested, for real, in this environment:**
- `scripts/weekly-theme.js` and `scripts/suggest-topic.js` — ran against
  five real dates, output matches the pre-refactor version exactly (proves
  the refactor into lib files didn't change behavior).
- `tests/run-tests.js` — 18 tests, all passing, running the ACTUAL exported
  function code (`resolveBroadcastState`, `generateCaption`,
  `generateGraphicBrief`, `approvePost`) against mocked GitHub and Anthropic
  API responses. This proves: request URLs and bodies are built correctly,
  responses are parsed correctly, `queue.json` gets exactly the right entry
  mutated (verified other entries are untouched), `content-memory.json` gets
  the right fields appended, errors surface clearly instead of failing
  silently, and a failed write doesn't leave a partial commit (queue.json
  succeeding while content-memory.json silently fails, etc.).
- I deliberately broke `approve-post.js` (commented out the status update)
  and confirmed the test suite catches it with an exact diff, then confirmed
  it passes clean again once fixed — the same regression-proof method used
  throughout this project, applied here too.

**NOT tested, because this environment has no network access and no
credentials:**
- A real deploy to Netlify.
- A real `GITHUB_TOKEN` actually authenticating and writing to your real repo.
- A real `ANTHROPIC_API_KEY` call to the live API.
- Whatever your actual repo's file layout is (I don't know your real repo
  name or whether `kornbrain.json` etc. live at the root or in a subfolder).

**What this means practically:** the logic is genuinely solid — 18 passing
tests against realistic mocked responses is real evidence, not decoration.
But "the mocks behave the way I believe GitHub's and Anthropic's real APIs
behave" is still an assumption until you run it once for real. Do your first
Approve on a low-stakes test entry, not the actual queued post, and watch
your repo's commit history to confirm both files updated the way you expect.

## Deployment steps

1. **Put the data files in your repo.** Commit `kornbrain.json`, `queue.json`,
   `content-memory.json`, and (optionally) `fallback-candidates.json` to
   whichever repo/branch/folder you want the Booth to read from. This can be
   the same repo as `korndogrecords.com`, or its own repo — your call.

2. **Set Netlify environment variables** (Site settings → Environment variables):

   | Variable | Example | Required by |
   |---|---|---|
   | `GITHUB_TOKEN` | a fine-grained PAT scoped to this repo, contents read/write | `approve-post.js` |
   | `GITHUB_REPO` | `KornDog0804/korndog-records-site` | all functions |
   | `GITHUB_BRANCH` | `main` (optional, defaults to `main`) | all functions |
   | `GITHUB_DATA_PATH` | `data` or leave blank for repo root (optional) | all functions |
   | `ANTHROPIC_API_KEY` | your existing key (same one Social Engine uses) | `generate-caption.js`, `generate-graphic-brief.js` |

   Note: `get-broadcast-state.js` and `generate-caption.js` read via
   `raw.githubusercontent.com`, which needs **no token** for a public repo.
   If your repo is private, those reads will fail — see the comment at the
   top of `get-broadcast-state.js` for the switch to authenticated reads.

3. **Deploy.** This folder is already Netlify-shaped (`netlify.toml` points
   at `netlify/functions`). Connect the repo in Netlify, or drag-and-drop
   deploy, or `netlify deploy` from the CLI — whichever you already use for
   your other KornDog Netlify sites.

4. **Before touching the real queue:** run `npm test` locally first (zero
   dependencies, just Node) to confirm nothing broke in transit. Then open
   the deployed `booth.html`, let it load today's post, and check the
   "Why did it choose this?" panel matches what you expect before generating
   or approving anything.

5. **First real Approve:** do it on a test entry if you have one, or watch
   your repo's commit history closely on the first real one. Two commits
   should land — one to `queue.json`, one to `content-memory.json` — a few
   seconds apart.

## Local commands

```
npm test              # run the 18 mocked-API tests
npm run validate:brand    # structural + cross-file validation of the JSON data
npm run theme -- --date 2026-07-29    # CLI: what would today's brief be
npm run suggest -- --date 2026-07-30  # CLI: Crate Digs candidates for that date
```

## Preview Mode / Live Mode

`booth.html` opens in **🟢 Preview Mode** by default — Approve still calls
the real `approve-post.js` function, which still does the real GitHub `GET`
(so what you see is real, current data), but it never does the `PUT`.
Instead it shows you exactly what *would* be written: the queue entry after
the change, and the new `content-memory.json` entries. Nothing in your repo
moves.

Switch to **🔴 Live Mode** only when you're ready for Approve to actually
commit. The button label itself changes ("Preview Approve" vs "Approve
(writes to repo)") so there's no ambiguity at the moment you click it.

This was added specifically so you can exercise the entire browser → Netlify
→ GitHub → Anthropic → back-to-GitHub flow with a real queue entry, as many
times as you want, before ever risking a real commit.

## The one thing left to do: a real end-to-end run

Everything above is genuinely tested — but only against mocks. The only way
to close the remaining gap is one real walkthrough, on your actual
deployment, with a disposable entry. Here's the exact sequence:

1. **Create a throwaway queue entry.** Add a second entry to `queue.json`
   with an obviously fake id (e.g. `"id": "q-test-delete-me"`), a real
   artist/song so generation has something to work with, `"status":
   "locked_not_yet_published"`, and a `publish_date` of today. Commit it.

2. **Deploy** with all five env vars set (see table above).

3. **Open `booth.html`.** Confirm it loads *this* test entry — check the
   artist/song match what you just committed, not stale cached data.

4. **Stay in Preview Mode.** Click Generate Caption — confirm real,
   sensible text comes back (not an error, not a Anthropic 401/500). Click
   Generate Graphic — same check.

5. **Click "Preview Approve."** Read the JSON preview it shows you. Confirm
   `queueEntryAfterChange.status` says `"published"` and
   `contentMemoryNewEntries` has the right artist name. This proves the
   whole read path and the mutation logic work against your real repo,
   without risk.

6. **Switch to Live Mode.** Click "Approve (writes to repo)." Watch your
   repo's commit history — two commits should land within a few seconds,
   one to `queue.json`, one to `content-memory.json`.

7. **Confirm the loop closed:** reload `booth.html` for the same date. The
   test entry should no longer show as "Locked and ready" (its status is
   now `published`, so `get-broadcast-state.js` won't surface it as active).

8. **Delete the test entry** from `queue.json` (or leave it — `published`
   entries are inert either way, they just clutter the file).

If all eight steps go as described, you've proven the full pipeline for
real, not just against mocks — and from then on, Preview Mode is there
every time you want to sanity-check something unusual before committing to
it live.

## Still not built

`generate-graphic-brief.js` returns a structured brief (Artist / Genre /
Sounds Like / Kitty Rating / Quote), not a rendered image — no image
generation is wired up anywhere in this project. The Booth shows a styled
CSS mock of the discovery-template layout using those fields, which is a
preview of the copy, not the final graphic.

## Media Assistant UI (v2)

The default `index.html` is now a mobile-first KornDog Media Assistant rather than a developer-heavy dashboard.

- **Today**: one clear mission and next action
- **Week**: seven-day schedule with tap-to-open days
- **Templates**: approved Brand Brain assets in one vault
- **Tools**: KornDog site, Discogs, Whatnot, Fourthwall, Instagram, plus a device-saved GhostKernel shortcut

The existing Netlify functions, preview/live safety controls, topic locking, caption generation, graphic generation, approval flow, and repo writes remain intact underneath the simplified interface.
