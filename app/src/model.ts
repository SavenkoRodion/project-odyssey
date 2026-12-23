export type State = 'ready' | 'later' | 'done';
export type EntryKind = 'heading' | 'task';
export interface Activity { id: string; name: string; description: string; order: number }
export interface Entry {
  id: string; activityId: string; parentId: string | null; order: number;
  title: string; note: string; kind: EntryKind; state: State; routine: boolean; expanded: boolean;
}
export interface Plan { activities: Activity[]; entries: Entry[] }
export interface MoveTarget { activityId: string; parentId: string | null }
export const emptyPlan = (): Plan => ({ activities: [], entries: [] });
export const uid = () => crypto.randomUUID();

export function descendants(entries: Entry[], id: string): Entry[] {
  const found: Entry[] = [];
  const visit = (parent: string) => {
    for (const child of entries.filter((entry) => entry.parentId === parent)) {
      found.push(child); visit(child.id);
    }
  };
  visit(id);
  return found;
}

export function addEntry(plan: Plan, activityId: string, parentId: string | null, kind: EntryKind = 'task', id: string = uid()): Plan {
  if (!plan.activities.some(activity => activity.id === activityId)) throw new Error('Nie znaleziono działania.');
  if (parentId && !plan.entries.some(entry => entry.id === parentId && entry.activityId === activityId)) {
    throw new Error('Nie znaleziono elementu nadrzędnego.');
  }
  const siblings = plan.entries.filter(e => e.activityId === activityId && e.parentId === parentId);
  const entry: Entry = { id, activityId, parentId, order: siblings.length, title: '', note: '', kind, state: 'ready', routine: false, expanded: true };
  const entries = plan.entries.map(e => e.id === parentId ? { ...e, expanded: true } : e);
  return { ...plan, entries: [...entries, entry] };
}

export function updateEntry(plan: Plan, id: string, changes: Partial<Pick<Entry, 'title' | 'note' | 'kind' | 'state' | 'routine' | 'expanded'>>): Plan {
  if (!plan.entries.some(entry => entry.id === id)) throw new Error('Nie znaleziono elementu.');
  return { ...plan, entries: plan.entries.map(entry => entry.id === id ? { ...entry, ...changes } : entry) };
}

export function moveTargets(plan: Plan, id: string): MoveTarget[] {
  const forbidden = new Set([id, ...descendants(plan.entries, id).map(e => e.id)]);
  return plan.activities.flatMap(activity => [
    { activityId: activity.id, parentId: null },
    ...plan.entries
      .filter(entry => entry.activityId === activity.id && !forbidden.has(entry.id))
      .map(entry => ({ activityId: activity.id, parentId: entry.id }))
  ]);
}

export function moveEntry(plan: Plan, id: string, activityId: string, parentId: string | null, index?: number): Plan {
  const entry = plan.entries.find(e => e.id === id);
  if (!entry || (parentId === id) || (parentId && descendants(plan.entries, id).some(e => e.id === parentId))) throw new Error('Nie można przenieść elementu do jego własnego poddrzewa.');
  if (parentId && !plan.entries.some(e => e.id === parentId && e.activityId === activityId)) throw new Error('Nieprawidłowy element nadrzędny.');
  if (!plan.activities.some(a => a.id === activityId)) throw new Error('Nie znaleziono działania.');
  const moved = new Set([id, ...descendants(plan.entries, id).map(e => e.id)]);
  const remaining = plan.entries.filter(e => !moved.has(e.id)).map(e => ({ ...e }));
  const sourceSiblings = remaining.filter(e => e.activityId === entry.activityId && e.parentId === entry.parentId).sort((a,b) => a.order-b.order);
  sourceSiblings.forEach((sibling, order) => { sibling.order = order; });
  const siblings = remaining.filter(e => e.activityId === activityId && e.parentId === parentId).sort((a,b) => a.order-b.order);
  const at = Math.max(0, Math.min(index ?? siblings.length, siblings.length));
  siblings.splice(at, 0, { ...entry, activityId, parentId });
  siblings.forEach((sibling, order) => { sibling.order = order; });
  const movedEntries = plan.entries.filter(e => moved.has(e.id)).map(e => ({ ...e, activityId }));
  const movedRoot = movedEntries.find(e => e.id === id)!;
  movedRoot.parentId = parentId;
  movedRoot.order = at;
  return { ...plan, entries: [...remaining, ...movedEntries] };
}

export function removeEntry(plan: Plan, id: string): Plan {
  const entry = plan.entries.find(e => e.id === id);
  const removed = new Set([id, ...descendants(plan.entries, id).map(e => e.id)]);
  const entries = plan.entries.filter(e => !removed.has(e.id)).map(e => ({ ...e }));
  if (entry) entries.filter(e => e.activityId === entry.activityId && e.parentId === entry.parentId).sort((a,b) => a.order-b.order).forEach((e, order) => { e.order = order; });
  return { ...plan, entries };
}
