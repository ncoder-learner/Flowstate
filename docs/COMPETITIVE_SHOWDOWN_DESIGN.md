# FLOWSTATE — Competitive Showdown Design

Status: approved product direction; prototype not yet implemented.

## Design premise

The showdown is a psychological movement competition, not a conventional arena shooter. Both players share a visible public objective, while each receives a different private objective. They must pursue their own win condition while interpreting, disguising, and disrupting the opponent's intentions.

The public objective creates a reason to meet. The secret objectives create reasons to mislead.

## Round flow

1. **Briefing:** Show the public objective to both players. Deal one secret objective privately to each player. Give both a short planning window.
2. **Active play:** Players traverse a multi-level arena, contest the public objective, and pursue their private objective. Actions and environmental changes are observable; objective identities and completion state remain private.
3. **Scoring:** A player can earn one public point and one secret point. Each category can score only once per player per round.
4. **Reveal:** Show both secret objectives, completed steps, decisive interruptions, and notable bluff/misdirection events.
5. **Next round/rematch:** Rotate public objectives and deal new secret objectives.

Initial scoring hypothesis: first player to two points wins. If the round timer expires, compare score; ties enter a short sudden-death objective. Validate this in playtests before locking it.

## Public objectives — first prototype

### CONTROL THE GRID
Three energy stations are distributed across the arena. Players capture and hold stations to generate public progress. Stations should require movement between elevations and expose players to interception. Avoid stationary capture loops.

### CORE RUN
A neutral energy core appears at a contested location. A player must retrieve it and carry it to an extraction point. Carrying it should alter route options or movement trade-offs enough to create pursuit and interception, without making the carrier helpless.

Start with these two only. Other candidates (Ascension, Overload, Survival Circuit) are later variants.

## Secret objective pool — first six

Each objective must have a clear success condition, a counterplay path, a visible behavioral footprint, and a reasonable completion time.

1. **DOUBLE AGENT — Deception:** Activate one station, disengage, then return after the opponent leaves the area. Counterplay: observe the return or contest the station.
2. **GAMBLER — Movement/risk:** Complete a designated high-risk route while maintaining a momentum chain. Counterplay: predict and contest the exit route.
3. **PUPPETEER — Manipulation:** Activate two arena mechanisms in a specified order to change route availability. Counterplay: use the altered route or interrupt the sequence.
4. **GHOST — Stealth:** Reach a designated objective without being tagged or entering the opponent's detection field. Counterplay: control sightlines and likely approaches.
5. **OPPORTUNIST — Timing:** Complete a task during a short window after the opponent interacts with a public station. Counterplay: vary timing and use false approaches.
6. **HUNTER — Combat/interruption:** Tag the opponent during an objective interaction. Counterplay: feint an interaction, disengage, or use a route with multiple exits.

Secret objectives should not all reduce to "interact with three things." Mix traversal tests, timing, positional play, deception, and opponent-dependent conditions.

## Bluff and information design

Use three information layers:

- **Public:** public objective, score, station/core state, and environmental changes.
- **Private:** each player's assigned objective and their own progress.
- **Inferable:** audio cues, animation, route choices, station activity, and other physical evidence.

A limited **false intent signal** may let a player broadcast a misleading objective hint. It must be limited, readable, and counterable. It should not create fake world state or make the UI lie about public facts. Players are bluffing about their intention, not about the rules.

Objective completion stays hidden until the reveal. Avoid invisible progress that has no observable consequence: the opponent should be able to make educated guesses from player behavior.

## Arena requirements

- Three interconnected vertical layers with at least two routes between major areas.
- Multiple route intersections where players can intercept each other.
- Short line-of-sight breaks, but no long safe hiding loops.
- One or two high-risk shortcuts with meaningful time savings.
- A small number of mechanisms that affect both players.
- Objectives placed to require movement decisions and expose trade-offs.
- Clear landmarks, color-coded interactables, and readable silhouettes at speed.
- Environmental changes should be telegraphed and affect both players consistently.

## Parkour-combat relationship

Movement is the primary skill expression. Combat creates pressure and interruption, but should not overpower route knowledge or objective strategy. Players should be able to evade, disengage, bait, and reposition. Objective interactions should be interruptible only where the rules clearly communicate that risk.

The arena should make a player choose between:
- taking a fast exposed route,
- taking a slower concealed route,
- contesting the opponent,
- or abandoning a public objective to complete a private one.

## End-of-round reveal

The reveal is a core feature, not decorative UI. It should show:
- each player's actual secret objective,
- public and private points earned,
- key objective steps and their order,
- major interruptions,
- bluff signal use,
- a short timeline of pivotal moments.

Keep the first version factual. Do not label a player as "tricked" unless the game can identify the actual interaction that caused it.

## Prototype scope

Build only after the Gauntlet movement course is redesigned and validated.

- 1 arena.
- 2 public objectives.
- 6 secret objectives.
- 1 limited bluff mechanic.
- 3–4 shared environmental mechanisms.
- Private objective HUD and public score HUD.
- End-of-round reveal.
- Local/offline simulation first; networking later.

## Validation questions

Playtests should answer:
1. Can players understand their own objective immediately?
2. Can an opponent infer likely intentions without being told the objective?
3. Do players actually bluff, bait, intercept, and change plans?
4. Does parkour materially affect the best strategy?
5. Are objectives balanced in completion time and counterplay?
6. Does the reveal create "I knew it" or "I got played" moments?
7. Does a rematch feel meaningfully different because objectives and player behavior change?

Do not expand the objective pool until the first six create distinct, repeatable strategies.
