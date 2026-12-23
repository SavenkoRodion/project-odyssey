import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { openDB } from 'idb';
import { addEntry, type Plan } from './model';
import { createPlanStore, RevisionConflictError, validateBackup } from './storage';

const stores: ReturnType<typeof createPlanStore>[] = [];
const names: string[] = [];

function store(name = `odyssey-test-${crypto.randomUUID()}`) {
  if (!names.includes(name)) names.push(name);
  const instance = createPlanStore(name);
  stores.push(instance);
  return instance;
}

function fixture(): Plan {
  return {
    activities: [{ id: 'activity-a', name: 'Syntetyczny plan', description: 'Opis', order: 0 }],
    entries: [
      { id: 'heading', activityId: 'activity-a', parentId: null, order: 0, title: 'Część', note: 'Uwaga', kind: 'heading', state: 'done', routine: false, expanded: true },
      { id: 'task', activityId: 'activity-a', parentId: 'heading', order: 0, title: 'Zadanie', note: '', kind: 'task', state: 'later', routine: true, expanded: false }
    ]
  };
}

async function removeDatabase(name: string) {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Synthetic test database remained open.'));
  });
}

afterEach(async () => {
  await Promise.all(stores.splice(0).map(instance => instance.close()));
  await Promise.all(names.splice(0).map(removeDatabase));
});

describe('versioned local storage', () => {
  it('normalizes first-version backups and IndexedDB records without a kind to task', async () => {
    const data = fixture();
    const oldBackup = {
      version: 1,
      activities: data.activities,
      entries: data.entries.map(({ kind: _kind, ...entry }) => entry)
    };
    expect(validateBackup(oldBackup).entries.map(entry => entry.kind)).toEqual(['task', 'task']);

    const name = `odyssey-old-${crypto.randomUUID()}`;
    names.push(name);
    const oldDb = await openDB(name, 1, {
      upgrade(db) {
        db.createObjectStore('activities', { keyPath: 'id' });
        db.createObjectStore('entries', { keyPath: 'id' });
        db.createObjectStore('meta');
      }
    });
    const oldTx = oldDb.transaction(['activities', 'entries'], 'readwrite');
    oldTx.objectStore('activities').put(data.activities[0]);
    const { kind: _kind, ...oldEntry } = data.entries[0];
    oldTx.objectStore('entries').put(oldEntry);
    await oldTx.done;
    oldDb.close();

    const upgraded = store(name);
    const loaded = await upgraded.load();
    expect(loaded.revision).toBe(0);
    expect(loaded.plan.entries[0]).toMatchObject({ id: 'heading', kind: 'task' });
  });

  it('retains task and heading kinds on valid version-one backup round-trip', () => {
    const plan = fixture();
    expect(validateBackup({ version: 1, ...plan })).toEqual(plan);
  });

  it('rejects unknown kind and an entry that points at another entry as its activity', () => {
    const plan = fixture();
    expect(() => validateBackup({
      version: 1,
      activities: plan.activities,
      entries: [{ ...plan.entries[0], kind: 'milestone' }]
    })).toThrow(/element/);
    expect(() => validateBackup({
      version: 1,
      activities: plan.activities,
      entries: [
        { ...plan.entries[0], id: 'preceding-entry', parentId: null },
        { ...plan.entries[1], activityId: 'preceding-entry', parentId: null, order: 1 }
      ]
    })).toThrow(/element/);
  });

  it('rejects invalid restore data before any fake database write', async () => {
    const db = store();
    expect(() => validateBackup({
      version: 1,
      activities: fixture().activities,
      entries: [{ ...fixture().entries[0], parentId: 'missing' }]
    })).toThrow(/nadrzędny/);
    expect(await db.load()).toEqual({ plan: { activities: [], entries: [] }, revision: 0 });
  });

  it('does not mutate a populated database when an empty-only restore is attempted', async () => {
    const db = store();
    const plan = fixture();
    await db.restoreIfEmpty(plan, 0);
    await expect(db.restoreIfEmpty({ activities: [], entries: [] }, 1)).rejects.toThrow(/pustej baz/);
    expect((await db.load()).plan).toEqual(plan);
  });

  it('rejects a stale second-window write instead of replacing the latest snapshot', async () => {
    const sharedName = `odyssey-test-${crypto.randomUUID()}`;
    const firstWindow = store(sharedName);
    const secondWindow = store(sharedName);
    const firstState = await firstWindow.load();
    const secondState = await secondWindow.load();
    const newPlan = { ...firstState.plan, activities: fixture().activities };
    const revision = await firstWindow.save(newPlan, firstState.revision);
    await expect(secondWindow.save({ ...secondState.plan, activities: [{ ...fixture().activities[0], name: 'Stara zmiana' }] }, secondState.revision))
      .rejects.toBeInstanceOf(RevisionConflictError);
    expect(await secondWindow.load()).toEqual({ plan: newPlan, revision });
  });

  it('strips deep reactive proxies before IndexedDB structured cloning', async () => {
    const db = store();
    const initial = await db.load();
    const created = addEntry({ ...initial.plan, activities: fixture().activities }, 'activity-a', null, 'task', 'proxy-task');
    const reactiveLike: Plan = {
      activities: created.activities.map(value => new Proxy(value, {})),
      entries: created.entries.map(value => new Proxy(value, {}))
    };
    await db.save(reactiveLike, initial.revision);
    expect((await db.load()).plan.entries[0]).toMatchObject({ id: 'proxy-task', kind: 'task' });
  });
});
