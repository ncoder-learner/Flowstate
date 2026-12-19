export type DuelPhase = 'idle' | 'countdown' | 'parkour' | 'showdown' | 'results';

export type DuelPlayerId = 'A' | 'B';

export interface DuelMatchState {
  phase: DuelPhase;
  players: readonly [DuelPlayerId, DuelPlayerId];
  countdownRemaining: number;
  parkourFinishTimes: Partial<Record<DuelPlayerId, number>>;
  parkourWinner: DuelPlayerId | null;
  showdownRound: number;
  points: Record<DuelPlayerId, number>;
  roundWinners: DuelPlayerId[];
  winner: DuelPlayerId | null;
  suddenDeath: boolean;
}

export const DUEL_COUNTDOWN_SECONDS = 3;
export const DUEL_MAX_SHOWDOWN_ROUNDS = 2;

export function createDuelMatch(): DuelMatchState {
  return {
    phase: 'idle',
    players: ['A', 'B'],
    countdownRemaining: 0,
    parkourFinishTimes: {},
    parkourWinner: null,
    showdownRound: 0,
    points: { A: 0, B: 0 },
    roundWinners: [],
    winner: null,
    suddenDeath: false,
  };
}

export function beginDuelCountdown(state: DuelMatchState): DuelMatchState {
  if (state.phase !== 'idle' && state.phase !== 'results') return state;
  return {
    ...createDuelMatch(),
    phase: 'countdown',
    countdownRemaining: DUEL_COUNTDOWN_SECONDS,
  };
}

export function tickDuelMatch(state: DuelMatchState, deltaSeconds: number): DuelMatchState {
  if (state.phase !== 'countdown' || !Number.isFinite(deltaSeconds) || deltaSeconds <= 0) return state;
  const remaining = Math.max(0, state.countdownRemaining - deltaSeconds);
  return remaining === 0
    ? { ...state, phase: 'parkour', countdownRemaining: 0 }
    : { ...state, countdownRemaining: remaining };
}

export function recordParkourFinish(
  state: DuelMatchState,
  player: DuelPlayerId,
  elapsedSeconds: number,
): DuelMatchState {
  if (state.phase !== 'parkour' || !Number.isFinite(elapsedSeconds) || elapsedSeconds < 0) return state;
  if (state.parkourFinishTimes[player] !== undefined) return state;

  const finishTimes = { ...state.parkourFinishTimes, [player]: elapsedSeconds };
  const bothFinished = finishTimes.A !== undefined && finishTimes.B !== undefined;
  if (!bothFinished) return { ...state, parkourFinishTimes: finishTimes };

  const winner: DuelPlayerId = finishTimes.A! <= finishTimes.B! ? 'A' : 'B';
  return {
    ...state,
    phase: 'showdown',
    parkourFinishTimes: finishTimes,
    parkourWinner: winner,
    points: { ...state.points, [winner]: state.points[winner] + 1 },
    showdownRound: 1,
  };
}

export function resolveShowdownRound(
  state: DuelMatchState,
  winner: DuelPlayerId,
): DuelMatchState {
  if (state.phase !== 'showdown') return state;

  const points = { ...state.points, [winner]: state.points[winner] + 1 };
  const roundWinners = [...state.roundWinners, winner];
  if (points[winner] >= 2) {
    return { ...state, phase: 'results', points, roundWinners, winner, suddenDeath: false };
  }

  if (state.suddenDeath) {
    return { ...state, phase: 'results', points, roundWinners, winner, suddenDeath: true };
  }

  if (state.showdownRound < DUEL_MAX_SHOWDOWN_ROUNDS) {
    return { ...state, points, roundWinners, showdownRound: state.showdownRound + 1 };
  }

  // If the race and two showdown rounds leave the score tied, play one decider.
  const other: DuelPlayerId = winner === 'A' ? 'B' : 'A';
  if (points.A === points.B) {
    return { ...state, points, roundWinners, showdownRound: state.showdownRound + 1, suddenDeath: true };
  }
  return { ...state, phase: 'results', points, roundWinners, winner: points.A > points.B ? 'A' : other };
}

export function abandonDuelMatch(state: DuelMatchState): DuelMatchState {
  return { ...createDuelMatch(), phase: 'results' };
}
