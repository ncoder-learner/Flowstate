# FLOWSTATE — Master Plan

Owner: Neal. Last rewritten 2026-12-19. This file is the source of truth for product direction.
It overrides every older roadmap and design doc, including the old COMPETITIVE_SHOWDOWN_DESIGN.md,
where they conflict. Read it fully before starting any phase.

---

## 1. The vision in one line

**Race to the arena, stand on your star, outplay your rival.**
Two runners race through a mirrored momentum-parkour course. Whoever finishes first gets to set up the
arena. Then each has three spots, one of them real, and a short knockback fight decides who fills theirs first.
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
   race, stand on your star, knock them off theirs.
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
| Goal line | 3 s (waits for a key in a player's first 3 fights) |
| Setup, first finisher only | up to 10 s, and the second finisher watches it happen live |
| Arena | about 90 s, hard cap, arena shrinks |
| Reveal | about 10 s |

Match = one round (race, arena, result), about 2.5 minutes, then REMATCH. No best of 3 (owner decision, 2026-12-21: one round per match is enough).

### 1. The Run
- Mirrored course: both runners start at opposite ends and race to the arena.
- Paths cross at least once in the middle so runners see and can bump each other.
- Each side has a blue safe line and an orange fast line, using the Phase 0.5 movement and course checker.
- Mirrored halves must be provably equal: run the course checker on both sides.

### 2. The star (owner decision, 2026-12-26: one mission, simplified hard)
- One line, no card: **STAND ON YOUR STAR TO WIN**. A player's first 3 fights wait for a key; after that it shows for 3 s.
- Each player has three spots in their color. One is real, marked with a big star only its owner sees.
  Standing on it fills your bar; a full bar wins. The other two are fakes: they fill nothing, but look and
  sound the same to the rival. The opponent sees your three spots and you see theirs.
- Your star is the brightest thing in the arena. Rival spots are smaller and crimson.
- In the fight the screen shows only: the goal in one line, your bar, an arrow with the distance to your star,
  and the pulse and dash cooldowns. Short warnings appear when needed (a zone breaking under you, and
  RIVAL ALMOST DONE: KNOCK THEM OFF once the rival's bar passes 75%).
- **HOW TO PLAY**: a practice under 60 s, one step at a time (fill your star, bluff on another spot, knock the
  rival off theirs), offered before the first fight.

### 3. Setup, first finisher only
- Setup time = lead time, capped at 10 s.
- The first finisher picks:
  - one gear item, and
  - which arena zone collapses first.
- The second finisher spawns with whatever gear is left (one of the three, at random) and watches the setup happen.
- As built (2026-12-26): at least 4 s to pick, and no timer in a player's first 3 fights. The winner's gear is ready at
  once and recharges in 9 s; the loser's starts empty and takes 18 s. The winner also starts with 6 to 15% of their bar,
  more for a bigger lead. Without these, winning the run was worth almost nothing in simulated fights.

### 4. The Arena
- Knockback only: kinetic pulse, dash hits, slide-tackle. Getting knocked off the arena means a short
  respawn delay, not a loss.
- **You win by filling your bar on your star** (or, if time runs out, by touching the core first).
- **Interrupting steals progress**: knock an opponent off while they stand on their real spot and you take
  part of their bar.
- **The arena shrinks**: zones break apart over 90 s, forcing action and ending stalemates.
- **Sudden death**: if time runs out, a core drops in the center; first to touch it wins.

### 5. The Reveal
- Shows where both real stars were, with a replay of each player's key moments labeled FAKE and REAL.
- Shows who stole progress, knock-offs, and the winning moment. Then the next round or a rematch.
- As built (Phase 5): up to three clips, the winning moment last, about 10 s in all, any key skips; then the result and REMATCH (Enter).

### Mission numbers
- Attacking must always pay (Neal, 2026-12-26: "you kinda just stand there, almost no reason to attack"):
  - The star fills in 40 s in total, but **hops** to another of your spots after every 3 s on it.
  - **Every knock-off by a hit fills 30% of your bar**; off their real spot it also steals up to 20% of theirs.
  - Hits build heat that barely fades until a knock-off, so each one launches further.
  - All six spots share one zone and move together every 12 s, so the fight stays in one place. The rival hunts you. It dashes to close the gap and keeps chasing when your star hops.
  - At equal skill attacking must win more than guarding the star (`check:gauntlet` compares them).
- When a zone breaks, its spots move to a surviving zone and the bar is kept.
- No overcharge. Target: most fights end in 40 to 70 s and under 10% reach sudden death.
- **Switched off, code kept** (owner decision, 2026-12-26: too much to read and learn at once): High Ground,
  Ring Out, Courier, Puppet. Do not deal them again unless Neal asks.

### v1 gear (pick one; one key, F; each recharges instead of being used once)
- **Bounce pad**: launches anyone who steps on it, the way its owner was facing.
- **Wall**: raise one temporary barrier.
- **Glitch field**: jams the opponent while they are inside it (no pulse, no dash) and hides its owner from outside.
- **Echo decoy**: spawns a ghost of you replaying your last few seconds of movement to fake an objective. It blows up on
  an opponent who hits or touches it, or when you press F again.

### Clips and streamers
- Slow motion and a sound sting on every knock-off.
- Reveal replay with FAKE and REAL overlays.
- **Streamer mode**: a viewer-facing overlay that shows the opponent's real objective, so chat knows what the
  streamer doesn't. Streamer's own HUD never shows it.
- **Invite code**: a streamer can pull a viewer into a private 1v1 before matchmaking exists.

### Bots
- Bots run the Run on both lines at chosen difficulty.
- In the arena, bots stand on their star, sometimes on a fake to bluff, and interrupt the player when they
  see them on a spot. A bot never knows which of the player's spots is real.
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
| 3. Missions and bluffing | One mission: three spots with one real star, a bar, stealing, HOW TO PLAY, bot that bluffs a little | Neal enjoys reading and fooling the bot |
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
- Phase 3 playtest (2026-12-26): five missions on a card was too much. "I was assigned something, had no time to
  read it, and never knew what to do." One goal, one line, always on screen, and as little other text as possible.
- Phase 3 second playtest (2026-12-26): the goal is clear now, but "you kinda just stand there", "almost no reason to
  attack", and the rival "doesn't really attack you". Standing still must never be the best plan, and the rival must come
  after the player.
- Third playtest (2026-12-26): "much better but still a little bland", Normal too weak, and no way to tell if the rival
  is getting anywhere. The rival's bar is now on the HUD (updated when it leaves a spot, so fakes still work), heat is
  visible on both fighters, and hits in a row land harder.
- Fourth playtest (2026-12-26): "still pretty boring and easy". Measured: the two fighters were near each other only a
  third of the time, with 12 s stretches without a hit, and a sharp attacker beat Normal about 88% of the time. Now the whole fight
  moves from zone to zone together, landed pulses recharge fast, attacks can be countered, knock-offs are quicker and
  more frequent, and the rival gets sharper with every win. Tuning numbers alone did not fix boredom: measure the dead time.
