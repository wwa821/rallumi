import { DatabaseSync } from 'node:sqlite';

export const SQLITE_BUSY_TIMEOUT_MS = 5000;

export function openDatabase(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode=WAL');
  db.exec('PRAGMA busy_timeout=' + SQLITE_BUSY_TIMEOUT_MS);
  return db;
}

export function sqliteSettings(db) {
  return {
    journalMode: db.prepare('PRAGMA journal_mode').get()?.journal_mode,
    busyTimeout: db.prepare('PRAGMA busy_timeout').get()?.timeout
  };
}
