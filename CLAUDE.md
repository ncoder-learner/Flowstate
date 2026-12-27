# FLOWSTATE: start here

**Showdown:** race a rival through a mirrored momentum-parkour course, then stand on your star to win
a short knockback fight. Browser game, web first (Quest 3S work is paused by the owner).
TypeScript · Three.js 0.180 · Vite 7 · Rapier compat 0.19 · LocalStorage saves.

## Master plan

**`docs/FLOWSTATE_VIRAL_PLAN.md` is the source of truth** (rewritten 2026-12-19). Read it fully before
starting any phase, especially §1 (vision), §3 (product rules), §4 (Showdown v1 spec), §5 (phases).
It overrides every older roadmap and design doc, including `docs/COMPETITIVE_SHOWDOWN_DESIGN.md`.

Product rules (plan §3, summarized):
1. Simple first: a new player understands the round in 60 s (race, stand on your star, knock them off theirs).
2. Short and high energy: rounds about 2.5 min, no dead time.
3. Knockback only, no guns. Old weapons stay frozen.
4. Single player first: every mode playable against bots. Prove fun offline before netcode.
5. Runs on weak hardware: smooth on a school Chromebook.
6. Nothing sells advantage: cosmetic monetization only.
7. No accusation mechanic.
8. Frozen: Expedition, combat weapons, research modules, the old Showdown design.
   Keep them behind MORE MODES; don't delete or extend them. Chained (tether) is a Phase 8 side mode.

## Current phase

**Phase 6: Online 1v1** (Phase 5 approved 2026-12-27; built, waiting for the owner's playtest with a real second person). PLAY A FRIEND:
a five-letter code or an invite link (`?join=CODE`), a bot game while you wait, both press PLAY, rematch, and a bot takes over if they leave.
`src/game/net/NetMatch.ts` is the match link (its header says who decides what), `Online.ts` the rooms and WebRTC, `server/rooms.mjs` the
relay for invite codes (built into `npm run dev` and `preview`; a static host needs it run elsewhere, `VITE_ROOMS_URL`; not deployed).
Each player runs on side A of their own world and sees the other mirrored across z = 0 (z, yaw, north/south): keep the course and the arena
symmetric. In the fight code `fight.net` is null against a bot. Rules: the attacker's screen decides whether a hit landed; each player's own
machine decides their falls, star and bar; the host decides the clock, zone moves and the winner. Never send which spot is real before the
fight is over, and check every incoming field in `readEvent`. No slow motion or hit-stop in a live online fight. Bump `NET_VERSION` when
messages or rules change. `--only net` plays 72 fights over simulated bad connections: same winner, falls and bars on both sides, no host edge, no leak.
Gate to Phase 7: online feels as good as offline.

**Phase 5, reveal and match flow.** When a fight ends, up to
three moments replay from outside (about 15 s, any key skips; the owner asked for longer clips): the best steal, bluff or knock-off, and always the winning one last.
Every spot is labelled REAL or FAKE, with one caption. `Reveal.ts` records the fight (`fight.record`, 30 samples a second), picks the
clips (`pickMoments`) and plays them; nothing may read the record while the fight is on. `host.view` is its camera. No reveal for HOW TO
PLAY or the dummy. Then a short result card; REMATCH is the button, Enter or R, and goes straight to the countdown. The checker holds
the clips to the truth (a steal shows a real spot, a bluff a fake) and the length to about 15 s.

**Phase 4, setup and gear.** After the run its winner picks
one of four items and which zone breaks first (keys 1-4; their lead is their time, 4-10 s, untimed in a player's first
3 fights); the other fighter gets a random leftover. Gear is F and recharges: the winner's is ready at once and takes 9 s,
the loser's starts empty and takes 18 s. The winner also starts with 6-15% of their bar (by lead; not in ARENA PRACTICE).
Rules and meshes in `Gear.ts`, use in ArenaFight.ts. The rival only knows `fight.seen` (stale while the player is in a
glitch field, the echo while fooled): never hand it the player's true position. The checker holds winning the run to 8-35
points of win rate and no item far ahead. A glitch field jams the other fighter inside it (`fight.jammed`: no pulse, no dash) as well as hiding its
owner; an echo blows up on them when pulsed, touched, or on a second F. ARENA PRACTICE gives the player the pick; the dummy swaps items with 1-4.
Race falls (`hasFallen`, `gateCrossed` in RaceCourse.ts): never sent back while track is below you, and a gate counts anywhere
on its deck. Everything drawn as track is solid, the final beam too; the race check drops and slides a runner over all of it.

**Phase 3, how the fight works** (its first version was rejected: too much to read). One mission now: each fighter has three spots, one real. Only its owner sees
the star on it. Standing on it fills your bar (40 s in all, and it hops to another spot every 3 s); a full bar wins. Fakes fill nothing but look and sound the
same to the rival (`occupied` in ArenaFight.ts drives the flare and hum and must never depend on `real`; the
checker compares them). Every knock-off fills 30% of the attacker's bar; off a real spot it also
steals up to 20%. All six spots share one zone (core or a terrace) and move together every 12 s, so the fight is
always in one place: keep it that way (spread out, the two were apart two thirds of the time). Hits build heat. Attacking must always pay: the checker fails if standing on the star wins, or if guarding it beats attacking. The spots leave a zone before it breaks
and the bar is kept; at 90 s the sudden-death core decides. High Ground, Ring Out, Courier and Puppet are
switched off (`ACTIVE_KINDS` in Missions.ts), code kept: don't deal them. No overcharge.
The rival's bar is on the HUD but only catches up when it steps off a spot (live, it would expose fakes).
The fight HUD is deliberately tiny (goal line, your bar, the rival's bar, arrow, two cooldowns, short warnings): don't add text to it.
A player's first 3 fights wait for a key. HOW TO PLAY (src/game/arena/HowTo.ts) is offered before the first one.
The bot gets a `MissionView` (its own spots, and only the positions of the player's): never hand it the player's
`real`. `check:gauntlet` holds win rates, fight length (most in 40-70 s) and sudden death (under 10%)
(`node scripts/check-gauntlet.mjs` runs its parts side by side; `--only gauntlet|race|arena|arena-rules|...` runs less).
Arena basics (Phase 2): pulse is Q or left click (2.2 s cooldown, on the HUD; 0.7 s after one that lands; a pulse on someone charging or
dashing at you is a COUNTER, a third harder; the rival visibly charges its pulse); the arena dash (C) is
always available (0.35 s cooldown); a hit locks dash and double jump for 0.75 s; a knock-off is a 1.3 s
respawn, and counts at once 9 m past any surface; the rival's level steps up with each win and down with each loss
(`levelProfile` in ArenaBot.ts); five zones break over 90 s. A match is one round. ARENA PRACTICE skips the race; TRAINING DUMMY
has no spots.

Build strictly one phase at a time in plan §5 order. At the end of each phase: stop, report
(Code implemented / Build and CI verified / Browser tested / Quest: paused / Known issues), wait for
approval, then update this section.

## Git rules

- Work only on `vr/webxr-development`. Never push or merge to `main`. Never deploy unless the owner asks.
- Descriptive commits. After pushing, check that GitHub Actions passes.

## Testing rules

- A passing build is not a playtest. Never claim gameplay works unless it was played; say exactly
  what was and wasn't tested (headless scripts and screenshots are "browser tested (headless)").
- Before committing: `npm run check:encoding`, `npm run check:gauntlet`, `npm run build` (CI runs all three).
- Every course gap must pass `check:gauntlet` (reach + landing windows simulated from the real
  movement model: `src/game/Momentum.ts` → `src/game/duel/GauntletLimits.ts`). No guessed gaps.
  Change a movement number in Momentum.ts and the checker re-derives every limit.
- DEV-only test hook: `window.__flowstate` plus the `data-fs-cmd` DOM bridge (teleport, view,
  state). It is stripped from production builds.

## Must-knows

- `src/main.ts` is huge. Make targeted, unique-match edits only; no global find/replace.
- Never change save keys or wipe saves. Gauntlet and race layout changes bump their layout id
  (old records are ignored, never deleted).
- Performance: shared materials, InstancedMesh, no per-frame allocation, shadows off, pixel ratio
  ≤ 1.25, no post-processing, don't toggle light visibility.
- Files are UTF-8 without BOM. Don't rewrite files with Windows PowerShell 5.1 `Set-Content`.
- Colours: navy/graphite/metal; cyan = route; orange `#E17430` = hazard/high-risk; violet = PB ghost.
- Owner feedback still in force: plan §6.
