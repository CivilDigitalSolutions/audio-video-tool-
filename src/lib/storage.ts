import { openDB, type DBSchema } from 'idb';
import type { SavedResult } from './types';

interface Schema extends DBSchema {
  results: { key: string; value: SavedResult };
}

const DB_NAME = 'civil-transcribe';

const open = () =>
  openDB<Schema>(DB_NAME, 1, {
    upgrade: (db) => void db.createObjectStore('results', { keyPath: 'id' }),
  });

async function withDb<T>(work: (db: Awaited<ReturnType<typeof open>>) => Promise<T>): Promise<T> {
  const db = await open();
  try {
    return await work(db);
  } finally {
    db.close();
  }
}

export const saveResult = (result: SavedResult) => withDb((db) => db.put('results', result));

export const listResults = () =>
  withDb(async (db) =>
    (await db.getAll('results')).sort((a, b) => b.analysedAt.localeCompare(a.analysedAt)),
  );

export const deleteResult = (id: string) => withDb((db) => db.delete('results', id));

export const deleteAllResults = () => withDb((db) => db.clear('results'));

export async function storageUsed(): Promise<number | null> {
  try {
    return (await navigator.storage.estimate()).usage ?? null;
  } catch {
    return null;
  }
}
