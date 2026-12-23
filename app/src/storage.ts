import { openDB } from 'idb';
import type { Activity, Entry, Plan } from './model';

let dbPromise: ReturnType<typeof openDB> | undefined;
function database() {
  dbPromise ??= openDB('odyssey-local', 1, {
    upgrade(db) {
      db.createObjectStore('activities', { keyPath: 'id' });
      db.createObjectStore('entries', { keyPath: 'id' });
      db.createObjectStore('meta');
    }
  });
  return dbPromise;
}

export async function loadPlan(): Promise<Plan> {
  const db = await database();
  const tx = db.transaction(['activities', 'entries'], 'readonly');
  const [activities, entries] = await Promise.all([tx.objectStore('activities').getAll(), tx.objectStore('entries').getAll()]);
  await tx.done;
  activities.sort((a,b) => a.order-b.order);
  const ordered: Entry[] = [];
  const visit = (activityId: string, parentId: string | null) => {
    const children = entries.filter(e => e.activityId === activityId && e.parentId === parentId).sort((a,b) => a.order-b.order);
    for (const child of children) { ordered.push(child); visit(activityId, child.id); }
  };
  for (const activity of activities) visit(activity.id, null);
  return { activities, entries: ordered };
}

export async function savePlan(plan: Plan): Promise<void> {
  const db = await database();
  const tx = db.transaction(['activities', 'entries'], 'readwrite');
  await Promise.all([tx.objectStore('activities').clear(), tx.objectStore('entries').clear()]);
  for (const activity of plan.activities) tx.objectStore('activities').put(activity);
  for (const entry of plan.entries) tx.objectStore('entries').put(entry);
  await tx.done;
}

export function validateBackup(value: unknown): Plan {
  if (!value || typeof value !== 'object') throw new Error('Plik kopii ma nieprawidłową strukturę.');
  const doc = value as {version?: number; activities?: Activity[]; entries?: Entry[]};
  if (doc.version !== 1 || !Array.isArray(doc.activities) || !Array.isArray(doc.entries)) throw new Error('Nieobsługiwana wersja lub struktura kopii.');
  const ids = new Set<string>();
  for (const a of doc.activities) {
    if (!a || typeof a.id !== 'string' || !a.id.trim() || ids.has(a.id) || typeof a.name !== 'string' || !a.name.trim() || typeof a.description !== 'string' || !Number.isInteger(a.order)) throw new Error('Nieprawidłowe działanie w kopii.');
    ids.add(a.id);
  }
  for (const e of doc.entries) {
    if (!e || typeof e.id !== 'string' || !e.id.trim() || ids.has(e.id) || !ids.has(e.activityId) || typeof e.title !== 'string' || !e.title.trim() || typeof e.note !== 'string' || !Number.isInteger(e.order) || !['ready','later','done'].includes(e.state) || typeof e.routine !== 'boolean' || typeof e.expanded !== 'boolean') throw new Error('Nieprawidłowy element w kopii.');
    if (e.parentId !== null && (typeof e.parentId !== 'string' || !e.parentId.trim())) throw new Error('Nieprawidłowe powiązanie elementu.');
    ids.add(e.id);
  }
  const entries = doc.entries;
  for (const e of entries) if (e.parentId && !entries.some(parent => parent.id === e.parentId && parent.activityId === e.activityId)) throw new Error('Nieprawidłowy element nadrzędny.');
  for (const e of entries) {
    const seen = new Set([e.id]); let parentId = e.parentId;
    while (parentId) {
      if (seen.has(parentId)) throw new Error('Kopia zawiera cykl w strukturze.');
      seen.add(parentId); parentId = entries.find(parent => parent.id === parentId)?.parentId ?? null;
    }
  }
  const groups: { order: number }[][] = [doc.activities];
  for (const activityId of doc.activities.map(a => a.id)) {
    const parents = new Set(entries.filter(e => e.activityId === activityId).map(e => e.parentId));
    for (const parentId of parents) groups.push(entries.filter(e => e.activityId === activityId && e.parentId === parentId));
  }
  for (const group of groups) {
    const orders = group.map(item => item.order).sort((a,b) => a-b);
    if (orders.some((n,i) => n !== i)) throw new Error('Kopia zawiera nieciągłą kolejność elementów.');
  }
  return { activities: doc.activities, entries };
}

export async function restoreIfEmpty(plan: Plan): Promise<void> {
  const db = await database();
  const tx = db.transaction(['activities', 'entries'], 'readwrite');
  const activities = tx.objectStore('activities'); const entries = tx.objectStore('entries');
  if (await activities.count() || await entries.count()) {
    tx.abort();
    await tx.done.catch(() => undefined);
    throw new Error('Przywracanie jest możliwe tylko do pustej bazy.');
  }
  for (const a of plan.activities) activities.put(a);
  for (const e of plan.entries) entries.put(e);
  await tx.done;
}
