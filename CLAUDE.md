# FLOWSTATE

First-person momentum parkour game (desktop browser + Meta Quest 3S via WebXR).
Remote: github.com/ncoder-learner/Flowstate.

**Product direction source of truth: `docs/FLOWSTATE_VIRAL_PLAN.md`** (Daily Run: one date-seeded
45–90 s course per day for everyone, ghosts, tiers, share card). It overrides
`docs/FLOWSTATE_REDESIGN_ROADMAP.md` where they conflict. Do one phase at a time; stop at each gate
for the owner's playtest and approval.

## Stack and commands

TypeScript · Three.js 0.180 · Vite 7 · Rapier 3D compat 0.19 · WebXR · LocalStorage saves.
No backend, no paid services.

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server on 0.0.0.0 (Quest testing via LAN or `*.trycloudflare.com`) |
| `npm run build` | `tsc -b && vite build` |
| `npm run check:gauntlet` | Checks every Gauntlet gap against the simulated jump limits, simulates landing windows and every launch pad, checks respawns, prints safe/fast section times |
| `npm run check:encoding` | Fails on a UTF-8 BOM or double-encoded text (mojibake) |

CI (`.github/workflows/build.yml`) runs check:encoding, check:gauntlet and build on pushes.

## Hard rules

- Work only on branch `vr/webxr-development`. Never push to `main`, never merge into `main`, never deploy.
- Keep desktop and Quest WebXR both working.
- Never change save keys or wipe career data. Keys in use: `flowstate-career-v1/-v2`,
  `flowstate-settings-v1`, `flowstate-echo-v1`, `flowstate-trial-record-v1`, `flowstate-trial-splits-v1`,
  `flowstate-daily-records-v1`, `flowstate-expedition-record-v1`, `flowstate-gauntlet-best-v1`,
  `flowstate-gauntlet-splits-v1`, `flowstate-gauntlet-ghost-v1`, `flowstate-gauntlet-layout-v1`.
  A Gauntlet layout change bumps `GAUNTLET_LAYOUT.id`: stale records are ignored, never deleted.
- `src/main.ts` is huge and holds almost everything. No global find/replace in it; make targeted,
  unique-match edits and understand the update loop (`frame` → `movePlayer` → mode updates) first.
- Every Gauntlet gap is checked against the real limits in `src/game/duel/GauntletLimits.ts`
  (summary at the top of `GauntletCourse.ts`). No guessed gaps. Re-simulate the table if movement changes.
- Performance (Quest 3S and school Chromebooks): shared materials/geometry, InstancedMesh, no per-frame allocation,
  shadows off, pixel ratio cap 1.25, no post-processing, don't toggle light visibility (forces
  shader recompiles; fade intensity instead).
- Visual identity: dark navy / graphite / metal; cyan = route + checkpoints; orange `#E17430` =
  hazards + high-risk lines; violet = the player's PB ghost. No heavy bloom, no bright white.
- Encoding: files are UTF-8 without BOM. Do not rewrite files with Windows PowerShell 5.1
  `Get-Content`/`Set-Content` (that caused the mojibake fixed in Dec 2026).
- Build after each milestone, descriptive commits, check that GitHub Actions passes.
- A successful build is not a playtest. Never say gameplay works unless it was actually played;
  report Code / Build+CI / Browser tested / Quest tested separately.
- Don't add superficial features. Don't stop to ask about obvious next steps.

## Architecture (Gauntlet)

- `src/game/duel/GauntletCourse.ts`: data-only `GAUNTLET_LAYOUT` (decks, links, pads, signs,
  checkpoints with explicit respawn + facing) and `buildGauntletCourse()`.
- `src/game/duel/GauntletLimits.ts`: simulated jump reach table, `planGap`, pad simulator.
- `src/game/duel/GauntletRun.ts`: run state, timer, gates, void respawn, pads, PB ghost, records,
  `gauntletHud()` (the single source of Gauntlet HUD text). Talks to main.ts only via `GauntletHost`.
- `src/game/duel/GauntletVisuals.ts`: deck shaders, sky, abyss, environment map, skyline, signs,
  speed streaks / dash ring (all shared, created once).
- `scripts/check-gauntlet.mjs`: bundles the layout with esbuild and runs the checks.
- DEV-only hook: `window.__flowstate` + a DOM bridge (`data-fs-cmd`) for headless testing;
  stripped from production builds.

## Status (2026-12-19)

- Phase 7, the Gauntlet redesign, is active: five sections, safe and fast lines in each, no tethers, stronger air dash,
  next-gate compass, fork signs, graphics pass 2. Waiting for the owner's playtest.
- **The Competitive Showdown must NOT start until the owner says so.** The viral plan
  freezes it (with Expedition, combat, research modules and real-time multiplayer) until its Phase 5/6:
  don't delete those modes and don't extend them.
- Viral plan Phase 0 = finish the Gauntlet, hide frozen modes behind a secondary menu, and CLAUDE.md.
  The secondary menu is not built yet.
- Never verified on Quest by Claude.

## Owner feedback log

1. After V3: "much more fun now". The goal wasn't clear, the orbs were confusing, the paths weren't distinct, and
   "I don't like the tethers". The mid-air dash was very mild and the graphics needed big improvement. → Tethers removed,
   compass/signs/beacons, deck patterns, dash buffed.
2. After the tether removal: the orange line was impossible to complete and the dash was still too mild. The orbs (PB ghost) were still
   unexplained, archive/trial screens showed mojibake, and the graphics needed a much bigger upgrade. → Root cause: landings
   too short for a forward-holding runner (a rising hop lands 8–12 m out) and gaps too small to clear
   the face. The checker now simulates landing windows; section 3 fast line is three rising girders
   (course +18 m); all orange links land in headless in-game tests (24/24). Also fixed a grounded
   flicker bug (float rounding in the support check); dash redirects momentum at 23–25 m/s with
   a hold + glide; ghost is now a labelled violet runner with a live gap readout; encoding fixed
   at its source + CI check; graphics pass 2.

## Next steps

1. Owner playtests the Gauntlet (desktop, then Quest). Tune from that feedback.
2. Finish viral-plan Phase 0 when the owner asks: frozen modes behind a secondary menu.
3. Gate: the owner says the Gauntlet is fun → viral-plan Phase 1 (Daily Run MVP: segment library from the
   Gauntlet sections, date-seeded generator validated by check:gauntlet incl. segment joins,
   auto-sprint, instant restart, perfect landing, tiers, share card, Daily Run as landing screen).
