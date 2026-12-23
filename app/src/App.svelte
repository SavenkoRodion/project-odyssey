<script lang="ts">
  import { onMount } from 'svelte';
  import OutlineNode from './OutlineNode.svelte';
  import { addEntry, descendants, emptyPlan, moveEntry, removeEntry, uid, type Activity, type Entry, type Plan } from './model';
  import { loadPlan, restoreIfEmpty, savePlan, validateBackup } from './storage';

  let plan = $state<Plan>(emptyPlan());
  let selected = $state('');
  let ready = $state(false);
  let busy = $state(false);
  let error = $state('');
  let message = $state('');
  let newName = $state('');
  let activityEditing = $state(false);
  let editName = $state('');
  let editDescription = $state('');
  let backupAt = $state('');

  onMount(async () => {
    try { plan = await loadPlan(); selected = plan.activities[0]?.id ?? ''; }
    catch (e) { error = `Nie udało się odczytać lokalnej bazy: ${String(e)}`; }
    finally { ready = true; }
  });
  const active = $derived(plan.activities.find((a) => a.id === selected));
  const roots = $derived(plan.entries.filter((e) => e.activityId === selected && !e.parentId).sort((a,b) => a.order-b.order));
  function destinationsFor(entry: Entry) {
    const forbidden = new Set([entry.id, ...descendants(plan.entries, entry.id).map(e => e.id)]);
    return plan.activities.flatMap(activity => [
      { key: `${activity.id}|root`, label: `${activity.name} / Plan główny` },
      ...plan.entries.filter(e => e.activityId === activity.id && !forbidden.has(e.id)).map(e => ({ key: `${activity.id}|${e.id}`, label: `${activity.name} / ${e.title || 'Nowy element'}` }))
    ]);
  }
  async function commit(next: Plan) {
    error = ''; busy = true;
    try { await savePlan(next); plan = next; }
    catch (e) { error = `Nie udało się zapisać zmian. Dane w bazie nie zostały potwierdzone: ${String(e)}`; }
    finally { busy = false; }
  }
  async function createActivity() {
    const name = newName.trim(); if (!name) return;
    const activity: Activity = { id: uid(), name, description: '', order: plan.activities.length };
    const next = { ...plan, activities: [...plan.activities.map(a => ({ ...a })), activity] };
    await commit(next); selected = activity.id; newName = '';
  }
  async function changeActivity(changes: Partial<Activity>) {
    if (!active) return; await commit({ ...plan, activities: plan.activities.map(a => a.id === active.id ? { ...a, ...changes } : a) });
  }
  function add(parentId: string | null) {
    if (!selected) return;
    const next = addEntry(plan, selected, parentId, 'Nowy element');
    void commit(next);
  }
  async function changeEntry(entry: Entry) {
    await commit({ ...plan, entries: plan.entries.map(e => e.id === entry.id ? entry : e) });
  }
  async function deleteEntry(entry: Entry) {
    const count = 1 + descendants(plan.entries, entry.id).length;
    if (!confirm(`Usunąć ten element i jego ${count - 1} elementów podrzędnych? Łącznie zostanie usuniętych ${count} elementów.`)) return;
    await commit(removeEntry(plan, entry.id));
  }
  async function deleteActivity() {
    if (!active) return;
    const count = plan.entries.filter(e => e.activityId === active.id).length;
    if (!confirm(`Usunąć działanie „${active.name}” wraz z ${count} elementami?`)) return;
    const activities = plan.activities.filter(a => a.id !== active.id).map((a, order) => ({ ...a, order }));
    const next = { activities, entries: plan.entries.filter(e => e.activityId !== active.id) };
    await commit(next); selected = next.activities[0]?.id ?? '';
  }
  async function reorder(entry: Entry, direction: number) {
    const siblings = plan.entries.filter(e => e.activityId === entry.activityId && e.parentId === entry.parentId).sort((a,b) => a.order-b.order);
    const index = siblings.findIndex(e => e.id === entry.id); const target = index + direction;
    if (target < 0 || target >= siblings.length) return;
    [siblings[index], siblings[target]] = [siblings[target], siblings[index]];
    const ordered = new Map(siblings.map((e, i) => [e.id, i]));
    await commit({ ...plan, entries: plan.entries.map(e => ordered.has(e.id) ? { ...e, order: ordered.get(e.id)! } : e) });
  }
  async function relocate(entry: Entry, parentId: string | null, activityId: string) {
    try { await commit(moveEntry(plan, entry.id, activityId, parentId)); }
    catch (e) { error = String(e); }
  }
  async function handleRelocate(entry: Entry, key: string) {
    if (!key) return;
    const [activityId, parentKey] = key.split('|');
    await relocate(entry, parentKey === 'root' ? null : parentKey, activityId);
  }
  async function exportBackup() {
    const blob = new Blob([JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), activities: plan.activities, entries: plan.entries }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `odyssey-kopia-${new Date().toISOString().slice(0,10)}.json`; document.body.append(a); a.click(); a.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    backupAt = new Date().toLocaleString('pl-PL'); message = 'Przygotowano plik kopii do pobrania.';
  }
  async function importBackup(event: Event) {
    const input = event.currentTarget as HTMLInputElement; const file = input.files?.[0]; if (!file) return;
    try {
      const parsed = validateBackup(JSON.parse(await file.text()));
      await restoreIfEmpty(parsed); plan = parsed; selected = parsed.activities[0]?.id ?? ''; message = 'Kopia została przywrócona.';
    } catch (e) { error = `Nie przywrócono kopii: ${String(e)}`; }
    finally { input.value = ''; }
  }
</script>

<svelte:head><title>{active ? `${active.name} — Odyssey` : 'Odyssey — Twój plan'}</title></svelte:head>

<main>
  <header class="topbar">
    <a class="brand" href="/" aria-label="Odyssey — strona główna"><span class="brand-icon">o</span><span>odyssey</span></a>
    <div class="top-actions">
      <button onclick={exportBackup} disabled={!ready || busy}>Pobierz kopię</button>
      <label class="import-button">Przywróć kopię<input type="file" accept="application/json,.json" onchange={importBackup} /></label>
    </div>
  </header>
  <section class="layout">
    <aside class="sidebar">
      <div class="side-heading"><span>Twoje działania</span><span class="count">{plan.activities.length}</span></div>
      {#each plan.activities as activity (activity.id)}
        <button class={`activity-choice ${selected === activity.id ? 'chosen' : ''}`} onclick={() => { selected = activity.id; activityEditing = false; }}>
          <span class="activity-dot"></span><span class="activity-label">{activity.name}</span><span class="chevron">›</span>
        </button>
      {/each}
      <form class="new-activity" onsubmit={(e) => { e.preventDefault(); void createActivity(); }}>
        <input bind:value={newName} aria-label="Nazwa nowego działania" placeholder="Nowe działanie…" />
        <button aria-label="Dodaj działanie" disabled={!newName.trim()}>＋</button>
      </form>
      <div class="privacy-note"><span>◉</span> Twoje plany pozostają na tym urządzeniu.</div>
    </aside>
    <section class="content">
      {#if !ready}
        <div class="empty-state"><span class="empty-symbol">◌</span><h2>Otwieram Twój plan…</h2></div>
      {:else if active}
        <div class="content-head">
          <div class="eyebrow">MÓJ PLAN <span>/</span> {String(active.order + 1).padStart(2, '0')}</div>
          {#if activityEditing}
            <input class="activity-name-edit" bind:value={editName} aria-label="Nazwa działania" />
            <textarea class="description-edit" bind:value={editDescription} aria-label="Opis działania" placeholder="Krótki opis (opcjonalnie)"></textarea>
            <div class="activity-actions"><button class="primary" onclick={async () => { await changeActivity({ name: editName.trim() || active.name, description: editDescription }); activityEditing = false; }}>Zapisz</button><button onclick={() => activityEditing = false}>Anuluj</button></div>
          {:else}
            <div class="title-line"><h1>{active.name}</h1><button class="edit-button" onclick={() => { editName = active.name; editDescription = active.description; activityEditing = true; }}>Edytuj</button></div>
            {#if active.description}<p class="description">{active.description}</p>{:else}<p class="description muted">Ten plan czeka na Twój pierwszy krok.</p>{/if}
          {/if}
          <div class="outline-toolbar"><span>PLAN DZIAŁANIA <span class="line"></span></span><button onclick={() => add(null)}>＋ Dodaj element</button></div>
        </div>
        <div class="outline">
          {#if roots.length}
            {#each roots as entry (entry.id)}
              <OutlineNode entry={entry} allEntries={plan.entries} destinations={destinationsFor(entry)} onChange={changeEntry} onAdd={add} onDelete={deleteEntry} onMove={(item, dir) => void reorder(item, dir)} onRelocate={handleRelocate} />
            {/each}
          {:else}
            <div class="empty-outline"><div class="empty-symbol">✳</div><h2>Każdy plan zaczyna się od jednego kroku.</h2><p>Dodaj pierwszy element, a potem rozbuduj go według potrzeb.</p><button class="primary" onclick={() => add(null)}>＋ Dodaj pierwszy element</button></div>
          {/if}
        </div>
        {#if active}
          <details class="more-actions"><summary>Ustawienia działania</summary><div class="activity-actions"><button onclick={() => { editName = active.name; editDescription = active.description; activityEditing = true; }}>Zmień nazwę lub opis</button><button class="danger" onclick={deleteActivity}>Usuń działanie</button></div></details>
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
