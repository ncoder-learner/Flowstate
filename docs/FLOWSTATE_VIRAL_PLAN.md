# FLOWSTATE — Master Plan

Owner: Neal. Last rewritten 2026-12-19. This file is the source of truth for product direction.
It overrides every older roadmap and design doc, including the old COMPETITIVE_SHOWDOWN_DESIGN.md,
where they conflict. Read it fully before starting any phase.

---

## 1. The vision in one line

**Race to the arena, get a secret mission, outplay your rival.**
Two runners race through a mirrored momentum-parkour course. Whoever finishes first gets to set up the
arena. Then each gets a secret mission, and a short knockback fight decides who completes theirs first.
Movement skill wins the race, the fight and the mind game. Rounds are about 2.5 minutes.

### How we got here (Neal's playtests, 2026-12-19)
- Phase 0 and 0.5 built a strong movement engine: sprint toggle, slide, uncapped momentum, perfect
  landings, a speed meter with a FLOWSTATE stage.
- Verdict: the movement is good, but plain parkour feels like any other parkour game. Harder jumps do
  not fix that. Parkour must lead into something with strategy and spice.
- A chained-runners tether idea was considered and kept as a later side mode only.

## 2. What we learned from breakout games

- **Krillion** (browser daily trivia, ~6M daily players in ~5 months): a twist on a known format,
  same puzzle for everyone daily, tiny time cost, share card, zero signup, streamers drove it.
- **Among Us**: secret roles, bluffing, and a reveal that makes people react.
- **Only Up / Trackmania Deep Dip**: streamers suffering on camera; public races to finish first.
- **Fall Guys / Smash**: knocking people off ledges is instantly readable and clippable.
- **Gorilla Tag**: easy to learn, hard to master movement; free with cosmetics only.

## 3. Product rules that override everything else

1. **Simple first.** A new player must understand the round in 60 seconds:
   race, get a secret mission, knock them off, complete your mission.
2. **Short and high energy.** Target round length about 2.5 minutes. No phase may be dead time.
3. **Knockback only, no guns.** Fights use pulses, dashes, slide-tackles and the arena itself.
   Old weapons stay frozen.
4. **Single player first.** Every mode is playable against bots. Never block play waiting for a human.
5. **Prove fun before netcode.** Build and validate everything against bots offline first.
6. **Runs on weak hardware.** A school Chromebook must hold a smooth frame rate. Quest Browser stays supported.
7. **Nothing sells advantage.** Monetization is cosmetic only.
8. **No accusation mechanic.** Neal rejected it. Deduction pays off by stopping the opponent, not guessing.
9. **Freeze:** Expedition, combat weapons, research modules, the old Showdown design. Keep them behind
   More Modes. Do not extend them.
10. Existing rules: work on `vr/webxr-development`, never push or merge to `main`, never deploy unless
    Neal asks, a passing build is not a playtest, report honestly what was and wasn't tested.

## 4. Showdown v1 spec

### Round timeline
| Phase | Target time |
|---|---|
| Run | about 45 s |
| Mission reveal | 3 s |
| Setup, first finisher only | up to 10 s, and the second finisher watches it happen live |
| Arena | about 90 s, hard cap, arena shrinks |
| Reveal | about 10 s |

Match = one round (race, arena, result), about 2.5 minutes, then REMATCH. No best of 3 (owner decision, 2026-12-21: one round per match is enough).

### 1. The Run
- Mirrored course: both runners start at opposite ends and race to the arena.
- Paths cross at least once in the middle so runners see and can bump each other.
- Each side has a blue safe line and an orange fast line, using the Phase 0.5 movement and course checker.
- Mirrored halves must be provably equal: run the course checker on both sides.

### 2. Mission reveal
- On finishing, a card flips: your secret mission.
- Three objectives in the arena light up in your color. Only one is real. The opponent sees your three
  lit objectives too, and you see theirs. You must fake interest in the decoys.

### 3. Setup, first finisher only
- Setup time = lead time, capped at 10 s.
- The first finisher picks:
  - one gear item, and
  - which arena zone collapses first.
- The second finisher spawns with whatever gear is left and watches the setup happen.

### 4. The Arena
- Knockback only: kinetic pulse, dash hits, slide-tackle. Getting knocked off the arena means a short
  respawn delay, not a loss.
- **You win only by completing your real mission.**
- **Interrupting steals progress**: knock an opponent off while they work an objective and you take
  part of their progress toward yours.
- **The arena shrinks**: zones break apart over 90 s, forcing action and ending stalemates.
- **Sudden death**: if time runs out, a core drops in the center; first to touch it wins.

### 5. The Reveal
- Shows both real missions, with a replay of each player's key moments labeled FAKE and REAL.
- Shows who stole progress, knock-offs, and the winning moment. Then the next round or a rematch.

### v1 missions
Missions should look alike on purpose, so any action could be real or a bluff:
- **Beacon**: activate your real objective node for a total of 14 s.
- **High Ground**: stand on your real elevated objective (core or spire) for 24 s total, in a wider circle.
- **Ring Out**: knock the opponent off the arena 3 times while standing in your real zone (owner decision,
  2026-12-21, since Phase 2 fights averaged about 5 knock-offs).
- **Courier**: carry a core from your real objective to the center, twice. Falling off drops it.
- **Puppet**: make the opponent touch your real objective node, 3 times.

Shared rules (Phase 3): knocking someone off at one of their objectives steals up to 34% of a mission. When a
zone breaks, its objectives move to a surviving zone and keep their progress. **Overcharge** from 40 s:
objectives charge three times as fast and steals double, so stalemates break before the 90 s core.

### v1 gear (pick one)
- **Bounce pad**: place it once, launches anyone who steps on it.
- **Wall**: raise one temporary barrier.
- **Glitch field**: a zone that hides whoever stands in it from the opponent's view.
- **Echo decoy**: spawns a ghost of you replaying your last few seconds of movement to fake an objective.

### Clips and streamers
- Slow motion and a sound sting on every knock-off.
- Reveal replay with FAKE and REAL overlays.
- **Streamer mode**: a viewer-facing overlay that shows the opponent's real objective, so chat knows what the
  streamer doesn't. Streamer's own HUD never shows it.
- **Invite code**: a streamer can pull a viewer into a private 1v1 before matchmaking exists.

### Bots
- Bots run the Run on both lines at chosen difficulty.
- In the arena, bots pursue their real mission, sometimes visit decoys to bluff, and interrupt the player
  when they see them working an objective.
- Same physics as the player. No cheating.
- Difficulty: Easy, Normal, Hard.

## 5. Build phases and gates

Do one phase at a time. At the end of each phase, stop, report, and wait for Neal's playtest and approval.

| Phase | Build | Gate to move on |
|---|---|---|
| 0. Finish and freeze | DONE | Done |
| 0.5 Movement identity | DONE. Sprint toggle, slide on E or right click, uncapped momentum, perfect landing, speed meter | Done |
| 1. The Run | Mirrored race course with crossing paths, one bot opponent racing on the other side, finish order and lead time | Racing the bot is tense and close |
| 2. The Arena | Arena with zones, knockback pulse, dash hits, slide-tackle, respawn delay, shrinking zones, sudden-death core. Test with the bot as a simple fighter | Knocking each other off feels great |
| 2.5 Segment library | Not built yet. A library of course segments, each with its own combo (slide into a slot then jump, launch pad into a mid-air dash, chute into a jump at the bottom, a late dash onto a beam, and more). Every round stitches a new random mirrored course from them, and the checker (`check:gauntlet`) validates each stitched course before it is used | Fresh courses every round still feel fair and readable |
| 3. Missions and bluffing | Mission reveal card, three lit objectives with one real, the five v1 missions, progress stealing, bot that bluffs a little | Neal enjoys reading and fooling the bot |
| 4. Setup and gear | Setup phase from lead time, four gear items, zone collapse choice | Winning the race clearly matters |
| 5. Reveal and match flow | FAKE and REAL replay, single-round matches with an instant rematch, results, slow-mo knock-offs | A full match is fun start to finish |
| 6. Online 1v1 | WebRTC peer-to-peer, invite codes, bot fill-in, lag handling for knockback | Online feels as good as offline |
| 7. Launch features | Streamer mode overlay, clip export, link previews, Daily Run of the race course with share card, tutorial match | Neal approves launch |
| 8. Later modes | 2v2 with a shared mission and one traitor, Chained mode with tether, traps, intel shards on risky lines, comeback boost, cosmetics | Player count justifies it |

## 6. Feedback from Neal so far, still in force

- Tethers removed from the old Gauntlet. A tether only returns in the later Chained mode.
- Air dash must feel strong.
- The goal and the path must always be obvious at speed.
- Graphics need a big upgrade, but never at the cost of Chromebook or Quest performance.
- Controls: Shift toggles sprint. Slide is E or right mouse button. Never Ctrl, because Ctrl+W closes the tab.
- Plain parkour is not enough. Every phase must add strategy or spice, not just harder jumps.
- Must be fun as single player. Bots fill every empty slot.
- No accusation mechanic.
- Knockback fights only, no guns.
