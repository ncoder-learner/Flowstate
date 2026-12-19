# FLOWSTATE redesign roadmap

## Product direction

FLOWSTATE is evolving from a first-person movement-extraction prototype into a high-velocity competitive movement game. Its identity should come from three connected pillars:

1. **Movement mastery:** expressive momentum-based parkour with meaningful routes, recoverable mistakes, and a high skill ceiling.
2. **Psychological competition:** public objectives create visible conflict; private objectives create deception, prediction, and mind games.
3. **Presentation:** a distinctive premium simulation aesthetic, strong architectural landmarks, responsive feedback, and stable performance on desktop and Quest Browser.

The existing expedition, extraction, Echo, career, and research systems remain available as supporting modes and technical foundations. They are not a substitute for making the competitive loop fun.

## Implementation phases

### Phase 1 — Foundation (implemented; local playtest ongoing)
- [x] Introduce a versioned local career profile.
- [x] Migrate existing `flowstate-career-v1` records without discarding them.
- [x] Establish simulation hub, Career Archive, and Research Network screens.
- [x] Add a deterministic UTC daily seed.
- [x] Keep the existing movement and combat implementation available as a legacy test mode.
- [x] Verify TypeScript/Vite build through GitHub Actions.
- [ ] Verify browser launch and playtest on the developer machine.

### Phase 2 — First expedition (implemented; balance pass ongoing)
- [x] Add deterministic modular industrial room-layout generation.
- [x] Build four connected industrial room spaces with seeded variants, cover, elevated side routes, and grapple anchors.
- [x] Add recoverable data shards.
- [x] Add hold-to-extract interaction and persistent extract/fail results.
- [x] Remove the between-sector upgrade interruption from the expedition path.
- [x] Add the persistent extraction compass, directional arrow, live distance, room progress, and hold-to-extract progress indicator.
- [x] Add first-extraction onboarding that explains the beacon, hold duration, and unbanked-data loss.
- [x] Replace all-or-nothing horizontal collision with substepped axis resolution, wall sliding, iterative minimum-translation depenetration, and last-safe-position recovery.
- [x] Reduce sprint, slide, grapple, and dash speed ceilings and camera FOV amplification.
- [x] Add momentum-sensitive kinetic gates on optional catwalk routes; sprint through to break them and bank bonus data.
- [ ] Playtest and tune enemy pressure, shard placement, and traversal reachability.

### Phase 3 — Echo system (core loop implemented)
- [x] Record timestamped player transforms at 10 Hz, bounded to 90 seconds.
- [x] Save a versioned Echo locally after successful extraction.
- [x] Replay a translucent Echo with interpolation on the same deterministic daily layout.
- [x] Show live separation from the previous-run Echo as a simple race telemetry readout.
- [x] Add an Echo Relay: a prior run's ghost must pass through its activation radius to recover bonus data.
- [x] Add a live Echo separation readout and previous-run ghost racing in the first time trial.
- [x] Save three checkpoint splits and compare them against local personal-best splits.
- [ ] Add multiple ghost routes and more sophisticated route comparison.
- [ ] Expand Echo interactions to pressure plates, timed doors, and multi-relay puzzles.

### Phase 4 — Risk and permanent progression (core loop implemented)
- [x] Bank data only on extraction; lose unbanked data on failure.
- [x] Add research costs and five permanent modules: Salvage Router, Vector Control, Kinetic Capacitor, Impact Lining, and Echo Amplifier.
- [x] Add a concise expedition result and next-run flow.
- [x] Add nine persistent achievements covering extraction, data recovery, Echo synchronization, daily clears, nonlethal runs, speed, hidden discovery, and trial medals.
- [ ] Add region unlocks and deeper research branches.

### Phase 5 — Movement-combat integration (first pass implemented)
- [x] Add shootable volatile canisters that chain-damage enemies, destroy nearby projectiles, and launch the player when close.
- [x] Allow kinetic pulse to detonate volatile canisters.
- [x] Retain grapple anchors and kinetic launch pads as traversal tools.
- [x] Add optional kinetic barriers that require a committed high-speed impact and reward the player with data.
- [x] Add the Anchor enemy: a stationary unit that telegraphs a gravity pulse, then pulls the player toward it unless they dash clear.
- [ ] Add further enemy archetypes and more combat/traversal synergies without relying on enemy health inflation.

### Phase 6 — Competitive foundations (partially implemented)
- [x] Daily Fractures use a shared deterministic daily seed and daily modifier.
- [x] Save local daily extraction PBs, best recovered data, and clear count.
- [x] Add a three-checkpoint industrial time trial with visible full-height gates and a finish arch.
- [x] Keep the live timer and checkpoint objective synchronized during the run.
- [x] Require the runner to pass through the visible gate frames, not merely cross the checkpoint's Z coordinate.
- [x] Race against the previous-run Echo when a matching recording exists.
- [x] Award platinum/gold/silver/bronze/unranked medals and persist local time and split personal bests.
- [x] Add a first standalone Gauntlet entry, timer, checkpoints, finish, local PB, and PB Echo.
- [ ] Replace the current simple Gauntlet layout with a hand-authored, skill-based course redesign (see Phase 7).
- [ ] Add multiple trial routes and an online leaderboard only after the offline loop is stable.

### Phase 7 — Gauntlet redesign: movement mastery (next priority)
The current Gauntlet is a functional prototype, not the intended course quality. The recent environmental dressing did not materially change its route or challenge. Do not treat more decoration as a course redesign.

- [ ] Rebuild the route around distinct movement sequences rather than a mostly flat forward run with isolated obstacles.
- [ ] Introduce momentum chains that deliberately combine sprint-slide, jump, grapple, air dash, and precision landings.
- [ ] Build substantial verticality: climbs, drops, wall-adjacent routes, elevated transfers, tunnels, and dramatic long-gap transitions where supported by the movement controller.
- [ ] Provide a readable main route and at least one difficult, time-saving shortcut with a meaningful risk/reward trade-off.
- [ ] Make failure costly through lost time, speed, or route position, but provide recovery paths rather than forcing frequent full restarts.
- [ ] Use authored set pieces and a clear visual progression: launch, technical traversal, high-risk transfer, recovery/flow section, and finish.
- [ ] Establish a distinctive architectural language with large landmarks, material variation, lighting contrast, and environmental motion; avoid a floating-block obstacle course.
- [ ] Keep geometry and effects performant through instancing, shared materials, bounded draw calls, and quality-aware effects.
- [ ] Validate course reachability against actual player movement limits and test on older desktop hardware and Quest Browser.
- [ ] Gate completion on a meaningful improvement in route variety, difficulty, visual identity, and replayability, not merely a successful build.

### Phase 8 — Showdown: hybrid objective mind games (design direction approved; not implemented)
The showdown's defining mechanic is a hybrid of a shared public objective and individual secret objectives. The public objective gives both players a visible reason to compete; private objectives create deception, strategic divergence, and opponent-reading.

- [ ] Define a compact round state machine: briefing, active play, scoring, reveal, and rematch/next round.
- [ ] Start with two public objectives: Control the Grid and Core Run. Add further variants only after the first two are fun.
- [ ] Prototype six secret objectives across deception, movement, manipulation, hunting, stealth, and opportunism.
- [ ] Ensure each secret objective is legible to its owner, achievable within the round, and counterable through opponent observation or interruption.
- [ ] Keep objective identities private; expose fair clues through visible actions, environmental changes, and audio cues.
- [ ] Add a limited bluff mechanic that lets a player broadcast a misleading intent signal; avoid unlimited or purely random deception.
- [ ] Build an end-of-round reveal that explains both objectives, completed actions, and key misdirection moments.
- [ ] Make parkour routes integral to objectives: objective locations should require movement decisions, not stationary interaction loops.
- [ ] Use one shared arena with multiple levels, route intersections, line-of-sight breaks, risky shortcuts, and a small number of mechanisms that affect both players.
- [ ] Define scoring and timeout rules before implementation. Initial prototype: one public point and one secret point available per player; first to two points wins, with a clear tie-breaker.
- [ ] Playtest whether players can infer, bluff, intercept, and adapt; don't expand the objective pool until those behaviors emerge naturally.

### Phase 9 — Match structure and real-time multiplayer (later)
- [ ] Connect the Gauntlet race and objective showdown into a coherent match with consistent movement rules and presentation.
- [ ] Prototype the complete offline match loop before online networking: race, showdown rounds, results, and instant rematch.
- [ ] Investigate Colyseus for authoritative 1v1 sessions only after offline mechanics are validated.
- [ ] Add fixed-timestep server simulation, prediction/reconciliation, interpolation, validation, reconnect, and latency testing.
- [ ] Preserve a local practice path and avoid requiring accounts before players can try the game.

### Phase 10 — Release polish and community
- [ ] Tune audio identity, lighting, effects, performance budgets, accessibility, and onboarding.
- [ ] Add automated layout reachability checks and regression testing.
- [ ] Browser playtest at representative desktop resolutions and Quest Browser.
- [ ] Add challenge links, friend records, daily shared courses, and shareable match results after the core loop is stable.
- [ ] Add content variations and community events only after repeat-play behavior is demonstrated.

## Technical constraints

- Free dependencies and assets only.
- No backend required for the core game; career data and Echoes are local-first.
- Keep the existing Three.js + TypeScript + Vite stack.
- Keep changes on `vr/webxr-development`; do not merge or deploy without explicit approval.
- Treat a successful `npm run build` and an actual browser playtest as separate verification steps.
- Echo recordings must be bounded in size and versioned before they become persistent progression data.
- Prefer small, testable modules over expanding the existing monolithic `main.ts` further.
