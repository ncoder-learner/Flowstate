# FLOWSTATE: start here

**Showdown:** race a rival through a mirrored momentum-parkour course, get a secret mission, outplay
them in a short knockback arena. Browser game, web first (Quest 3S work is paused by the owner).
TypeScript · Three.js 0.180 · Vite 7 · Rapier compat 0.19 · LocalStorage saves.

## Master plan

**`docs/FLOWSTATE_VIRAL_PLAN.md` is the source of truth** (rewritten 2026-12-19). Read it fully before
starting any phase, especially §1 (vision), §3 (product rules), §4 (Showdown v1 spec), §5 (phases).
It overrides every older roadmap and design doc, including `docs/COMPETITIVE_SHOWDOWN_DESIGN.md`.

Product rules (plan §3, summarized):
1. Simple first: a new player understands the round in 60 s (race, secret mission, knock them off, complete it).
2. Short and high energy: rounds about 2.5 min, no dead time.
3. Knockback only, no guns. Old weapons stay frozen.
4. Single player first: every mode playable against bots. Prove fun offline before netcode.
5. Runs on weak hardware: smooth on a school Chromebook.
6. Nothing sells advantage: cosmetic monetization only.
7. No accusation mechanic.
8. Frozen: Expedition, combat weapons, research modules, the old Showdown design.
   Keep them behind MORE MODES; don't delete or extend them. Chained (tether) is a Phase 8 side mode.

## Current phase

**Phase 2: The Arena.** The race ends in a five-zone arena on four levels (src/game/arena): a
kinetic pulse, dash hits and slide-tackles (knockback only), a 2 s respawn after a knock-off, zones
breaking over 90 s with clear warnings, a sudden-death core, and a bot fighter (Easy/Normal/Hard).
Most knock-offs wins for now. A match is one round (race, fight, result, REMATCH); no best of 3.
ARENA PRACTICE in the menu skips the race; TRAINING DUMMY teaches the moves (pulse is Q or left click). The arena dash (C) is always
available (no energy, ground or air, 0.35 s cooldown); a hit locks dash and double jump for 0.75 s,
shown on the HUD. Gate to Phase 2.5: the
owner says knocking each other off feels great.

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
