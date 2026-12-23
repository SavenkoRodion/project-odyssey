import { openDB } from 'idb';
import type { Activity, Entry, EntryKind, Plan, State } from './model';

export interface LoadedPlan { plan: Plan; revision: number }
export class RevisionConflictError extends Error {
  constructor() {
    super('Ten plan zmienił się w innym oknie. Odśwież aplikację przed kolejnym zapisem.');
    this.name = 'RevisionConflictError';
  }
}

function plainPlan(plan: Plan): Plan {
  return {
    activities: plan.activities.map(activity => ({
      id: activity.id, name: activity.name, description: activity.description, order: activity.order
    })),
    entries: plan.entries.map(entry => ({
      id: entry.id, activityId: entry.activityId, parentId: entry.parentId, order: entry.order,
      title: entry.title, note: entry.note, kind: entry.kind, state: entry.state,
      routine: entry.routine, expanded: entry.expanded
    }))
  };
}

function normalizeStoredEntry(value: Entry): Entry {
  const kind = (value as Entry & { kind?: EntryKind }).kind ?? 'task';
  if (kind !== 'task' && kind !== 'heading') throw new Error('Baza zawiera nieobsługiwany rodzaj elementu.');
  return { ...value, kind };
}

export function createPlanStore(name = 'odyssey-local') {
  const dbPromise = openDB(name, 2, {
    upgrade(db, oldVersion, _newVersion, transaction) {
      if (!db.objectStoreNames.contains('activities')) db.createObjectStore('activities', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('entries')) db.createObjectStore('entries', { keyPath: 'id' });
      const meta = db.objectStoreNames.contains('meta')
        ? transaction.objectStore('meta')
        : db.createObjectStore('meta');
      if (oldVersion < 2) meta.put(0, 'revision');
    }
  });

  async function load(): Promise<LoadedPlan> {
    const db = await dbPromise;
    const tx = db.transaction(['activities', 'entries', 'meta'], 'readonly');
    const [activities, storedEntries, revision] = await Promise.all([
      tx.objectStore('activities').getAll(),
      tx.objectStore('entries').getAll(),
      tx.objectStore('meta').get('revision')
    ]);
    await tx.done;
    activities.sort((a, b) => a.order - b.order);
    const entries = storedEntries.map(normalizeStoredEntry);
    const ordered: Entry[] = [];
    const visit = (activityId: string, parentId: string | null) => {
      const children = entries
        .filter(entry => entry.activityId === activityId && entry.parentId === parentId)
        .sort((a, b) => a.order - b.order);
      for (const child of children) { ordered.push(child); visit(activityId, child.id); }
    };
    for (const activity of activities) visit(activity.id, null);
    return { plan: { activities, entries: ordered }, revision: Number.isInteger(revision) ? revision : 0 };
  }

  async function save(plan: Plan, expectedRevision: number): Promise<number> {
    const snapshot = plainPlan(plan);
    const db = await dbPromise;
    const tx = db.transaction(['activities', 'entries', 'meta'], 'readwrite');
    const activities = tx.objectStore('activities');
    const entries = tx.objectStore('entries');
    const meta = tx.objectStore('meta');
    const revision = (await meta.get('revision')) ?? 0;
    if (revision !== expectedRevision) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new RevisionConflictError();
    }
    await Promise.all([activities.clear(), entries.clear()]);
    for (const activity of snapshot.activities) activities.put(activity);
    for (const entry of snapshot.entries) entries.put(entry);
    const nextRevision = revision + 1;
    meta.put(nextRevision, 'revision');
    await tx.done;
    return nextRevision;
  }

  async function restoreIfEmpty(plan: Plan, expectedRevision: number): Promise<number> {
    const snapshot = plainPlan(plan);
    const db = await dbPromise;
    const tx = db.transaction(['activities', 'entries', 'meta'], 'readwrite');
    const activities = tx.objectStore('activities');
    const entries = tx.objectStore('entries');
    const meta = tx.objectStore('meta');
    const [revision, activityCount, entryCount] = await Promise.all([
      meta.get('revision'), activities.count(), entries.count()
    ]);
    if ((revision ?? 0) !== expectedRevision) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new RevisionConflictError();
    }
    if (activityCount || entryCount) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new Error('Przywracanie jest możliwe tylko do pustej bazy.');
    }
    for (const activity of snapshot.activities) activities.put(activity);
    for (const entry of snapshot.entries) entries.put(entry);
    const nextRevision = expectedRevision + 1;
    meta.put(nextRevision, 'revision');
    await tx.done;
    return nextRevision;
  }

  return { load, save, restoreIfEmpty, close: async () => (await dbPromise).close() };
}

const localStore = createPlanStore();
export const loadState = localStore.load;
export const savePlan = localStore.save;
export const restoreIfEmpty = localStore.restoreIfEmpty;

export function validateBackup(value: unknown): Plan {
  if (!value || typeof value !== 'object') throw new Error('Plik kopii ma nieprawidłową strukturę.');
  const doc = value as { version?: number; activities?: unknown[]; entries?: unknown[] };
  if (doc.version !== 1 || !Array.isArray(doc.activities) || !Array.isArray(doc.entries)) {
    throw new Error('Nieobsługiwana wersja lub struktura kopii.');
  }

  const activityIds = new Set<string>();
  const allIds = new Set<string>();
  const activities = doc.activities.map((value, order): Activity => {
    if (!value || typeof value !== 'object') throw new Error('Nieprawidłowe działanie w kopii.');
    const activity = value as Activity;
    if (typeof activity.id !== 'string' || !activity.id.trim() || allIds.has(activity.id) ||
        typeof activity.name !== 'string' || !activity.name.trim() ||
        typeof activity.description !== 'string' || !Number.isInteger(activity.order)) {
      throw new Error('Nieprawidłowe działanie w kopii.');
    }
    activityIds.add(activity.id);
    allIds.add(activity.id);
    return { ...activity, order };
  });

  const entries = doc.entries.map((value): Entry => {
    if (!value || typeof value !== 'object') throw new Error('Nieprawidłowy element w kopii.');
    const raw = value as Entry & { kind?: unknown };
    const kind = raw.kind === undefined ? 'task' : raw.kind;
    if (typeof raw.id !== 'string' || !raw.id.trim() || allIds.has(raw.id) ||
        typeof raw.activityId !== 'string' || !activityIds.has(raw.activityId) ||
        typeof raw.title !== 'string' || typeof raw.note !== 'string' ||
        !Number.isInteger(raw.order) || !['ready', 'later', 'done'].includes(raw.state) ||
        typeof raw.routine !== 'boolean' || typeof raw.expanded !== 'boolean' ||
        (raw.parentId !== null && (typeof raw.parentId !== 'string' || !raw.parentId.trim())) ||
        (kind !== 'task' && kind !== 'heading')) {
      throw new Error('Nieprawidłowy element w kopii.');
    }
    allIds.add(raw.id);
    return { ...raw, kind: kind as EntryKind, state: raw.state as State };
  });

  const entryIds = new Set(entries.map(entry => entry.id));
  for (const entry of entries) {
    if (entry.parentId && (!entryIds.has(entry.parentId) ||
        !entries.some(parent => parent.id === entry.parentId && parent.activityId === entry.activityId))) {
      throw new Error('Nieprawidłowy element nadrzędny.');
    }
  }
  for (const entry of entries) {
    const seen = new Set([entry.id]);
    let parentId = entry.parentId;
    while (parentId) {
      if (seen.has(parentId)) throw new Error('Kopia zawiera cykl w strukturze.');
      seen.add(parentId);
      parentId = entries.find(parent => parent.id === parentId)?.parentId ?? null;
    }
  }

  const groups: { order: number }[][] = [activities];
  for (const activityId of activityIds) {
    const parents = new Set(entries.filter(entry => entry.activityId === activityId).map(entry => entry.parentId));
    for (const parentId of parents) groups.push(entries.filter(entry => entry.activityId === activityId && entry.parentId === parentId));
  }
  for (const group of groups) {
    const orders = group.map(item => item.order).sort((a, b) => a - b);
    if (orders.some((itemOrder, index) => itemOrder !== index)) {
      throw new Error('Kopia zawiera nieciągłą kolejność elementów.');
    }
  }
  return { activities, entries };
}
