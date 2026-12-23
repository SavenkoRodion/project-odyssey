<script lang="ts">
  import { onMount } from 'svelte';
  import OutlineNode from './OutlineNode.svelte';
  import { addEntry, descendants, emptyPlan, moveEntry, removeEntry, uid, updateEntry, type Activity, type Entry, type EntryKind, type Plan } from './model';
  import { createSerialQueue } from './serialQueue';
  import { loadState, restoreIfEmpty, savePlan, validateBackup } from './storage';

  let plan = $state<Plan>(emptyPlan());
  let committedPlan = emptyPlan();
  let revision = 0;
  let loadStatus = $state<'loading' | 'loaded' | 'failed'>('loading');
  let selected = $state('');
  let pendingWrites = $state(0);
  let error = $state('');
  let message = $state('');
  let newName = $state('');
  let activityEditing = $state(false);
  let editName = $state('');
  let editDescription = $state('');
  let backupAt = $state('');
  let focusEntryId = $state('');
  const runSerial = createSerialQueue();

  onMount(async () => {
    try {
      const loaded = await loadState();
      committedPlan = loaded.plan;
      plan = loaded.plan;
      revision = loaded.revision;
      selected = loaded.plan.activities[0]?.id ?? '';
      loadStatus = 'loaded';
    }
    catch (e) { error = `Nie udało się odczytać lokalnej bazy: ${String(e)}`; }
    finally { if (loadStatus !== 'loaded') loadStatus = 'failed'; }
  });
  const active = $derived(plan.activities.find((a) => a.id === selected));
  const roots = $derived(plan.entries.filter((e) => e.activityId === selected && !e.parentId).sort((a,b) => a.order-b.order));
  const ready = $derived(loadStatus === 'loaded');
  const busy = $derived(pendingWrites > 0);

  function serialize<T>(operation: () => Promise<T>): Promise<T | undefined> {
    pendingWrites += 1;
    error = '';
    return runSerial(operation).catch((cause) => {
      error = cause instanceof Error ? cause.message : `Wystąpił błąd zapisu: ${String(cause)}`;
      return undefined;
    }).finally(() => { pendingWrites -= 1; });
  }

  async function commit(update: (latest: Plan) => Plan | undefined | Promise<Plan | undefined>): Promise<boolean> {
    const saved = await serialize(async () => {
      if (loadStatus !== 'loaded') throw new Error('Dane nie zostały wczytane. Odśwież aplikację przed edycją.');
      const next = await update(committedPlan);
      if (!next) return false;
      revision = await savePlan(next, revision);
      committedPlan = next;
      plan = next;
      return true;
    });
    return saved ?? false;
  }
  async function createActivity(): Promise<void> {
    const name = newName.trim(); if (!name) return;
    const activity: Activity = { id: uid(), name, description: '', order: plan.activities.length };
    const saved = await commit(latest => ({
      ...latest,
      activities: [...latest.activities.map(a => ({ ...a })), { ...activity, order: latest.activities.length }]
    }));
    if (saved) { selected = activity.id; newName = ''; }
  }
  async function changeActivity(id: string, changes: Partial<Activity>): Promise<boolean> {
    return commit(latest => {
      if (!latest.activities.some(activity => activity.id === id)) throw new Error('To działanie już nie istnieje. Odśwież aplikację.');
      return { ...latest, activities: latest.activities.map(activity => activity.id === id ? { ...activity, ...changes } : activity) };
    });
  }
  async function add(parentId: string | null, kind: EntryKind = 'task', activityId = selected): Promise<string | undefined> {
    if (!activityId) return;
    const id = uid();
    const saved = await commit(latest => addEntry(latest, activityId, parentId, kind, id));
    if (!saved) return;
    focusEntryId = id;
    return id;
  }
  async function changeEntry(id: string, changes: Partial<Pick<Entry, 'title' | 'note' | 'kind' | 'state' | 'routine' | 'expanded'>>): Promise<boolean> {
    return commit(latest => {
      try { return updateEntry(latest, id, changes); }
      catch { throw new Error('Ten element już nie istnieje. Odśwież aplikację.'); }
    });
  }
  async function deleteEntry(entryId: string): Promise<void> {
    await commit(latest => {
      const count = 1 + descendants(latest.entries, entryId).length;
      if (!latest.entries.some(entry => entry.id === entryId) ||
          !confirm(`Usunąć ten element i jego ${count - 1} elementów podrzędnych? Łącznie zostanie usuniętych ${count} elementów.`)) return;
      return removeEntry(latest, entryId);
    });
  }
  async function deleteActivity(activityId: string): Promise<void> {
    const deleted = await commit(latest => {
      const activity = latest.activities.find(candidate => candidate.id === activityId);
      if (!activity) return;
      const count = latest.entries.filter(entry => entry.activityId === activityId).length;
      if (!confirm(`Usunąć działanie „${activity.name}” wraz z ${count} elementami?`)) return;
      return {
        activities: latest.activities.filter(candidate => candidate.id !== activityId).map((candidate, order) => ({ ...candidate, order })),
        entries: latest.entries.filter(entry => entry.activityId !== activityId)
      };
    });
    if (deleted && selected === activityId) selected = committedPlan.activities[0]?.id ?? '';
  }
  async function reorder(entryId: string, direction: number): Promise<void> {
    await commit(latest => {
      const entry = latest.entries.find(candidate => candidate.id === entryId);
      if (!entry) return;
      const siblings = latest.entries.filter(candidate => candidate.activityId === entry.activityId && candidate.parentId === entry.parentId).sort((a,b) => a.order-b.order);
      const index = siblings.findIndex(candidate => candidate.id === entryId);
      const target = index + direction;
      if (target < 0 || target >= siblings.length) return;
      [siblings[index], siblings[target]] = [siblings[target], siblings[index]];
      const ordered = new Map(siblings.map((candidate, order) => [candidate.id, order]));
      return { ...latest, entries: latest.entries.map(candidate => ordered.has(candidate.id) ? { ...candidate, order: ordered.get(candidate.id)! } : candidate) };
    });
  }
  async function relocate(entryId: string, parentId: string | null, activityId: string): Promise<void> {
    await commit(latest => moveEntry(latest, entryId, activityId, parentId));
  }
  async function exportBackup() {
    await serialize(async () => {
      if (loadStatus !== 'loaded') throw new Error('Dane nie zostały wczytane. Nie można utworzyć kopii.');
      const blob = new Blob([JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), ...committedPlan }, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `odyssey-kopia-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      backupAt = new Date().toLocaleString('pl-PL');
      message = 'Przygotowano plik kopii do pobrania.';
      return true;
    });
  }
  async function importBackup(event: Event) {
    const input = event.currentTarget as HTMLInputElement; const file = input.files?.[0]; if (!file) return;
    try {
      const parsed = validateBackup(JSON.parse(await file.text()));
      const restored = await serialize(async () => {
        if (loadStatus !== 'loaded') throw new Error('Dane nie zostały wczytane. Odśwież aplikację przed przywracaniem.');
        revision = await restoreIfEmpty(parsed, revision);
        committedPlan = parsed;
        plan = parsed;
        selected = parsed.activities[0]?.id ?? '';
        message = 'Kopia została przywrócona.';
        return true;
      });
      if (!restored) return;
    }
    catch (cause) { error = cause instanceof Error ? cause.message : `Nie przywrócono kopii: ${String(cause)}`; }
    finally { input.value = ''; }
  }
</script>

<svelte:head><title>{active ? `${active.name} — Odyssey` : 'Odyssey — Twój plan'}</title></svelte:head>

<main>
  <header class="topbar">
    <a class="brand" href={import.meta.env.BASE_URL} aria-label="Odyssey — strona główna"><span class="brand-icon">o</span><span>odyssey</span></a>
    <div class="top-actions">
      <button onclick={exportBackup} disabled={!ready}>Pobierz kopię</button>
      <label class={`import-button${ready ? '' : ' disabled'}`}>Przywróć kopię<input type="file" accept="application/json,.json" onchange={importBackup} disabled={!ready} /></label>
    </div>
  </header>
  <section class="layout">
    <aside class="sidebar">
      <div class="side-heading"><span>Twoje działania</span><span class="count">{plan.activities.length}</span></div>
      {#each plan.activities as activity (activity.id)}
        <button disabled={!ready} class={`activity-choice ${selected === activity.id ? 'chosen' : ''}`} onclick={() => { selected = activity.id; activityEditing = false; }}>
          <span class="activity-dot"></span><span class="activity-label">{activity.name}</span><span class="chevron">›</span>
        </button>
      {/each}
      <form class="new-activity" onsubmit={(e) => { e.preventDefault(); void createActivity(); }}>
        <input bind:value={newName} aria-label="Nazwa nowego działania" placeholder="Nowe działanie…" disabled={!ready} />
        <button aria-label="Dodaj działanie" disabled={!newName.trim()}>＋</button>
      </form>
      <div class="privacy-note"><span>◉</span> Twoje plany pozostają na tym urządzeniu.</div>
    </aside>
    <section class="content">
      {#if loadStatus === 'loading'}
        <div class="empty-state"><span class="empty-symbol">◌</span><h2>Otwieram Twój plan…</h2></div>
      {:else if loadStatus === 'failed'}
        <div class="empty-state" role="alert"><span class="empty-symbol">!</span><h2>Nie udało się otworzyć planu.</h2><p>Nie zapisuję zmian, dopóki istniejące dane nie zostaną poprawnie wczytane.</p><button class="primary" onclick={() => location.reload()}>Spróbuj ponownie</button></div>
      {:else if active}
        <div class="content-head">
          <div class="eyebrow">MÓJ PLAN <span>/</span> {String(active.order + 1).padStart(2, '0')}</div>
          {#if activityEditing}
            <input class="activity-name-edit" bind:value={editName} aria-label="Nazwa działania" />
            <textarea class="description-edit" bind:value={editDescription} aria-label="Opis działania" placeholder="Krótki opis (opcjonalnie)"></textarea>
            <div class="activity-actions"><button class="primary" onclick={async () => { if (await changeActivity(active.id, { name: editName.trim() || active.name, description: editDescription })) activityEditing = false; }}>Zapisz</button><button onclick={() => activityEditing = false}>Anuluj</button></div>
          {:else}
            <div class="title-line"><h1>{active.name}</h1><button class="edit-button" onclick={() => { editName = active.name; editDescription = active.description; activityEditing = true; }}>Edytuj</button></div>
            {#if active.description}<p class="description">{active.description}</p>{:else}<p class="description muted">Ten plan czeka na Twój pierwszy krok.</p>{/if}
          {/if}
          <div class="outline-toolbar"><span>PLAN DZIAŁANIA <span class="line"></span></span><div class="add-root"><button onclick={() => add(null, 'task')}>＋ Zadanie</button><button onclick={() => add(null, 'heading')}>＋ Nagłówek</button></div></div>
        </div>
        <div class="outline">
          {#if roots.length}
            {#each roots as entry (entry.id)}
              <OutlineNode entry={entry} allEntries={plan.entries} activities={plan.activities} {focusEntryId} onFocusDone={(id) => { if (focusEntryId === id) focusEntryId = ''; }} onChange={changeEntry} onAdd={add} onDelete={deleteEntry} onMove={reorder} onRelocate={relocate} />
            {/each}
          {:else}
            <div class="empty-outline"><div class="empty-symbol">✳</div><h2>Każdy plan zaczyna się od jednego kroku.</h2><p>Dodaj pierwszy element, a potem rozbuduj go według potrzeb.</p><div class="add-root"><button class="primary" onclick={() => add(null, 'task')}>＋ Dodaj zadanie</button><button onclick={() => add(null, 'heading')}>＋ Dodaj nagłówek</button></div></div>
          {/if}
        </div>
        {#if active}
          <details class="more-actions"><summary>Ustawienia działania</summary><div class="activity-actions"><button onclick={() => { editName = active.name; editDescription = active.description; activityEditing = true; }}>Zmień nazwę lub opis</button><button class="danger" onclick={() => deleteActivity(active.id)}>Usuń działanie</button></div></details>
        {/if}
      {:else}
        <div class="empty-state"><span class="empty-symbol">✳</span><h2>Zacznij od działania, które ma dla Ciebie znaczenie.</h2><p>Nadaj mu nazwę, a potem rozpisz kolejne kroki.</p></div>
      {/if}
    </section>
  </section>
  <footer><span>ODYSSEY <b>·</b> TWÓJ PLAN, TWOJE TEMPO</span><span>{#if backupAt}Ostatnia kopia przygotowana: {backupAt}{:else}Dane przechowywane lokalnie{/if}</span></footer>
  {#if error}<div class="toast error-toast" role="alert">{error}<button aria-label="Zamknij komunikat" onclick={() => error = ''}>×</button></div>{/if}
  {#if message}<div class="toast" role="status">{message}<button aria-label="Zamknij komunikat" onclick={() => message = ''}>×</button></div>{/if}
</main>
