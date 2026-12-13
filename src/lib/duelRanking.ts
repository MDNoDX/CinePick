import { getPrimaryRating, getRottenTomatoesRating } from './assets';
import type { MovieSummary } from '../types/movie';

export type DuelMode = 'full_ranking' | 'winner_only';

export interface DuelSessionSnapshot {
  mode: DuelMode;
  leftMovieId: string;
  rightMovieId: string;
  sortedIds: string[];
  pendingInsertIds: string[];
  currentCandidateId: string;
  championId: string;
  eliminatedIds: string[];
  challengerSide: 'left' | 'right';
  low: number;
  high: number;
  mid: number;
  comparedPairs: Record<string, string>; // key "a|b" (sorted) -> winning movieId
  rankedIds: string[]; // live progressive ranking / final winner-first lineup
  winsCount: Record<string, number>;
  lossesCount: Record<string, number>;
  totalPicksDone: number;
  completed: boolean;
}

export interface DuelSessionState extends DuelSessionSnapshot {
  history: DuelSessionSnapshot[];
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function getWorstCasePicksForCount(count: number, mode: DuelMode = 'full_ranking'): number {
  if (count <= 1) return 0;
  if (mode === 'winner_only') {
    return count - 1;
  }
  let total = 0;
  for (let i = 1; i < count; i++) {
    total += Math.ceil(Math.log2(i + 1));
  }
  return total;
}

function advanceBinarySearch(params: {
  sortedIds: string[];
  pendingInsertIds: string[];
  currentCandidateId: string;
  challengerSide: 'left' | 'right';
  low: number;
  high: number;
  comparedPairs: Record<string, string>;
  winsCount: Record<string, number>;
  lossesCount: Record<string, number>;
  totalPicksDone: number;
}): DuelSessionSnapshot {
  let sortedIds = [...params.sortedIds];
  let pendingInsertIds = [...params.pendingInsertIds];
  let currentCandidateId = params.currentCandidateId;
  let challengerSide = params.challengerSide;
  let low = params.low;
  let high = params.high;
  const comparedPairs = params.comparedPairs;

  // Loop in case a pair was already answered or insertion finishes immediately
  while (true) {
    if (!currentCandidateId) {
      return {
        mode: 'full_ranking',
        leftMovieId: '',
        rightMovieId: '',
        sortedIds,
        pendingInsertIds: [],
        currentCandidateId: '',
        championId: '',
        eliminatedIds: [],
        challengerSide,
        low: 0,
        high: -1,
        mid: 0,
        comparedPairs,
        rankedIds: sortedIds,
        winsCount: params.winsCount,
        lossesCount: params.lossesCount,
        totalPicksDone: params.totalPicksDone,
        completed: true,
      };
    }

    if (low > high) {
      // Insert candidate at exact binary search position `low`
      sortedIds = [
        ...sortedIds.slice(0, low),
        currentCandidateId,
        ...sortedIds.slice(low),
      ];

      if (pendingInsertIds.length === 0) {
        return {
          mode: 'full_ranking',
          leftMovieId: '',
          rightMovieId: '',
          sortedIds,
          pendingInsertIds: [],
          currentCandidateId: '',
          championId: '',
          eliminatedIds: [],
          challengerSide,
          low: 0,
          high: -1,
          mid: 0,
          comparedPairs,
          rankedIds: sortedIds,
          winsCount: params.winsCount,
          lossesCount: params.lossesCount,
          totalPicksDone: params.totalPicksDone,
          completed: true,
        };
      }

      currentCandidateId = pendingInsertIds[0];
      pendingInsertIds = pendingInsertIds.slice(1);
      low = 0;
      high = sortedIds.length - 1;
      challengerSide = challengerSide === 'left' ? 'right' : 'left';
      continue;
    }

    const mid = Math.floor((low + high) / 2);
    const pivotId = sortedIds[mid];
    const knownWinner = comparedPairs[pairKey(currentCandidateId, pivotId)];
    if (knownWinner) {
      if (knownWinner === currentCandidateId) {
        high = mid - 1;
      } else {
        low = mid + 1;
      }
      continue;
    }

    const leftMovieId = challengerSide === 'left' ? currentCandidateId : pivotId;
    const rightMovieId = challengerSide === 'right' ? currentCandidateId : pivotId;

    return {
      mode: 'full_ranking',
      leftMovieId,
      rightMovieId,
      sortedIds,
      pendingInsertIds,
      currentCandidateId,
      championId: '',
      eliminatedIds: [],
      challengerSide,
      low,
      high,
      mid,
      comparedPairs,
      rankedIds: sortedIds,
      winsCount: params.winsCount,
      lossesCount: params.lossesCount,
      totalPicksDone: params.totalPicksDone,
      completed: false,
    };
  }
}

export function createDuelSession(movieIds: string[], mode: DuelMode = 'full_ranking'): DuelSessionState {
  const uniqueIds = Array.from(new Set(movieIds));
  if (uniqueIds.length === 0) {
    return {
      mode,
      leftMovieId: '',
      rightMovieId: '',
      sortedIds: [],
      pendingInsertIds: [],
      currentCandidateId: '',
      championId: '',
      eliminatedIds: [],
      challengerSide: 'right',
      low: 0,
      high: -1,
      mid: 0,
      comparedPairs: {},
      rankedIds: [],
      winsCount: {},
      lossesCount: {},
      totalPicksDone: 0,
      completed: true,
      history: [],
    };
  }
  if (uniqueIds.length === 1) {
    return {
      mode,
      leftMovieId: uniqueIds[0],
      rightMovieId: '',
      sortedIds: [uniqueIds[0]],
      pendingInsertIds: [],
      currentCandidateId: '',
      championId: uniqueIds[0],
      eliminatedIds: [],
      challengerSide: 'right',
      low: 0,
      high: -1,
      mid: 0,
      comparedPairs: {},
      rankedIds: [uniqueIds[0]],
      winsCount: { [uniqueIds[0]]: 1 },
      lossesCount: {},
      totalPicksDone: 0,
      completed: true,
      history: [],
    };
  }

  if (mode === 'winner_only') {
    return {
      mode: 'winner_only',
      leftMovieId: uniqueIds[0],
      rightMovieId: uniqueIds[1],
      sortedIds: [uniqueIds[0]],
      pendingInsertIds: uniqueIds.slice(2),
      currentCandidateId: uniqueIds[1],
      championId: uniqueIds[0],
      eliminatedIds: [],
      challengerSide: 'right',
      low: 0,
      high: 0,
      mid: 0,
      comparedPairs: {},
      rankedIds: [uniqueIds[0]],
      winsCount: {},
      lossesCount: {},
      totalPicksDone: 0,
      completed: false,
      history: [],
    };
  }

  const initial = advanceBinarySearch({
    sortedIds: [uniqueIds[0]],
    pendingInsertIds: uniqueIds.slice(2),
    currentCandidateId: uniqueIds[1],
    challengerSide: 'right', // uniqueIds[0] on left, uniqueIds[1] on right
    low: 0,
    high: 0,
    comparedPairs: {},
    winsCount: {},
    lossesCount: {},
    totalPicksDone: 0,
  });

  return {
    ...initial,
    history: [],
  };
}

function toSnapshot(state: DuelSessionState): DuelSessionSnapshot {
  return {
    mode: state.mode || 'full_ranking',
    leftMovieId: state.leftMovieId,
    rightMovieId: state.rightMovieId,
    sortedIds: [...state.sortedIds],
    pendingInsertIds: [...state.pendingInsertIds],
    currentCandidateId: state.currentCandidateId,
    championId: state.championId || '',
    eliminatedIds: [...(state.eliminatedIds || [])],
    challengerSide: state.challengerSide,
    low: state.low,
    high: state.high,
    mid: state.mid,
    comparedPairs: { ...state.comparedPairs },
    rankedIds: [...state.rankedIds],
    winsCount: { ...state.winsCount },
    lossesCount: { ...state.lossesCount },
    totalPicksDone: state.totalPicksDone,
    completed: state.completed,
  };
}

export function estimateRemainingDuelPicks(state: DuelSessionState): number {
  if (state.completed) return 0;
  if ((state.mode || 'full_ranking') === 'winner_only') {
    return 1 + state.pendingInsertIds.length;
  }
  const currentSpan = Math.max(1, state.high - state.low + 1);
  let remaining = Math.ceil(Math.log2(currentSpan + 1));
  const baseLen = state.sortedIds.length + 1;
  for (let i = 0; i < state.pendingInsertIds.length; i++) {
    remaining += Math.ceil(Math.log2(baseLen + i + 1));
  }
  return Math.max(1, remaining);
}

export function pickDuelWinner(
  state: DuelSessionState,
  chosenSide: 'left' | 'right'
): DuelSessionState {
  if (state.completed || !state.leftMovieId || !state.rightMovieId) {
    return state;
  }

  const mode: DuelMode = state.mode || 'full_ranking';
  const prevSnapshot = toSnapshot(state);
  const winnerId = chosenSide === 'left' ? state.leftMovieId : state.rightMovieId;
  const loserId = chosenSide === 'left' ? state.rightMovieId : state.leftMovieId;

  const nextWins = {
    ...state.winsCount,
    [winnerId]: (state.winsCount[winnerId] ?? 0) + 1,
  };
  const nextLosses = {
    ...state.lossesCount,
    [loserId]: (state.lossesCount[loserId] ?? 0) + 1,
  };
  const nextCompared = {
    ...state.comparedPairs,
    [pairKey(winnerId, loserId)]: winnerId,
  };

  if (mode === 'winner_only') {
    const nextEliminated = [loserId, ...(state.eliminatedIds || [])];
    const nextLiveRanked = [winnerId, ...nextEliminated];

    if (state.pendingInsertIds.length === 0) {
      return {
        mode: 'winner_only',
        leftMovieId: '',
        rightMovieId: '',
        sortedIds: nextLiveRanked,
        pendingInsertIds: [],
        currentCandidateId: '',
        championId: winnerId,
        eliminatedIds: nextEliminated,
        challengerSide: state.challengerSide,
        low: 0,
        high: -1,
        mid: 0,
        comparedPairs: nextCompared,
        rankedIds: nextLiveRanked,
        winsCount: nextWins,
        lossesCount: nextLosses,
        totalPicksDone: state.totalPicksDone + 1,
        completed: true,
        history: [...state.history, prevSnapshot],
      };
    }

    const nextChallengerId = state.pendingInsertIds[0];
    const remainingPending = state.pendingInsertIds.slice(1);
    const nextChallengerSide: 'left' | 'right' = chosenSide === 'left' ? 'right' : 'left';
    const nextLeftMovieId = chosenSide === 'left' ? winnerId : nextChallengerId;
    const nextRightMovieId = chosenSide === 'right' ? winnerId : nextChallengerId;

    return {
      mode: 'winner_only',
      leftMovieId: nextLeftMovieId,
      rightMovieId: nextRightMovieId,
      sortedIds: nextLiveRanked,
      pendingInsertIds: remainingPending,
      currentCandidateId: nextChallengerId,
      championId: winnerId,
      eliminatedIds: nextEliminated,
      challengerSide: nextChallengerSide,
      low: 0,
      high: 0,
      mid: 0,
      comparedPairs: nextCompared,
      rankedIds: nextLiveRanked,
      winsCount: nextWins,
      lossesCount: nextLosses,
      totalPicksDone: state.totalPicksDone + 1,
      completed: false,
      history: [...state.history, prevSnapshot],
    };
  }

  const candidateWon = winnerId === state.currentCandidateId;
  const nextLow = candidateWon ? state.low : state.mid + 1;
  const nextHigh = candidateWon ? state.mid - 1 : state.high;

  const next = advanceBinarySearch({
    sortedIds: state.sortedIds,
    pendingInsertIds: state.pendingInsertIds,
    currentCandidateId: state.currentCandidateId,
    challengerSide: state.challengerSide,
    low: nextLow,
    high: nextHigh,
    comparedPairs: nextCompared,
    winsCount: nextWins,
    lossesCount: nextLosses,
    totalPicksDone: state.totalPicksDone + 1,
  });

  return {
    ...next,
    history: [...state.history, prevSnapshot],
  };
}

export function undoDuelPick(state: DuelSessionState): DuelSessionState {
  if (state.history.length === 0) return state;
  const last = state.history[state.history.length - 1];
  return {
    ...last,
    mode: last.mode || 'full_ranking',
    championId: last.championId || '',
    eliminatedIds: last.eliminatedIds || [],
    history: state.history.slice(0, -1),
  };
}

function getMovieQualityScore(movie?: MovieSummary): number {
  if (!movie) return 0;
  const primary = getPrimaryRating(movie)?.value ?? 0;
  const rt = getRottenTomatoesRating(movie)?.value ?? 0;
  return primary * 10 + rt * 0.1;
}

export function finalizePartialDuelRanking(
  state: DuelSessionState,
  allMovieIds: string[],
  movieMap: Map<string, MovieSummary>
): string[] {
  const placedSet = new Set(state.sortedIds);
  const remainingIds = allMovieIds.filter((id) => !placedSet.has(id));

  const sortedRemaining = [...remainingIds].sort((a, b) => {
    const scoreA = (state.winsCount[a] ?? 0) * 3 - (state.lossesCount[a] ?? 0) * 2;
    const scoreB = (state.winsCount[b] ?? 0) * 3 - (state.lossesCount[b] ?? 0) * 2;
    if (scoreB !== scoreA) return scoreB - scoreA;
    if (a === state.currentCandidateId && b !== state.currentCandidateId) return -1;
    if (b === state.currentCandidateId && a !== state.currentCandidateId) return 1;
    return getMovieQualityScore(movieMap.get(b)) - getMovieQualityScore(movieMap.get(a));
  });

  return [...state.sortedIds, ...sortedRemaining];
}
