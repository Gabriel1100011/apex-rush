import { CIRCUITS } from './data/circuits.ts';
import type { CircuitSpec, Medal, RaceResult, SaveData } from './types.ts';

const STORAGE_KEY = 'apex_rush_save_v1';

const MEDAL_RANK: Record<Medal, number> = {
  NONE: 0,
  BRONZE: 1,
  SILVER: 2,
  GOLD: 3,
};

export function createDefaultSave(): SaveData {
  const circuits: SaveData['circuits'] = {};
  for (const c of CIRCUITS) {
    circuits[c.id] = { bestTime: null, bestScore: 0, medal: 'NONE' };
  }
  return {
    credits: 150,
    unlockedCars: ['apex'],
    selectedCarId: 'apex',
    selectedCircuitId: CIRCUITS[0].id,
    muted: false,
    circuits,
  };
}

export function loadSaveData(): SaveData {
  const defaults = createDefaultSave();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    return {
      credits: typeof parsed.credits === 'number' ? parsed.credits : defaults.credits,
      unlockedCars:
        Array.isArray(parsed.unlockedCars) && parsed.unlockedCars.length > 0
          ? parsed.unlockedCars
          : defaults.unlockedCars,
      selectedCarId:
        typeof parsed.selectedCarId === 'string' ? parsed.selectedCarId : defaults.selectedCarId,
      selectedCircuitId:
        typeof parsed.selectedCircuitId === 'string'
          ? parsed.selectedCircuitId
          : defaults.selectedCircuitId,
      muted: Boolean(parsed.muted),
      circuits: { ...defaults.circuits, ...(parsed.circuits ?? {}) },
    };
  } catch {
    return defaults;
  }
}

export function persistSaveData(data: SaveData): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // ignore quota/private mode errors
  }
}

export function computeMedal(circuit: CircuitSpec, elapsedTime: number, won: boolean): Medal {
  if (!won) return 'NONE';
  if (elapsedTime <= circuit.goldTime) return 'GOLD';
  if (elapsedTime <= circuit.silverTime) return 'SILVER';
  if (elapsedTime <= circuit.bronzeTime) return 'BRONZE';
  return 'BRONZE';
}

export function applyRaceResult(save: SaveData, result: RaceResult): { updated: SaveData; isNewBest: boolean } {
  const next: SaveData = {
    ...save,
    credits: save.credits + result.creditsEarned,
    circuits: { ...save.circuits },
  };

  const prev = next.circuits[result.circuitId] ?? {
    bestTime: null,
    bestScore: 0,
    medal: 'NONE' as Medal,
  };

  let isNewBest = false;
  let bestTime = prev.bestTime;
  if (result.won && (bestTime === null || result.elapsedTime < bestTime)) {
    bestTime = result.elapsedTime;
    isNewBest = true;
  }

  const bestScore = Math.max(prev.bestScore, result.score);
  const medal =
    MEDAL_RANK[result.medal] > MEDAL_RANK[prev.medal] ? result.medal : prev.medal;

  next.circuits[result.circuitId] = { bestTime, bestScore, medal };
  persistSaveData(next);
  return { updated: next, isNewBest };
}
