<script lang="ts">
  import { tick } from 'svelte';
  import type { Activity, Entry, EntryKind } from './model';
  import { moveTargets } from './model';
  import OutlineNode from './OutlineNode.svelte';

  let {
    entry, allEntries, activities, focusEntryId, onFocusDone,
    onChange, onAdd, onDelete, onMove, onRelocate, depth = 0
  }: {
    entry: Entry;
    allEntries: Entry[];
    activities: Activity[];
    focusEntryId: string;
    onFocusDone: (id: string) => void;
    onChange: (id: string, changes: Partial<Pick<Entry, 'title' | 'note' | 'kind' | 'state' | 'routine' | 'expanded'>>) => Promise<boolean>;
    onAdd: (parentId: string | null, kind?: EntryKind) => Promise<string | undefined>;
    onDelete: (id: string) => Promise<void>;
    onMove: (id: string, direction: number) => Promise<void>;
    onRelocate: (id: string, parentId: string | null, activityId: string) => Promise<void>;
    depth?: number;
  } = $props();

  let editing = $state(false);
  let title = $state('');
  let note = $state('');
  let kind = $state<EntryKind>('task');
  let titleInput = $state<HTMLInputElement | undefined>(undefined);
  const children = $derived(allEntries.filter(candidate => candidate.parentId === entry.id).sort((a, b) => a.order - b.order));
  const targets = $derived(moveTargets({ activities, entries: allEntries }, entry.id));
  const targetOptions = $derived(targets.map((target, index) => {
    const activity = activities.find(item => item.id === target.activityId);
    const parent = allEntries.find(item => item.id === target.parentId);
    return { ...target, index, label: `${activity?.name ?? 'Działanie'} / ${parent?.title || 'Plan główny'}` };
  }));

  $effect(() => {
    if (focusEntryId !== entry.id) return;
    editing = true;
    title = entry.title;
    note = entry.note;
    kind = entry.kind;
    void tick().then(() => titleInput?.focus());
  });

  function beginEdit() {
    title = entry.title;
    note = entry.note;
    kind = entry.kind;
    editing = true;
  }

  async function save() {
    const saved = await onChange(entry.id, { title: title.trim(), note, kind });
    if (!saved) return;
    editing = false;
    onFocusDone(entry.id);
  }

  async function change(changes: Partial<Pick<Entry, 'title' | 'note' | 'kind' | 'state' | 'routine' | 'expanded'>>) {
    await onChange(entry.id, changes);
  }

  function relocate(event: Event) {
    const select = event.currentTarget as HTMLSelectElement;
    const target = targets[Number(select.value)];
    select.value = '';
    if (target) void onRelocate(entry.id, target.parentId, target.activityId);
  }
</script>

<article class={`outline-card ${entry.kind}`} style={`--depth:${Math.min(depth, 4)}`}>
  <div class="entry-row">
    {#if children.length}
      <button class="toggle" aria-label={entry.expanded ? 'Zwiń element' : 'Rozwiń element'} onclick={() => change({ expanded: !entry.expanded })}>{entry.expanded ? '⌄' : '›'}</button>
    {:else}
      <span class="toggle-spacer"></span>
    {/if}
    {#if entry.kind === 'task'}
      <button class={`state ${entry.state === 'done' ? 'completed' : ''}`} aria-label="Zmień stan" onclick={() => change({ state: entry.state === 'ready' ? 'done' : entry.state === 'done' ? 'later' : 'ready' })}>{entry.state === 'done' ? '✓' : entry.state === 'later' ? '◷' : '○'}</button>
    {:else}
      <span class="heading-mark" aria-hidden="true">§</span>
    {/if}
    {#if editing}
      <div class="entry-editor">
        <input bind:this={titleInput} class="title-input" bind:value={title} aria-label="Tytuł" placeholder="Napisz tytuł…" onkeydown={(event) => event.key === 'Enter' && save()} />
        <input class="note-input" bind:value={note} aria-label="Notatka" placeholder="Notatka (opcjonalnie)" onkeydown={(event) => event.key === 'Enter' && save()} />
        <select bind:value={kind} aria-label="Rodzaj elementu"><option value="task">Zadanie</option><option value="heading">Nagłówek</option></select>
        <button class="save-entry" onclick={save}>Zapisz</button>
      </div>
    {:else}
      <button class="entry-title" onclick={beginEdit}>{entry.title || 'Dodaj tytuł…'}</button>
      {#if entry.note}<span class="entry-note">{entry.note}</span>{/if}
      {#if entry.kind === 'heading'}<span class="tag heading-tag">Nagłówek</span>{/if}
      {#if entry.routine}<span class="tag">Rutyna</span>{/if}
    {/if}
    {#if !editing}
      <div class="entry-actions">
        <button aria-label="Dodaj zadanie podrzędne" title="Dodaj podrzędne" onclick={() => onAdd(entry.id, 'task')}>＋<span class="action-hint">Pod</span></button>
        <button aria-label="Dodaj element obok" title="Dodaj obok" onclick={() => onAdd(entry.parentId, entry.kind)}>↳<span class="action-hint">Obok</span></button>
        <details class="entry-menu">
          <summary aria-label="Więcej opcji elementu">•••</summary>
          <div class="menu-panel">
            <button onclick={() => onAdd(entry.id, 'heading')}>Dodaj nagłówek podrzędny</button>
            <button onclick={() => onAdd(entry.parentId, 'heading')}>Dodaj nagłówek obok</button>
            <button onclick={() => change({ routine: !entry.routine })}>{entry.routine ? 'Usuń oznaczenie rutyny' : 'Oznacz jako rutynę'}</button>
            <button onclick={() => onMove(entry.id, -1)}>Przesuń wyżej</button>
            <button onclick={() => onMove(entry.id, 1)}>Przesuń niżej</button>
            <label class="move-choice">Przenieś do
              <select aria-label="Przenieś cały podplan" value="" onchange={relocate}>
                <option value="" disabled>Wybierz miejsce…</option>
                {#each targetOptions as target (`${target.activityId}:${target.parentId ?? 'root'}`)}
                  <option value={target.index}>{target.label}</option>
                {/each}
              </select>
            </label>
            <button class="danger" onclick={() => onDelete(entry.id)}>Usuń element</button>
          </div>
        </details>
      </div>
    {/if}
  </div>
  {#if entry.expanded && children.length}
    <div class="children">
      {#each children as child (child.id)}
        <OutlineNode entry={child} allEntries={allEntries} {activities} {focusEntryId} {onFocusDone} {onChange} {onAdd} {onDelete} {onMove} {onRelocate} depth={depth + 1} />
      {/each}
    </div>
  {/if}
</article>
