# Production hardening: limits, quota, background builds, plan editing and sharing, observability, tests, CI

## Goal

Act on the professional review of Vortex. Close the real production risks, add the safety net (tests, CI,
monitoring), make plan building honest and resumable, and add the product features the review called
out (plan editing, shareable plans, accessibility). Each item below is either built here, or listed
under "Not in this change" with the reason and what it would take.

## Skills and docs read

- AGENTS.md (§5 boundaries, §7 decisions, §12 pitfalls, §13 checks).
- `node_modules/next/dist/docs/`:
  - `after` (work after the response; bounded by the route's `maxDuration`).
  - `fetch` (`next.revalidate`; only `200` responses are stored in the Data Cache).
  - `instrumentation.ts` (`onRequestError`).
- sanity-best-practices (mutations, `ifRevisionID`, `inc` patches, private `.`-ids).
- PostHog conventions already used in `lib/analytics/events.ts`, plus PostHog's LLM-analytics event
  `$ai_generation`.

## Code inspected (on `main` at 181d733)

- **Search:**
  - `app/api/search/route.ts`: public. No auth, no rate limit, no origin check.
  - `lib/search/*`: model fallback chains, keyword pass, grounding.
  - `components/search/search-results.tsx`: same-origin JSON POST.
- **Plans:**
  - `app/api/plans/route.ts`: one synchronous request, `maxDuration` 60. Its 400 message still says
    "3–120".
  - `app/api/plans/[key]/{route,progress,quiz}.ts`: no origin check.
  - `lib/plans/{design,pick,youtube,quiz,transcript,quota,store,model,limits}.ts`.
  - `app/plans/**`, `components/plans/*`, `app/my-learning/page.tsx` (`PlanCard`).
  - `studio/schemaTypes/documents/plan.ts`.
- **Write routes:**
  - `app/api/progress`, `app/api/enroll`: no origin check.
  - `app/api/ideas/**`: uses `rejectCrossSite` and `readJson` from `lib/ideas/request.ts`.
- **Concurrency:** `sanity/lib/cas.ts` (compare-and-set with retry), `lib/plans/quota.ts`.
- **Analytics:**
  - `lib/posthog-server.ts`, `instrumentation-client.ts` (client already has
    `capture_exceptions: true`).
  - `search_result_opened` already records the clicked position. Click tracking exists, so only the
    outcome data is missing.
- **Video:** `components/lesson/lesson-video.tsx` already renders a poster and mounts the iframe only
  on play. The lazy embed the review suggested is already in place.
- **Repo:**
  - No tests, no `.github/workflows`, no `instrumentation.ts`.
  - [Eternal128/vortex#8](https://github.com/Eternal128/vortex/pull/8) (`/api/revalidate`) is open and
    mergeable.
  - Seed data: `studio/scripts/seed/seed.ndjson` (154 docs, no video docs).

## Decisions and assumptions

### A. Quick fixes and security

1. **Plan error message.** The 400 says "3–300 characters", using `GOAL_MIN` and `GOAL_MAX`.
2. **One same-origin guard.**
   - Move `rejectCrossSite` and `readJson` to `lib/security/request.ts`, and re-point the Ideas
     imports.
   - Apply it to every state-changing route:
     - `/api/progress`, `/api/enroll`
     - `/api/plans` (POST), `/api/plans/[key]` (DELETE, PATCH), `/api/plans/[key]/progress`,
       `/api/plans/[key]/quiz`
     - the new share and copy routes
     - `/api/search`: it's read-only, but a cross-site page could otherwise spend the model budget
       through visitors' browsers.
3. **Search rate limit, two tiers** (`lib/rate-limit.ts`).
   - **Who it's keyed by:** the Clerk user id when signed in. Otherwise the first `x-forwarded-for`
     hop, HMAC-hashed with a key derived from the server's write token. No raw IP is ever stored.
   - **Where it's stored:** a sliding one-hour window of timestamps in a private
     `rateLimit.<hash>` document, updated with the existing compare-and-set helper. It holds across
     serverless instances, needs no new vendor, and follows the plan-quota pattern.
   - **Tier 1, model budget:** after 20 searches an hour (40 when signed in), search skips the LLM
     and returns keyword-only results with the existing keyword reply. The learner still gets
     results, and Groq tokens are protected.
   - **Tier 2, hard cap:** above 120 an hour, return `429` with a `Retry-After` header and a friendly
     message in the search UI.
   - **Failure mode:** if the limiter itself fails (Sanity down), search continues, but on the
     keyword path only. It fails safe on cost and stays up for users.
   - **Boundary note:** the search route stays read-only for content. The counter is app state, like
     the plan quota, so this is the one write the route makes.

### B. YouTube quota

4. **Cache lookups.** `videoCandidates` normalises the query (lowercase, collapse spaces) and both
   YouTube calls use `fetch` with `next: { revalidate: 7 days, tags: ["youtube"] }`. Only `200`s
   are cached, so a quota error is never cached. Repeated lesson queries across plans cost 0 units.
5. **Store alternates.** Each plan lesson stores up to 4 alternate candidates (the ones already
   fetched), so swapping a video later costs no quota.

### C. Content cache webhook

6. **Merge PR #8 first.** Review the CodeRabbit docs commit on it, merge
   [Eternal128/vortex#8](https://github.com/Eternal128/vortex/pull/8) into `main`, then branch from
   the result. Its route gets unit tests here (item 13).

### D. Background plan builds with real progress

7. **The request does only the fast, decisive part.** `POST /api/plans` runs these steps in order:
   1. Guard, authenticate, validate, and reserve a quota slot.
   2. Design the syllabus. This stays synchronous, so a refusal is still shown immediately.
   3. Create the plan with `status: "building"`. It holds the outline (module and lesson titles,
      objectives, search queries), no videos yet, and `buildDone: 0, buildTotal: n`.
   4. Return `201 { key }` and schedule the video work with `after()`.
8. **The background build** (`lib/plans/build.ts`) runs in three stages:
   1. Fetch candidates per lesson with a concurrency of 4, incrementing `buildDone` atomically with
      `patch.inc`. Stage: `finding`.
   2. Run the LLM relevance pick. Stage: `choosing`.
   3. Write the lessons with their video and alternates, and set `status: "ready"`.

   **Failure:** fewer than 6 lessons, a YouTube quota error, or any thrown error sets
   `status: "failed"` with a learner-safe `buildError`.
9. **Stuck builds.** A plan still `building` after 3 minutes is reported as failed on read, which
   covers a killed function. Plans without a `status` (all existing ones) read as `ready`.
10. **What the learner sees.**
    - The composer shows only "Designing your syllabus" (true at that point), then opens
      `/plans/[key]` straight away.
    - While building, the plan page shows the real syllabus. Each lesson shows a placeholder until
      its video arrives, and a live "Matched 7 of 12 lessons" line comes from `GET /api/plans/[key]`
      polled every 1.5s, refreshing when ready.
    - The learner can leave and come back. My Learning shows "Building…" or "Couldn't finish".
    - A failed plan shows the reason and a Delete button.
    - A plan lesson page for a lesson without a video redirects to the plan.
    - `maxDuration` stays at 60, the same budget as today.

### E. Plan editing and sharing

11. **Editing** (`PATCH /api/plans/[key]`, owner-only, compare-and-set on the plan, ready plans only).
    - **Edit operations** are a pure, unit-tested function `applyPlanEdit(modules, op)`:
      - `swapVideo`: next unused alternate. It resets that lesson's quiz, score and completion,
        because they belong to the old video. Hidden for lessons with no alternates, which covers
        all older plans.
      - `removeLesson`: a plan keeps at least one lesson, and an emptied module is removed.
      - `moveLesson` and `moveModule`: up or down within the plan.
    - **UI:** small icon buttons on the plan page, with an accessible name on each.
12. **Sharing.**
    - **Turning it on and off:** `POST /api/plans/[key]/share` with `{ shared: boolean }` sets
      `shared` and, on first share, a random 16-hex `shareId`. Turning it off makes the link stop
      working, because shared pages query `shared == true`.
    - **The public pages:**
      - `/shared/[shareId]`: the syllabus, the creator credit per video, and no progress.
      - `/shared/[shareId]/[lesson]`: the embedded video, read-only, no quiz.
      - Both are server-rendered. They read only display fields: never `userId`, the owner key, or
        quiz answers.
    - **Save a copy:** `POST /api/plans/copy` with `{ shareId }` clones the plan into the signed-in
      learner's plans. It uses no model or YouTube quota and has no progress. Copies are capped at
      10 a day per learner, using the same counter as item 3.
    - **Discoverability:** shared pages are `noindex`.

### F. Observability (PostHog, already in the stack; no new vendor)

13. **Server errors.** A new `instrumentation.ts` exports `onRequestError`, which calls posthog-node
    `captureException` with the route path, route type and digest. It never sends headers or bodies.
    Client errors are already captured.
14. **LLM calls.** Every LLM call emits PostHog's `$ai_generation` event via `lib/analytics/llm.ts`.
    - **Calls covered:** search query, search answer, plan design, video pick, quiz.
    - **Properties:** `$ai_model`, `$ai_provider`, `$ai_latency`, `$ai_input_tokens`,
      `$ai_output_tokens`, `$ai_is_error`, `$ai_trace_id`, `feature`, and `fallback_index` (which
      model in the fallback chain answered).
    - **Never sent:** prompts and outputs.
15. **Search outcome.** `search_performed` gains `model_outcome` (`answered` | `over_budget` |
    `failed` | `rate_limited`) and `keyword_only`. Together with the existing click event, this
    measures search quality.
16. **Plan build telemetry.**
    - `plan_build_finished`: outcome, lessons matched, duration, and cache hits from `x-vercel-cache`
      where present.
    - `youtube_quota_exhausted`.
    - `plan_quiz_generated`, with `transcript_source` (`captions` | `objective_only`). This makes the
      undocumented caption endpoint's failure rate visible.

### G. Tests

17. **Unit tests (Vitest).** `server-only` is aliased to an empty module. Fakes stand in for the
    Sanity client, `fetch` and the AI SDK, so tests never call real services.
    - **Search:** `queryTerms`, `mergeHits`, and `groundHits` (it drops unknown ids, keeps video
      seconds only when valid, and sorts correctly).
    - **YouTube and picking:** `videoCandidates` filters (duration window, live, private,
      non-English) and query normalisation; `pickVideos` (uniqueness, `-1`, judge-failure fallback).
    - **Concurrency and limits:**
      - `compareAndSet`: retries on 409 and gives up after its retry limit.
      - Quota: of 7 parallel requests, exactly 5 are admitted (against an in-memory revision-checked
        fake).
      - The rate-limit tiers.
    - **Plans:** `applyPlanEdit`, and the build orchestration (progress, failure paths, alternates).
    - **Security and grading:** `rejectCrossSite`, the `/api/revalidate` signature check, and
      `gradeQuiz`.
18. **End-to-end tests (Playwright) against a production build.** Content comes from a committed GROQ
    mock (`e2e/mock-sanity.mjs`, groq-js over the seed file). The clients only use it when
    `E2E_SANITY_API_HOST` is set and points at localhost; otherwise it's ignored. Flows:
    - Home: ⌘K focuses the composer, and Enter heads to `/plans/new?goal=…` (through sign-in).
    - Catalog → course → lesson.
    - A lesson at `?t=90`: play mounts the embed with `start=90`.
    - A blog post renders its diagrams.
    - Search returns keyword results with no model key.
    - The second tier of the search rate limit returns 429.
    - A shared plan page renders from a seeded shared plan.
19. **Accessibility.** `@axe-core/playwright` scans home, catalog, course, lesson, search, blog,
    sign-in and a shared plan. The suite fails on serious or critical violations, and I fix what it
    finds.

### H. CI

20. **The workflow.** `.github/workflows/ci.yml` runs on PRs and pushes to `main`:
    - **checks:** `npm ci`, typecheck, lint, unit tests.
    - **e2e:** Playwright Chromium, the mock Sanity server, `next build`, `next start`, then the
      Playwright suite. It uploads the report on failure.

    No secrets are needed: every service is either mocked or absent.
21. **Branch protection.** Require both CI jobs on `main` via `gh api`. If this token lacks admin
    rights, I'll give you the two clicks instead.

### Not in this change (needs your decision or account)

- **Postgres for per-user state:** needs a database you create (for example Neon via Vercel), and
  it's a system-of-record migration with a data move. It should be its own project.
- **Semantic search:** needs Sanity embeddings (a plan and billing decision, AGENTS.md §12) or a paid
  embedding API plus an index.
- **YouTube quota increase:** a Google Cloud form only you can submit. The README will link the
  steps. Caching (item 4) reduces the need for it.
- **Official captions API:** this was a mistake in my earlier review. YouTube's `captions.download`
  only works for videos you own, so it can't serve quizzes for other creators' videos. The current
  best-effort fetch stays, now with its failure rate measured (item 16).
- **Lighthouse scores in the README:** I'll run Lighthouse against the local production build if the
  sandbox allows it, and report the numbers rather than commit possibly unrepresentative ones.

## Files expected to change

- **New:**
  - `lib/security/request.ts`, `lib/rate-limit.ts`
  - `lib/plans/build.ts`, `lib/plans/edit.ts`, `lib/plans/share.ts`
  - `lib/analytics/llm.ts`, `instrumentation.ts`
  - `app/api/plans/[key]/share/route.ts`, `app/api/plans/copy/route.ts`
  - `app/shared/[shareId]/page.tsx`, `app/shared/[shareId]/[lesson]/page.tsx`
  - `components/plans/{plan-build-progress,plan-lesson-actions,share-plan-button,copy-plan-button}.tsx`
  - `vitest.config.ts`, `test/**` (unit), `e2e/**` (Playwright + mock), `playwright.config.ts`
  - `.github/workflows/ci.yml`
  - `studio/schemaTypes/documents/rateLimit.ts`
- **Changed:**
  - `app/api/plans/**`, `app/api/search/route.ts`, `app/api/progress`, `app/api/enroll`,
    `app/api/ideas/**`
  - `lib/plans/{store,youtube,pick,design,quiz}.ts`, `lib/search/*`
  - `app/plans/**`, `app/my-learning/page.tsx`, `components/plans/plan-builder-form.tsx`,
    `components/search/search-results.tsx`
  - `sanity/lib/client.ts`, `sanity/lib/write-client.ts` (E2E host switch)
  - `studio/schemaTypes/documents/plan.ts` (status, build fields, alternates, share fields),
    `studio/schemaTypes/index.ts`
  - `package.json` (scripts, dev dependencies: vitest, @playwright/test, @axe-core/playwright,
    groq-js)
  - `.env.example`, `README.md`

## Security considerations

- **Origin check:** every state-changing route gets one, before any work is done.
- **Rate-limit keys** are HMAC-hashed identifiers. No raw IP is stored or logged.
- **Shared pages** select explicit display fields only. A share id is 64 bits of randomness, revoking
  takes effect immediately, and the pages are `noindex`.
- **Copying** clones only display fields and resets all progress. The new plan's id is built from the
  copier's own Clerk id.
- **Editing and sharing** are owner-only by construction: the plan id contains the user id, as today.
- **Background builds** never take input beyond the validated request. Error messages stored on a plan
  are fixed, learner-safe strings, never provider payloads.
- **E2E Sanity override:** only honoured for `localhost` or `127.0.0.1` hosts, so it can't redirect
  production reads.
- **Telemetry:** exceptions and LLM events carry no prompt text, request bodies, headers or tokens.
- **CI:** no secrets required. The workflow uses read-only `contents` permissions.

## Acceptance criteria

- The 21st signed-out search in an hour returns keyword results, the 121st returns 429, and signed-in
  learners get the higher limits.
- A cross-site POST to any write route gets 403.
- **Building a plan:**
  - Returns in the design time.
  - Then shows a live "Matched X of Y" line on the plan page.
  - Survives leaving the page.
  - Ends `ready` or `failed` with a reason.
- On a plan: swap, remove and move work, and swapping costs no YouTube quota. Turning sharing on gives
  a working public link, turning it off breaks it, and "Save a copy" creates the learner's own plan.
- **YouTube caching:** a repeated lesson query is served from the Data Cache, so it costs no quota.
- **Telemetry:** server errors appear in PostHog as exceptions. Each LLM call appears as
  `$ai_generation`, and `search_performed` carries `model_outcome`.
- **Tests and CI:** `npm test` and `npm run test:e2e` pass locally, and CI runs both on the PR.
- **Accessibility:** axe finds no serious or critical violations on the scanned pages.
- PR #8 is merged, and its route is covered by tests.

## Checks

- **Web:** `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` (with the mock), and
  `npm run test:e2e`.
- **Studio:** `npx tsc --noEmit` for the schema changes.
- **GitHub:** CI passes on the PR.

## Manual test (after deploy)

1. **Search rate limit:** run 25 searches quickly while signed out. The later ones are keyword-only;
   no errors.
2. **Background build:** build a plan, then close the tab while "Matched 3 of 12" is showing. Reopen
   it from My Learning and watch it finish.
3. **Editing:** on the plan, swap a video, move a lesson down, and remove a lesson. Refresh, and the
   changes stay.
4. **Sharing:** click Share and open the link in a private window. The syllabus plays. Sign in as
   someone else, click "Save a copy", and the copy appears in their My Learning. Turn sharing off, and
   the link shows not found.
5. **Telemetry:** in PostHog, filter `$ai_generation` by `feature`. You see latency and tokens per
   call, and in Error tracking, server exceptions with route paths.
6. **CI:** on GitHub, the PR shows both CI jobs green.

## After merging (your steps)

1. **Studio:** `cd studio && npm run deploy`, so the new schema fields show in Studio.
2. **Sanity webhook:** set it up as the README describes (from PR #8), with `SANITY_REVALIDATE_SECRET`
   in Vercel.
3. **YouTube quota increase:** optional. Submit Google's form; the README links the steps.

## Implementation notes (what changed against the plan)

- **Postgres:** deferred, as decided at approval.
- **Cache-hit telemetry:** dropped from `plan_build_finished`. `fetch` doesn't expose whether the Data
  Cache answered, so the count would be guesswork. The cache itself is covered by unit tests.
- **E2E Clerk key:** end-to-end tests use a production-format placeholder key (`pk_live_…` for a
  host that doesn't exist). A test-mode key makes Clerk's middleware redirect every browser page
  load to its "dev browser" handshake on the Clerk host, which a test can't reach. Production keys
  skip it when there is no session cookie.
- **Not-found pages:** they return HTTP 200, because the root `app/loading.tsx` streams. This was
  already true site-wide (for example `/lessons/<unknown>`). The tests assert the not-found content
  instead of the status. Shared pages also set `noindex`.
- **Accessibility fixes from the axe scan** (WCAG AA, 4.5:1 for small text):
  - The course-card label opacity in `lib/palette.ts`.
  - The home tile labels in `components/home/beyond-tiles.tsx`. The blue tile darkens from
    `#3079f2` to `#2a69d3`; white text can't reach 4.5:1 on the old blue.
  - The blog and Ideas filter counts.
  - The search empty-state caption.
- **Lighthouse:** run locally against the production build (mobile simulation, mock content):

  | Page | Performance | Accessibility | Best practices | SEO |
  | --- | --- | --- | --- | --- |
  | Home | 80 | 100 | 96 | 100 |
  | Course | 88 | 100 | 96 | 100 |
  | Lesson | 89 | 100 | 96 | 100 |

  Not committed to the README, since mock content and sandbox throttling aren't representative.
