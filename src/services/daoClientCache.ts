/**
 * 浏览器端 IndexedDB 前端缓存层（严格限定为前端草稿、作用域偏好与面板状态缓存，
 * 绝不承担 Personal AI Server 权威持久化职责）。
 */

import type { DaoEnv } from './daoV31Types';

const DB_NAME = 'dao_v31_console_cache';
const DB_VERSION = 1;
const STORE_NAME = 'kv';

export type DaoTransportMode = 'sandbox' | 'live';

export interface DaoConnectionConfig {
  mode: DaoTransportMode;
  baseUrl: string;
  bearerToken: string;
  env: DaoEnv;
  characterId: string;
  sessionId: string;
}

export const DEFAULT_CONNECTION_CONFIG: DaoConnectionConfig = {
  mode: 'sandbox',
  baseUrl: '',
  bearerToken: 'dao-dev-session-token',
  env: 'prod',
  characterId: 'qingwei-v31',
  sessionId: 'session-main-01',
};

const FALLBACK_PREFIX = 'dao_v31_cache_fallback_';

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readClientCache<T>(key: string): Promise<T | null> {
  const db = await openCacheDb();
  if (db) {
    try {
      const result = await new Promise<T | null>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
        req.onerror = () => resolve(null);
      });
      db.close();
      if (result !== null) return result;
    } catch {
      db.close();
    }
  }
  try {
    const raw = window.localStorage.getItem(`${FALLBACK_PREFIX}${key}`);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export async function writeClientCache<T>(key: string, value: T): Promise<void> {
  const db = await openCacheDb();
  if (db) {
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      db.close();
      return;
    } catch {
      db.close();
    }
  }
  try {
    window.localStorage.setItem(`${FALLBACK_PREFIX}${key}`, JSON.stringify(value));
  } catch {
    // 忽略受限环境存储配额异常
  }
}

export async function clearClientCacheKey(key: string): Promise<void> {
  const db = await openCacheDb();
  if (db) {
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      db.close();
    } catch {
      db.close();
    }
  }
  try {
    window.localStorage.removeItem(`${FALLBACK_PREFIX}${key}`);
  } catch {
    // 忽略异常
  }
}
