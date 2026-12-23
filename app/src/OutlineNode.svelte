<script lang="ts">
  import type { Entry } from './model';
  import OutlineNode from './OutlineNode.svelte';
  let { entry, allEntries, destinations, onChange, onAdd, onDelete, onMove, onRelocate, depth = 0 }: {
    entry: Entry; allEntries: Entry[]; destinations: { key: string; label: string }[]; depth?: number;
    onChange: (entry: Entry) => void; onAdd: (parentId: string) => void;
    onDelete: (entry: Entry) => void; onMove: (entry: Entry, direction: number) => void;
    onRelocate: (entry: Entry, key: string) => void;
  } = $props();
  let editing = $state(false);
  let title = $state('');
  let note = $state('');
  const save = () => { onChange({ ...entry, title: title.trim() || 'Nowy element', note }); editing = false; };
  const children = $derived(allEntries.filter((candidate) => candidate.parentId === entry.id).sort((a,b) => a.order-b.order));
</script>

<article class="outline-card" style={`--depth:${Math.min(depth, 4)}`}>
  <div class="entry-row">
    <button class="toggle" aria-label={entry.expanded ? 'Zwiń element' : 'Rozwiń element'} onclick={() => onChange({ ...entry, expanded: !entry.expanded })}>{entry.expanded ? '⌄' : '›'}</button>
    <button class={`state ${entry.state === 'done' ? 'completed' : ''}`} aria-label="Zmień stan" onclick={() => onChange({ ...entry, state: entry.state === 'ready' ? 'done' : entry.state === 'done' ? 'later' : 'ready' })}>{entry.state === 'done' ? '✓' : entry.state === 'later' ? '◷' : '○'}</button>
    {#if editing}
      <input class="title-input" bind:value={title} aria-label="Tytuł" onkeydown={(e) => e.key === 'Enter' && save()} />
      <input class="note-input" bind:value={note} aria-label="Notatka" placeholder="Notatka (opcjonalnie)" onkeydown={(e) => e.key === 'Enter' && save()} />
      <button onclick={save}>Zapisz</button>
    {:else}
      <button class="entry-title" onclick={() => { title = entry.title; note = entry.note; editing = true; }}>{entry.title || 'Nowy element'}</button>
      {#if entry.note}<span class="entry-note">{entry.note}</span>{/if}
      {#if entry.routine}<span class="tag">Rutyna</span>{/if}
    {/if}
    <div class="entry-actions">
      <button aria-label="Dodaj element podrzędny" title="Dodaj podrzędny" onclick={() => onAdd(entry.id)}>＋</button>
      <button aria-label="Oznacz jako rutynę" title="Przełącz rutynę" class={entry.routine ? 'active' : ''} onclick={() => onChange({ ...entry, routine: !entry.routine })}>↻</button>
      <button aria-label="Przesuń wyżej" title="Przesuń wyżej" onclick={() => onMove(entry, -1)}>↑</button>
      <button aria-label="Przesuń niżej" title="Przesuń niżej" onclick={() => onMove(entry, 1)}>↓</button>
      <select aria-label="Przenieś element wraz z poddrzewem" title="Przenieś" value="" onchange={(event) => onRelocate(entry, event.currentTarget.value)}>
        <option value="" disabled>↗</option>
        {#each destinations as destination (destination.key)}<option value={destination.key}>{destination.label}</option>{/each}
      </select>
      <button aria-label="Usuń element" title="Usuń" class="danger" onclick={() => onDelete(entry)}>×</button>
    </div>
  </div>
  {#if entry.expanded && children.length}
    <div class="children">
      {#each children as child (child.id)}
        <OutlineNode entry={child} allEntries={allEntries} {destinations} onChange={onChange} onAdd={onAdd} onDelete={onDelete} onMove={onMove} onRelocate={onRelocate} depth={depth + 1} />
      {/each}
    </div>
  {/if}
</article>
