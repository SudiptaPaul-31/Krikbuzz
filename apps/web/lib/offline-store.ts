// The last scorecard, kept on the device for offline use (PRD bonus; ARCHITECTURE §14.4; FEATURES
// F16). One IndexedDB record per match: the live state and this game's balls, which the shared
// scorer turns back into the full scorecard. Every call fails quietly: a browser without
// IndexedDB (or private mode refusing it) just has nothing saved.
import type { BallMessage, MatchState } from '@krikbuzz/shared';

export interface SavedScorecard {
  matchId: string;
  state: MatchState;
  balls: BallMessage[];
  savedAt: number;
}

const DB = 'krikbuzz';
const STORE = 'scorecards';

function open(version?: number): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, version);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) {
          req.result.createObjectStore(STORE, { keyPath: 'matchId' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        if (db.objectStoreNames.contains(STORE)) return resolve(db);
        // The database exists without our store (something opened it first): add the store with
        // a version bump, once.
        const next = db.version + 1;
        db.close();
        if (version !== undefined) return resolve(null);
        void open(next).then(resolve);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveScorecard(card: SavedScorecard): Promise<boolean> {
  const db = await open();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(card);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function loadScorecard(matchId: string): Promise<SavedScorecard | null> {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(matchId);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as SavedScorecard | undefined) ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}
