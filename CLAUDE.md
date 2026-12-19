# FLOWSTATE: start here

First-person momentum parkour in the browser (desktop + Meta Quest 3S via WebXR).
TypeScript · Three.js 0.180 · Vite 7 · Rapier compat 0.19 · LocalStorage saves.

## Master plan

**`docs/FLOWSTATE_VIRAL_PLAN.md` is the source of truth.** Read it fully before starting any phase.
It overrides `docs/FLOWSTATE_REDESIGN_ROADMAP.md` and `docs/COMPETITIVE_SHOWDOWN_DESIGN.md` where they conflict.

Product rules (plan §3, summarized):
1. The Daily Run is the front door: running within 5 s, no account, no menu wall, no tutorial screen.
2. Same course for everyone each day, reset at midnight America/New_York.
3. Nothing sells speed: cosmetic or convenience monetization only.
4. Runs on weak hardware: smooth on a school Chromebook; Quest Browser stays supported.
5. Desktop, phone and Quest supported; every share link opens a watchable ghost replay on a phone.
6. Frozen until Phase 5: Expedition, combat, research modules, Competitive Showdown, real-time
   multiplayer. Don't delete them, don't extend them; they live behind the hub's MORE MODES screen.

## Current phase

**Phase 0.5: Movement Identity. Built; waiting for the owner's playtest.**
(Phase 0 was not approved: orange was easier than blue and it felt like a normal parkour game.)
Gate to Phase 1: the owner says the movement feels special and the Gauntlet is fun.

Build strictly one phase at a time in plan §5 order. At the end of each phase: stop, report
(Code implemented / Build and CI verified / Browser tested / Quest tested / Known issues), wait for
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
- Never change save keys or wipe saves. Gauntlet layout changes bump `GAUNTLET_LAYOUT.id`
  (old records are ignored, never deleted).
- Performance: shared materials, InstancedMesh, no per-frame allocation, shadows off, pixel ratio
  ≤ 1.25, no post-processing, don't toggle light visibility.
- Files are UTF-8 without BOM. Don't rewrite files with Windows PowerShell 5.1 `Set-Content`.
- Colours: navy/graphite/metal; cyan = route; orange `#E17430` = hazard/high-risk; violet = PB ghost.
- Owner feedback still in force: plan §6.
