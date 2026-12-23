import { describe, expect, it } from 'vitest';
import { addEntry, emptyPlan, moveEntry, moveTargets, removeEntry, updateEntry, type Plan } from './model';
import { createSerialQueue } from './serialQueue';

function fixture(): Plan {
  const activities = [
    { id: 'a', name: 'Plan A', description: '', order: 0 },
    { id: 'b', name: 'Plan B', description: '', order: 1 }
  ];
  const entries = [
    { id: 'root', activityId: 'a', parentId: null, order: 0, title: 'Root', note: '', kind: 'heading' as const, state: 'done' as const, routine: true, expanded: false },
    { id: 'child', activityId: 'a', parentId: 'root', order: 0, title: 'Child', note: '', kind: 'task' as const, state: 'ready' as const, routine: false, expanded: true },
    { id: 'sibling', activityId: 'a', parentId: 'root', order: 1, title: 'Sibling', note: '', kind: 'heading' as const, state: 'ready' as const, routine: false, expanded: true },
    { id: 'grandchild', activityId: 'a', parentId: 'child', order: 0, title: 'Grandchild', note: '', kind: 'task' as const, state: 'later' as const, routine: false, expanded: true }
  ];
  return { activities, entries };
}

describe('outline operations', () => {
  it('creates a heading or task and expands a collapsed parent for the new child', () => {
    const plan = fixture();
    const next = addEntry(plan, 'a', 'root', 'task', 'new');
    expect(next.entries.find(entry => entry.id === 'root')?.expanded).toBe(true);
    expect(next.entries.find(entry => entry.id === 'new')).toMatchObject({ kind: 'task', parentId: 'root', title: '' });
    expect(addEntry(next, 'b', null, 'heading', 'new-heading').entries.at(-1)?.kind).toBe('heading');
    expect(plan.entries.find(entry => entry.id === 'root')?.expanded).toBe(false);
  });

  it('merges field patches against the latest item rather than replacing it with stale state', () => {
    const plan = fixture();
    const afterTitle = updateEntry(plan, 'child', { title: 'Updated' });
    const afterRoutine = updateEntry(afterTitle, 'child', { routine: true });
    expect(afterRoutine.entries.find(entry => entry.id === 'child')).toMatchObject({ title: 'Updated', routine: true, state: 'ready' });
  });

  it('offers nested valid move destinations while excluding the item and its descendants', () => {
    const targets = moveTargets(fixture(), 'child');
    expect(targets).toContainEqual({ activityId: 'a', parentId: 'sibling' });
    expect(targets).toContainEqual({ activityId: 'b', parentId: null });
    expect(targets.some(target => target.parentId === 'grandchild' || target.parentId === 'child')).toBe(false);
  });

  it('moves a nested subtree beneath a sibling in the same activity and compacts order', () => {
    const plan = fixture();
    const moved = moveEntry(plan, 'child', 'a', 'sibling');
    expect(moved.entries.find(entry => entry.id === 'child')).toMatchObject({ parentId: 'sibling', order: 0 });
    expect(moved.entries.find(entry => entry.id === 'grandchild')).toMatchObject({ parentId: 'child', activityId: 'a' });
    expect(moved.entries.find(entry => entry.id === 'sibling')?.order).toBe(0);
    expect(moved.entries.map(entry => entry.id).sort()).toEqual(plan.entries.map(entry => entry.id).sort());
  });

  it('moves the same nested subtree to another activity without changing IDs or states', () => {
    const moved = moveEntry(fixture(), 'child', 'b', null);
    expect(moved.entries.filter(entry => ['child', 'grandchild'].includes(entry.id)).every(entry => entry.activityId === 'b')).toBe(true);
    expect(moved.entries.find(entry => entry.id === 'grandchild')).toMatchObject({ parentId: 'child', state: 'later' });
    expect(moved.entries.map(entry => entry.id).sort()).toEqual(['child', 'grandchild', 'root', 'sibling']);
  });

  it('rejects cycles and keeps parent/child state independent', () => {
    const plan = fixture();
    expect(() => moveEntry(plan, 'child', 'a', 'grandchild')).toThrow(/poddrzewa/);
    const changed = updateEntry(plan, 'root', { state: 'ready' });
    expect(changed.entries.find(entry => entry.id === 'child')?.state).toBe('ready');
    expect(plan.entries.find(entry => entry.id === 'root')?.state).toBe('done');
  });

  it('removes a whole subtree and compacts siblings without mutating the original plan', () => {
    const plan = fixture();
    const next = removeEntry(plan, 'child');
    expect(next.entries.map(entry => entry.id)).toEqual(['root', 'sibling']);
    expect(next.entries.find(entry => entry.id === 'sibling')?.order).toBe(0);
    expect(plan.entries.find(entry => entry.id === 'sibling')?.order).toBe(1);
  });
});

describe('serialized intent handling', () => {
  it('executes quick mutations in sequence and continues after one failure', async () => {
    const run = createSerialQueue();
    const order: string[] = [];
    let value = 0;
    const first = run(async () => { order.push('first-start'); await Promise.resolve(); value += 1; order.push('first-end'); });
    const rejected = run(async () => { throw new Error('synthetic failed write'); });
    const third = run(async () => { order.push('third'); value += 2; });
    await first;
    await expect(rejected).rejects.toThrow('synthetic failed write');
    await third;
    expect(order).toEqual(['first-start', 'first-end', 'third']);
    expect(value).toBe(3);
  });
});
