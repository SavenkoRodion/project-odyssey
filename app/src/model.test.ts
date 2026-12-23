import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { addEntry, emptyPlan, moveEntry, removeEntry, type Plan } from './model';
import { loadPlan, restoreIfEmpty, validateBackup } from './storage';

function fixture(): Plan {
  const activityA = { id: 'a', name: 'Plan A', description: '', order: 0 };
  const activityB = { id: 'b', name: 'Plan B', description: '', order: 1 };
  const parent = { id: 'p', activityId: 'a', parentId: null, order: 0, title: 'Parent', note: '', state: 'done' as const, routine: true, expanded: true };
  const child = { ...parent, id: 'c', parentId: 'p', order: 0, title: 'Child', state: 'ready' as const, routine: false };
  return { activities: [activityA, activityB], entries: [parent, child] };
}

describe('outline operations', () => {
  it('adds siblings/children and keeps independent state and routine flags', () => {
    let plan = addEntry(emptyPlan(), 'a', null);
    const root = plan.entries[0];
    plan = addEntry(plan, 'a', root.id);
    expect(plan.entries[1].parentId).toBe(root.id);
    const data = fixture();
    expect(data.entries[0].state).toBe('done');
    expect(data.entries[1].state).toBe('ready');
    expect(data.entries[0].routine).toBe(true);
    expect(data.entries[1].routine).toBe(false);
  });
  it('moves an entire subtree across activities without changing IDs or content', () => {
    const before = fixture();
    const after = moveEntry(before, 'p', 'b', null);
    expect(after.entries.map(e => e.id).sort()).toEqual(['c', 'p']);
    expect(after.entries.every(e => e.activityId === 'b')).toBe(true);
    expect(after.entries.find(e => e.id === 'c')?.parentId).toBe('p');
    expect(after.entries.find(e => e.id === 'p')?.state).toBe('done');
  });
  it('keeps sibling positions contiguous after moving a subtree', () => {
    const plan = fixture();
    plan.entries.push({ ...plan.entries[0], id: 'sibling', title: 'Sibling', order: 1 });
    const result = moveEntry(plan, 'p', 'b', null);
    expect(result.entries.find(e => e.id === 'sibling')?.order).toBe(0);
    expect(result.entries.find(e => e.id === 'p')?.order).toBe(0);
  });
  it('rejects moving into its own subtree', () => {
    expect(() => moveEntry(fixture(), 'p', 'a', 'c')).toThrow(/poddrzewa/);
  });
  it('deletes a complete subtree', () => {
    expect(removeEntry(fixture(), 'p').entries).toEqual([]);
  });
  it('compacts sibling positions without mutating the original plan', () => {
    const plan = fixture();
    plan.entries.push({ ...plan.entries[0], id: 'sibling', title: 'Sibling', order: 1 });
    const result = removeEntry(plan, 'p');
    expect(result.entries.find(e => e.id === 'sibling')?.order).toBe(0);
    expect(plan.entries.find(e => e.id === 'sibling')?.order).toBe(1);
  });
});

describe('backup validation', () => {
  it('accepts versioned data while preserving IDs, order, notes and state', () => {
    const plan = fixture();
    expect(validateBackup({ version: 1, activities: plan.activities, entries: plan.entries })).toEqual(plan);
  });
  it('rejects duplicate IDs, broken parent references and cycles', () => {
    const plan = fixture();
    expect(() => validateBackup({ version: 1, activities: plan.activities, entries: [...plan.entries, plan.entries[0]] })).toThrow();
    expect(() => validateBackup({ version: 1, activities: plan.activities, entries: [{ ...plan.entries[0], parentId: 'missing' }] })).toThrow();
    const cycle = plan.entries.map(e => ({ ...e, parentId: e.id === 'p' ? 'c' : e.parentId }));
    expect(() => validateBackup({ version: 1, activities: plan.activities, entries: cycle })).toThrow(/cykl/);
    expect(() => validateBackup({ version: 1, activities: [{ ...plan.activities[0], id: '' }], entries: [] })).toThrow();
  });
  it('rejects unsupported version and non-contiguous order', () => {
    const plan = fixture();
    expect(() => validateBackup({ version: 2, activities: [], entries: [] })).toThrow(/wersja/);
    expect(() => validateBackup({ version: 1, activities: plan.activities.map(a => ({ ...a, order: a.order + 1 })), entries: plan.entries })).toThrow(/kolejność/);
  });
  it('restores atomically only into an empty database', async () => {
    const plan = fixture();
    await restoreIfEmpty(plan);
    expect(await loadPlan()).toEqual(plan);
    await expect(restoreIfEmpty({ activities: [], entries: [] })).rejects.toThrow(/pustej bazy/);
    expect(await loadPlan()).toEqual(plan);
  });
});
