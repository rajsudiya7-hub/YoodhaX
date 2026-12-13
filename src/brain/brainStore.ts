// ============================================
// BRAIN STORE — shared brain instance + IndexedDB persistence
// Database:  TRADER_YODHA_X_AI
// Store:     TRADER_YODHA_X_AI_BRAIN
// Key:       TRADER_YODHA_X_AI_BRAIN_STATE
//
// Both the OTC page and the AI Brain page use the SAME in-memory brain
// instance held here (single tab), and the SAME IndexedDB record beneath it.
// A save from the OTC page is visible to the AI Brain page and vice versa.
// ============================================

import { DB, STORE, KEY, SEED_RULES, type Brain } from "./brainTypes";

export { DB, STORE, KEY };

export function emptyBrain(): Brain {
  return { memories: [], trades: [], autoPatterns: [], extractedRules: [...SEED_RULES], winRate: 0 };
}

// ---- Shared singleton (one per browser tab; IndexedDB is the cross-page truth) ----

let sharedBrain: Brain | null = null;
const listeners = new Set<(brain: Brain) => void>();

export function getBrain(): Brain {
  if (!sharedBrain) sharedBrain = emptyBrain();
  return sharedBrain;
}

export function setBrain(next: Brain): void {
  sharedBrain = next;
  notify();
}

function notify(): void {
  if (!sharedBrain) return;
  listeners.forEach((listener) => listener(sharedBrain!));
}

// Subscribe to brain updates (used by the AI Brain page to live-refresh
// when the OTC page records a WIN/LOSS).
export function subscribeToBrain(listener: (brain: Brain) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// ---- Persistence ----

export function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveBrainToDb(brain: Brain): Promise<boolean> {
  try {
    const db = await openDb();
    db.transaction(STORE, "readwrite").objectStore(STORE).put(brain, KEY);
    return true;
  } catch (error) {
    console.error("[TRADER_YODHA_X_AI] IndexedDB save failed", error);
    return false;
  }
}

export async function loadBrainFromDb(): Promise<Brain | null> {
  try {
    const db = await openDb();
    return await new Promise<Brain | null>((resolve, reject) => {
      const request = db.transaction(STORE, "readonly").objectStore(STORE).get(KEY);
      request.onsuccess = () => {
        if (!request.result) {
          resolve(null);
          return;
        }
        // Explicit migration: old saved ZigZag/structure keys are intentionally ignored.
        resolve({
          memories: request.result.memories ?? [],
          trades: request.result.trades ?? [],
          autoPatterns: request.result.autoPatterns ?? [],
          extractedRules: request.result.extractedRules ?? [...SEED_RULES],
          winRate: request.result.winRate ?? 0,
        });
      };
      request.onerror = () => reject(request.error);
    });
  } catch (error) {
    console.error("[TRADER_YODHA_X_AI] IndexedDB load failed", error);
    return null;
  }
}

// Load the latest saved brain data into the shared instance.
// Returns the brain (loaded or fresh) and whether saved data was found.
export async function loadSharedBrain(): Promise<{ brain: Brain; loaded: boolean }> {
  const saved = await loadBrainFromDb();
  if (saved) {
    setBrain(saved);
    return { brain: saved, loaded: true };
  }
  const fresh = getBrain();
  return { brain: fresh, loaded: false };
}

// Save the shared brain instance to IndexedDB.
export async function persistSharedBrain(): Promise<boolean> {
  return saveBrainToDb(getBrain());
}
