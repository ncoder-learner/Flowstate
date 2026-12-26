/**
 * HOW TO PLAY: the arena in three steps, one at a time, well under a minute. A still rival, no clock,
 * no breaking zones.
 *   1  fill your star (it fills fast here)   2  stand on a fake spot   3  knock the rival off their spot
 * The rules underneath are the real ones (Missions.ts); this file only sets the stage and moves on.
 */
import type { ArenaLayout, ZoneId } from './ArenaLayout';
import type { MissionState, ObjectiveNode } from './Missions';

export interface HowToState { step: number; /** Seconds in this step, and of the "well done" pause after it (0 = still going). */ time: number; pause: number; held: number; total: number }
export const HOWTO = { fill: 3, fake: 2, pause: 1.4, rivalBar: 0.6 };
export const HOWTO_LINES = ['STAND ON YOUR STAR', 'BLUFF: STAND ON THE CYAN SPOT', 'GET CLOSE, PRESS Q: KNOCK THEM OFF'];
export const HOWTO_DONE = ['FULL BAR = YOU WIN', 'FILLS NOTHING, BUT THEY CANNOT TELL', 'KNOCK-OFFS FILL YOUR BAR'];
export function newHowTo(): HowToState { return { step: 0, time: 0, pause: 0, held: 0, total: 0 }; }

/** The stage: your star and a fake on the core, the rival on its real spot near the spire's far edge. */
export function howToMissions(L: ArenaLayout): [MissionState, MissionState] {
  const Z = (id: ZoneId) => L.zones.find(z => z.id === id)!, c = Z('core'), s = Z('spire'), cx = (c.x0 + c.x1) / 2;
  const make = (owner: 0 | 1, spots: [ZoneId, number, number][]): MissionState => ({
    kind: 'beacon', real: 0, turn: 1, nodes: spots.map(([zone, x, z], index): ObjectiveNode => ({ owner, index, zone, x, z, top: Z(zone).top })),
    progress: 0, carrying: false, hold: 0, touching: false, rearm: 0, stolen: 0, lost: 0, realTime: 0, decoyTime: 0,
  });
  return [
    make(0, [['core', cx - 4, 4.4], ['core', cx + 5.4, 4.4], ['core', cx + 5.4, -4.6]]),
    make(1, [['spire', s.x1 - 3, 2.6], ['landing', Z('landing').x0 + 6, 20], ['north', (Z('north').x0 + Z('north').x1) / 2, Z('north').z1 - 4]]),
  ];
}
export function howToStart(L: ArenaLayout): { x: number; z: number; top: number } { const c = L.zones.find(z => z.id === 'core')!; return { x: (c.x0 + c.x1) / 2 - 4, z: -5, top: c.top }; }
