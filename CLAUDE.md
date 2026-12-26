# CLAUDE.md

Guidance for Claude Code when working in this repository.

## What this is

Kvizo is a small realtime quiz app for a group of friends, used alongside a presentation shown on a TV. A host runs a session from a laptop, players answer on their phones, and a public leaderboard page can go on the big screen. Keep it simple; this is a hobby project.

React 19 + TypeScript SPA (Vite, Tailwind v4, TanStack Query, React Router 7) talking directly to Supabase (Postgres, Auth, Realtime, Storage). There is no custom backend: trusted logic lives in Postgres functions. `vercel.json` has the SPA rewrite for Vercel.

`README.md` is the untouched Vite template. `quiz-app-implementation-brief.md` is the original spec: good for intent, but the code has moved on (more question types, negative points, Hall of Fame, admin-managed players). Where they disagree, trust the code.

## Commands

```
npm install
npm run dev      # Vite dev server
npm run build    # tsc -b && vite build; this is also the typecheck
npm run lint     # ESLint
npm run preview  # serve the production build
```

- There are no tests and no test runner. Verify with `npm run build` and by trying the flow in a browser.
- Lint already fails on existing code (12 errors, 3 warnings as of December 2026, largely React hooks rules). Don't add new ones; don't mass-fix them as part of unrelated work.
- Copy `.env.example` to `.env.local` and fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`; the app throws on startup without them. Use `.env.local`, not `.env`: only `*.local` is gitignored.

## Layout

- `src/app/router/index.tsx`: all routes, plus the QueryClient and AuthProvider setup
- `src/features/<feature>/`: `components/`, `hooks/`, `api/` per feature
- `src/features/quizzes/api/quizApi.ts`: most Supabase calls, including sessions, players and answers, not just quizzes
- `src/features/sessions/api/realtimeApi.ts`: broadcast subscribe/send
- `src/shared/types/index.ts`: hand-written types mirroring the DB schema, and localStorage keys
- `src/shared/components/`: Button, Card, Input, ConfirmDialog, LoadingSpinner
- `supabase/migrations/`: numbered SQL files; the only record of the schema

## How a live session works

Status goes `LOBBY` → `RUNNING` → `FINISHED`. The `quiz_sessions` row is the source of truth: `current_question_id`, `current_hint_index`, `accepting_answers`, `current_question_started_at`.

- **Persist, then broadcast.** Host actions in `useHostSession` update the row, broadcast on `quiz-session:{id}`, then reload. Clients treat any event only as a signal to refetch and never read state from the payload.
- Clients also listen to `postgres_changes` on `session_players` and poll every 3s, so the UI must tolerate frequent refetches without losing in-progress input.
- `HostLeaderboardPage` is public but reuses `useHostSession`, so that hook's reads must work for anonymous users.

**Players have no accounts.** They pick an admin-created `player_profiles` entry; `join_session` returns a token kept in localStorage, and only its SHA-256 hash is stored. Player RPCs (`submit_answer`, `get_my_answer`) authenticate with that token, not `auth.uid()`.

**Access levels:** quiz members (`is_quiz_member()`: rows in `quiz_members`) can edit, host and delete sessions. Only the creator (`quizzes.owner_user_id`) can delete the quiz or manage owners. Admins (`user_profiles.is_admin`) manage player profiles and avatars.

## Scoring

Scoring happens only in Postgres; never compute or write scores from the client.

- `submit_answer` and `override_answer` keep `answers.points_awarded` and `session_players.score` in step, undoing the previous points on a change.
- `adjust_session_player_score` handles manual points and also adds to `bonus_points`.

| Type | Player answers | Points |
| --- | --- | --- |
| `MULTIPLE_CHOICE`, `OPEN` | yes | `default_points`, or minus `negative_points` when wrong |
| `PROGRESSIVE_HINTS` | yes, once | points of the hint showing at submission |
| `FOLLOW_UP`, `SPECIAL` | no | host awards manually |
| `DUEL` | only the two duelists | stake of 1-3, awarded by `close_duel` from both answers together |
| `PAUSE` | no | none (break screen) |

`current_hint_index` 0 means no hint shown yet; hint positions start at 1.

**Duel rules:** the first duelist is the attacker, the second the defender. The attacker stakes 1-3 points, which also draws the question at random, and the host opens answers. Only then does `start_duel` copy the question's text and set name to `duel_state` (`question_text`, `set_name`) for all players: earlier, the attacker could read it before deciding on High-stakes. The attacker gets +stake when correct, −stake when wrong. The defender gets −stake when both are correct, −(1 + stake) when only the attacker is, +1 when only the defender is, and −1 when both are wrong. A missing answer counts as wrong. Points are settled only when the host closes the duel, and re-settled for both players on an override.

**Duel question sets** (`duel_sets` with `duel_questions` A-C, members only) belong to the quiz; a `DUEL` question is just a placeholder. Choosing the stake (`choose_in_duel` for the attacker, `stake_duel` for the host) draws the question in `set_duel_stake`: a random one of the defender's sets (`session_players.duel_set_ids`, chosen in the lobby or the settings panel; empty means any set), then a random question of it that is not in `quiz_sessions.duel_used`. When all of the defender's questions were played it takes an unplayed one from another set, and repeats only as a last resort. A quiz without sets still works: the host reads out questions of their own (`set_id` null). Never set `points` from the client, or nothing is drawn.

**High-stakes:** after choosing the stake and until answers open, the attacker (only them) may call `use_high_stakes` to face the quiz master instead of the defender. `use_high_stakes` then replaces the drawn question with a random unplayed one from the sets the host picked for High-stakes (`quiz_sessions.high_stakes_set_ids`, chosen next to the players' sets) and marks it as used right away. With no such sets, or none of their questions left, `set_id` and `variant` are null and the host asks a question of their own. Normal duels avoid the High-stakes sets unless the defender was given one or nothing else is unplayed. The host reads the question out loud (phones never show it) and marks the answer right or wrong (`close_high_stakes`); nobody types an answer. The attacker gets ±3× the stake and the defender 0, with no answer row. There is no limit on how often a player can do this.

**Duels** keep their live state in `quiz_sessions.duel_state` (duelists, stake, set, question, current wheel spin). It is only valid when its `question_id` is the current question, so read it through `getDuel()`. The host's client decides the spin result up front and saves it; every client then animates its own wheel to that result, and `useDuelSpin` keeps the winner hidden until the wheel stops.

**Adding a question type** touches the `questions_type_check` constraint (new migration), `QuestionType`, the quiz editor and `BulkAddPanel`, import validation in `QuizEditorPage`, `PlayerQuestionView`, and `HostSessionPage`. The "does this type accept answers" check lives in `opensOnStart()` (`src/shared/lib/questions.ts`) for the host, but is still repeated inline as `!== 'FOLLOW_UP' && ...` in the editor, `quizApi.ts` and `PlayerQuestionView`; search for it.

**The question editor autosaves** (`useAutosave`): route every edit in `QuestionEditor` and `DuelSetsEditor` through `change()`, and call `flushQuestions()` in `QuizEditorPage` before anything that reads questions back from the database or leaves the page.

**Adding a question field** also means updating `exportQuiz`, the `QuizExport` types and the `replace_quiz_from_export` function, or it is lost on JSON import/export.

## Database changes

- Add a new numbered file (`028_...sql`); don't edit old migrations. There is no Supabase CLI config here, so migrations are not applied automatically: tell the user when one needs to be run.
- To change a function, start from its **latest** definition. `submit_answer` is redefined in 001, 013, 014, 017, 018 and 023, `override_answer` in 001, 013, 017 and 018, `replace_quiz_from_export` in 010, 013, 018 and 023, `settle_duel` in 018, 019 and 020, `choose_in_duel` in 018, 020, 023 and 024, `start_duel` in 018, 020, 023, 025 and 026, `set_duel_stake` in 024 and 027, `use_high_stakes` in 020, 021 and 027, `close_high_stakes` in 020 and 021; copying an older one silently drops features.
- New tables need both RLS policies and explicit grants. RPCs used by players or public pages need `grant execute ... to anon`.
- `SECURITY DEFINER` functions bypass RLS, so each must do its own check (`is_quiz_member`, `is_admin` or the player token).
- Never expose correct answers to players: they read options from the `question_options_safe` view, not `question_options`.
- Update `src/shared/types/index.ts` to match.

## Code conventions

- Import shared code through the `@/` alias (`@/shared/...`, `@/supabase/client`); features import each other with relative paths.
- Use `import type` for types (`verbatimModuleSyntax`). Unused locals and parameters fail the build, and enums are not allowed (`erasableSyntaxOnly`).
- Named exports for components; no semicolons, single quotes. There is no formatter config.
- API functions throw on a Supabase `error`; mutations invalidate the related query keys (`['quizzes']`, `['quiz', id]`, `['questions', quizId]`).
- Use `ConfirmDialog`, not `window.confirm`.
- The look is a dark fantasy/gold theme. Existing code mostly uses literal hex classes (`text-[#c8a84b]`) and inline `fontFamily: 'Cinzel, serif'` for headings; matching `wow-*` tokens exist in `src/index.css`. Prefer lucide icons over text labels on compact buttons.
- Player screens are mobile-first; host screens must work on mobile too.

## Known gaps

Found by reading the code, not yet fixed. Check before relying on these areas, and remove entries once fixed.

- `PlayerSessionView` calls a `leave_session` RPC that no migration defines. The Supabase error is ignored, so "Change player" clears localStorage but may leave the old player in the session.
- Accepted answers are stored with punctuation stripped (`normalizeAnswer`), but `submit_answer` does not strip it from the player's text, so "St. Louis" won't match. Duels are not affected: they use `normalize_answer()` on both sides.
- Answering a progressive question before any hint scores 0, although the UI promises maximum points: no hint row has position 0.
- The UI says a progressive answer can be updated after the next hint, but `submit_answer` rejects a second submission.
- `001_initial_schema.sql` grants on `question_options_safe` before creating the view, so it fails on an empty database as written.
