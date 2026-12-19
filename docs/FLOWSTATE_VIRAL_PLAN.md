# FLOWSTATE — Viral Plan and Build Phases

Owner: Neal. Created 2026-12-19. This file is the source of truth for product direction.
It overrides older roadmap docs where they conflict. Read it fully before starting any phase.

---

## 1. The vision in one line

**Wordle meets Trackmania, in first person, in your browser.**
One new 45–90 second parkour course every day, the same for every player on Earth,
with ghosts of real runs and a result card people paste into group chats.

## 2. Why: what we learned from Krillion and other breakouts

- Krillion (browser daily trivia, solo dev, launched Jul 2026) reached ~6M daily players in ~5 months.
  It worked because: same puzzle for everyone daily, under 3 minutes, a twist on a known format,
  a share card that pastes cleanly, named tiers people say out loud, a reachable jackpot tier,
  a public results browser, zero signup, and streamers turning it into reaction content.
- Only Up and Trackmania Deep Dip 2: streamers suffering on camera and a public race to be first to
  finish are the strongest streamer magnets for movement games.
- Gorilla Tag: easy to learn, hard to master movement; free with cosmetics only.
- Krunker: a real-skill game that runs in a browser can reach hundreds of millions.

## 3. Product rules that override everything else

1. **The Daily Run is the front door.** Opening the site drops the player into today's run within 5 seconds.
   No account, no menu wall, no tutorial screen.
2. **Same course for everyone each day**, reset at midnight America/New_York.
3. **Nothing sells speed.** Monetization is cosmetic or convenience only.
4. **Runs on weak hardware.** A school Chromebook must hold a smooth frame rate. Quest Browser stays supported.
5. **Desktop, phone and Quest all supported.** Phones get touch controls and their own leaderboard.
   Every share link must at minimum open a watchable ghost replay on a phone.
6. **Freeze until Phase 5:** Expedition, combat, research modules, Competitive Showdown, real-time multiplayer.
   Do not delete them. Hide them behind a secondary menu. Do not extend them.
7. Existing rules still apply: work on `vr/webxr-development`, never push or merge to `main`, never deploy
   unless Neal asks, a passing build is not a playtest, report honestly what was and wasn't tested.

## 4. Daily Run spec

### Player loop
1. Open link, running within 5 seconds.
2. Unlimited attempts. Best time counts. Card shows attempt count.
3. Finish: percentile, tier, world top ghost.
4. Share: card, 10-second vertical clip, or "beat my ghost" link.
5. Come back tomorrow. Streak counter.

### Course generation
- Convert the Gauntlet's sections into a **segment library**: each segment has a defined entry pose,
  exit pose, a safe line, at least one faster hidden line, and a recovery path.
- A **generator seeded by the date** stitches 4–6 segments into a 45–90 second course.
- Every generated course must pass the existing `check:gauntlet` jump-limit validator before it can go live.
  Extend the validator to cover segment joins.
- Same seed must produce byte-identical courses on every client.

### Movement changes
- **Auto-sprint**: holding forward runs at sprint speed.
- **Instant restart** on R in under 0.5 s, full reset of timer and course state.
- **Checkpoint respawn** with a small time penalty so new players always finish.
- **Perfect landing**: a tight timing window on landing that preserves full horizontal speed,
  with a visible flash and a sound so viewers can see the skill.
- Air jump and air dash introduced by in-world prompts the first time a gap needs them.

### Tiers
Time becomes a percentile of today's finishers, which maps to a named tier:

| Tier | Share of finishers |
|---|---|
| Lagging | Bottom 30% |
| Stable | 30–60% |
| Synced | 60–85% |
| Overclocked | 85–97% |
| **Flowstate** | Top 3% |

"I hit Flowstate" is the brand moment. Make the tier reveal feel like an event.

### Rare Lines
Track which route each finisher took through each segment. Finishing on a line taken by under 5% of
finishers earns a **Rare Line** badge on the card, regardless of time.

### Share card
`FLOWSTATE #<day number> · <time>s · <tier> · top <x>% · <n> tries`
plus one colored square per segment comparing the player's split to the world median.
Must paste cleanly as plain text and also render as an image.

### Ghosts and crowd
- Every finished run uploads a ghost, reusing the Echo system.
- After finishing: replay with up to 50 real ghosts at once and a heatmap of where players fell.
- "Beat my ghost" link opens straight into a race against that ghost.

### Backend
- Free tier first. Supabase is fine since Neal already knows it.
- Store: daily seed, scores, ghost data, route IDs per segment. Guests stay in localStorage, no signup.
- Anti-cheat baseline: a score is only accepted with its ghost, and top runs get replay-validated server-side.

## 5. Build phases and gates

Do one phase at a time. At the end of each phase, stop, report, and wait for Neal's playtest and approval.

| Phase | Build | Gate to move on |
|---|---|---|
| 0. Finish and freeze | Finish the current Gauntlet pass. Hide frozen modes behind a secondary menu. Create or update CLAUDE.md | Neal says the Gauntlet is fun |
| 0.5. Movement Identity | Tap Shift toggles sprint; slide on Ctrl (Shift never slides). Uncapped skill speed: perfect landings, slide-jumps and dashes add speed with soft diminishing returns (beginner stays at sprint, a skilled chain reaches 2–3×). Slide is the speed tool: accelerates downhill, bleeds slowly on flat, boost on slide-jump; slopes in the course. Perfect landing window with flash and sound. Speed meter with stages, top stage FLOWSTATE, cheap effects. Course lines redesigned: blue clearable at sprint without tricks, orange only with built-up speed; jump-limit table re-derived and check:gauntlet validates blue at base speed and orange at skilled-chain speed. Beginner vs expert gap visibly huge | Neal says the movement feels special and the Gauntlet is fun |
| 1. Daily Run MVP | Segment library, date-seeded generator, validator coverage, auto-sprint, instant restart, perfect landing, tiers, share card, Daily Run as the landing screen | Works end to end for 7 straight days locally |
| 2. Online + private beta | Backend, leaderboard, ghost upload, beat-my-ghost links, percentile, Rare Lines, streaks, Chromebook performance pass | 20–50 testers, most still playing on day 7, people share unprompted |
| 3. Public launch features | Auto vertical clip export, fail cam, link preview images, ghost crowd and fall heatmap, phone touch controls and phone board, streamer mode | Neal approves launch |
| 4. The Tower | Weekly or seasonal brutal no-checkpoint vertical climb, live highest-floor counter, first-to-finish race, streamer ghost codes for chat races | Streamers racing it |
| 5. If it takes off | Supporter unlock, cosmetics, glitch-day modifiers, Quest board, Discord Activity wrapper, server scaling | Revenue covers costs |
| 6. Later | Course editor, async ghost duels, then Showdown and real multiplayer only if player count justifies it | — |

## 6. Feedback from Neal so far, still in force

- Tethers removed. Do not bring them back.
- Air dash must feel strong.
- The goal and the path must always be obvious at speed.
- Graphics need a big upgrade, but never at the cost of Chromebook or Quest performance.
- Orbs in the Gauntlet need a clear on-screen purpose or must be removed.
- Fix the broken text encoding, strings like `â—†` and `â€”`.
- (Phase 0 playtest) Orange must be harder than blue: blue forgiving at normal sprint, orange only with built speed.
- (Phase 0 playtest) It must not feel like a normal parkour game: speed has to be special and streamer-worthy.
- (Phase 0 playtest) Sprint is a Shift toggle, slide is Ctrl, Shift never slides. Slide must be useful.
- (Phase 0 playtest) Dashes feel good now and sprint is noticeable: keep that.
