<script>
  import { activeFileId, files } from '../lib/file-state.js'
  import { compareTwoFiles, diffContacts, MATCH_REASON_LABELS } from '../lib/compare.js'
  import ContactDiff from './ContactDiff.svelte'

  let aId = $activeFileId ?? $files[0]?.id ?? ''
  let bId = $files.find((f) => f.id !== aId)?.id ?? ''
  let filter = ''
  let expandedKey = ''
  let comparison = null
  let pairRows = []
  let compareError = ''
  let comparing = false
  let compareKey = ''
  let compareToken = 0

  // No reactive writes here: the selects use the resolved file ids as their
  // values, so closing a file falls back safely without a reactive cycle.
  $: fileA = $files.find((f) => f.id === aId) ?? $files[0] ?? null
  $: fileB = $files.find((f) => f.id === bId && f.id !== fileA?.id) ?? $files.find((f) => f.id !== fileA?.id) ?? null

  function compareKeyFor(a, b) {
    if (!a || !b || a.id === b.id) return ''
    return `${a.id}:${a.revision}|${b.id}:${b.revision}`
  }

  /** Both the comparison and the per-pair field diffs are expensive, so run
   * them after the panel paints and cache by file revisions. */
  async function runCompare() {
    const key = compareKeyFor(fileA, fileB)
    const token = ++compareToken
    if (!key) {
      comparison = null
      pairRows = []
      compareError = ''
      compareKey = ''
      comparing = false
      return
    }
    if (key === compareKey) return
    comparing = true
    compareError = ''
    comparison = null
    pairRows = []
    await new Promise((resolve) => setTimeout(resolve, 0))
    if (token !== compareToken) return
    const scan = safeCompareTwoFiles(fileA, fileB)
    if (token !== compareToken) return
    if (scan.result) {
      pairRows = scan.result.pairs.map((pair) => ({ ...pair, diffCount: countDiffs(pair.a, pair.b) }))
    }
    comparison = scan.result
    compareError = scan.error
    compareKey = key
    comparing = false
  }

  $: {
    fileA
    fileB
    runCompare()
  }

  function safeCompareTwoFiles(a, b) {
    if (!a || !b || a.id === b.id) return { result: null, error: '' }
    try {
      return { result: compareTwoFiles(a, b), error: '' }
    } catch {
      return { result: null, error: 'Could not compare these files.' }
    }
  }

  $: q = filter.trim().toLowerCase()
  $: shownPairs = pairRows.filter(
    (pair) => hits(pair.a, q) || hits(pair.b, q) || (pair.detail ?? '').toLowerCase().includes(q)
  )
  // `q` is passed explicitly so the Svelte compiler sees it as a dependency;
  // a helper closing over `q` alone would leave these lists stale.
  $: shownOnlyA = (comparison?.onlyA ?? []).filter((contact) => hits(contact, q))
  $: shownOnlyB = (comparison?.onlyB ?? []).filter((contact) => hits(contact, q))

  function countDiffs(a, b) {
    return diffContacts(a, b).filter((row) => !row.same).length
  }

  function hits(contact, query) {
    if (!query) return true
    if (!contact) return false
    const text = [
      contact.fn,
      contact.org,
      contact.title,
      contact.nickname,
      contact.note,
      ...(contact.email ?? []).map((e) => e.value),
      ...(contact.tel ?? []).map((t) => t.value),
      ...(contact.url ?? []).map((u) => u.value),
      ...(contact.adr ?? []).map(
        (adr) => adr.display || [adr.street, adr.city, adr.region, adr.postalCode, adr.country].filter(Boolean).join(' ')
      ),
      ...(contact.custom ?? []).map((x) => `${x.key} ${x.value}`),
    ]
    return text.filter(Boolean).join(' ').toLowerCase().includes(query)
  }

  function displayName(contact) {
    if (!contact) return 'Missing contact'
    if (contact.fn) return contact.fn
    const n = contact.n ?? {}
    return [n.prefix, n.given, n.additional, n.family, n.suffix].filter(Boolean).join(' ') || 'Untitled contact'
  }

  function preview(contact) {
    return contact?.org || contact?.email?.[0]?.value || contact?.tel?.[0]?.value || ''
  }

  function changeA(e) {
    const id = e.target.value
    aId = id
    if (bId === id) bId = $files.find((f) => f.id !== id)?.id ?? ''
    filter = ''
    expandedKey = ''
  }

  function changeB(e) {
    bId = e.target.value
    filter = ''
    expandedKey = ''
  }

  function toggle(key) {
    expandedKey = expandedKey === key ? '' : key
  }
</script>

<div class="compare">
  <div class="pick">
    <label class="field">
      <span class="label">Compare</span>
      <select value={fileA?.id ?? ''} on:change={changeA}>
        {#each $files as f (f.id)}
          <option value={f.id}>{f.name}</option>
        {/each}
      </select>
    </label>
    <span class="with">with</span>
    <label class="field">
      <span class="label">Against</span>
      <select value={fileB?.id ?? ''} on:change={changeB}>
        {#each $files.filter((f) => f.id !== fileA?.id) as f (f.id)}
          <option value={f.id}>{f.name}</option>
        {/each}
      </select>
    </label>
  </div>

  {#if compareError}
    <p class="hint error" role="alert">{compareError}</p>
  {:else if comparing}
    <p class="hint">Comparing files…</p>
  {:else if !comparison}
    <p class="hint">Open two different files to compare their contacts.</p>
  {:else}
    <p class="summary">
      <strong>{comparison.pairs.length}</strong> contact{comparison.pairs.length === 1 ? '' : 's'} in both files.
      <strong>{comparison.onlyA.length}</strong> only in {fileA.name}.
      <strong>{comparison.onlyB.length}</strong> only in {fileB.name}.
    </p>
    {#if comparison.weakCount > 0}
      <p class="hint">
        {comparison.weakCount} match{comparison.weakCount === 1 ? 'es' : ''} by name only, which is less certain.
      </p>
    {/if}

    <input class="filter" type="search" bind:value={filter} placeholder="Filter compared contacts…" aria-label="Filter compared contacts" />

    <section>
      <h3>
        Matched contacts
        <span class="count">{shownPairs.length}{q ? ` of ${pairRows.length}` : ''}</span>
      </h3>
      {#if shownPairs.length === 0}
        <p class="hint">{q ? 'No matches for this filter.' : 'No matching contacts found.'}</p>
      {:else}
        <div class="list">
          {#each shownPairs as pair (pair.a.id)}
            {@const key = `pair:${pair.a.id}`}
            <div class="item">
              <button class="item-head" on:click={() => toggle(key)} aria-expanded={expandedKey === key}>
                <span class="caret">{expandedKey === key ? '▾' : '▸'}</span>
                <span class="item-name">{displayName(pair.a)}</span>
                {#if displayName(pair.a) !== displayName(pair.b)}
                  <span class="item-other">↔ {displayName(pair.b)}</span>
                {/if}
                <span class="item-meta">
                  <span class="pill" class:same={pair.diffCount === 0}>
                    {pair.diffCount === 0
                      ? 'identical'
                      : `${pair.diffCount} field${pair.diffCount === 1 ? '' : 's'} ${pair.diffCount === 1 ? 'differs' : 'differ'}`}
                  </span>
                  <span class="reason" title={pair.detail}>{MATCH_REASON_LABELS[pair.reason]}</span>
                  {#if pair.strength === 'weak'}<span class="pill weak">less certain</span>{/if}
                </span>
              </button>
              {#if expandedKey === key}
                <ContactDiff a={pair.a} b={pair.b} labelA={fileA.name} labelB={fileB.name} />
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    </section>

    <section>
      <h3>
        Only in {fileA.name}
        <span class="count">{shownOnlyA.length}{q ? ` of ${comparison.onlyA.length}` : ''}</span>
      </h3>
      {#if shownOnlyA.length === 0}
        <p class="hint">{q ? 'No matches for this filter.' : 'None.'}</p>
      {:else}
        <div class="list">
          {#each shownOnlyA as contact (contact.id)}
            {@const key = `a:${contact.id}`}
            <div class="item">
              <button class="item-head" on:click={() => toggle(key)} aria-expanded={expandedKey === key}>
                <span class="caret">{expandedKey === key ? '▾' : '▸'}</span>
                <span class="item-name">{displayName(contact)}</span>
                <span class="item-meta"><span class="reason">{preview(contact)}</span></span>
              </button>
              {#if expandedKey === key}
                <ContactDiff a={contact} b={null} labelA={fileA.name} labelB={fileB.name} />
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    </section>

    <section>
      <h3>
        Only in {fileB.name}
        <span class="count">{shownOnlyB.length}{q ? ` of ${comparison.onlyB.length}` : ''}</span>
      </h3>
      {#if shownOnlyB.length === 0}
        <p class="hint">{q ? 'No matches for this filter.' : 'None.'}</p>
      {:else}
        <div class="list">
          {#each shownOnlyB as contact (contact.id)}
            {@const key = `b:${contact.id}`}
            <div class="item">
              <button class="item-head" on:click={() => toggle(key)} aria-expanded={expandedKey === key}>
                <span class="caret">{expandedKey === key ? '▾' : '▸'}</span>
                <span class="item-name">{displayName(contact)}</span>
                <span class="item-meta"><span class="reason">{preview(contact)}</span></span>
              </button>
              {#if expandedKey === key}
                <ContactDiff a={null} b={contact} labelA={fileA.name} labelB={fileB.name} />
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    </section>
  {/if}
</div>

<style>
  .compare {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .pick {
    display: flex;
    align-items: flex-end;
    gap: 8px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    flex: 1;
    min-width: 0;
  }

  .label {
    font-size: 11px;
    color: var(--text-faint);
  }

  select {
    background: var(--panel);
    border: 1px solid var(--border);
    color: var(--text);
    border-radius: var(--radius);
    padding: 6px 8px;
    font-family: inherit;
    font-size: 13px;
    width: 100%;
  }

  .with {
    padding-bottom: 7px;
    font-size: 12px;
    color: var(--text-faint);
  }

  .summary {
    margin: 0;
    padding: 8px 10px;
    background: var(--accent-soft);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    font-size: 13px;
    color: var(--text);
  }

  .hint {
    margin: 0;
    font-size: 12px;
    color: var(--text-faint);
  }

  .error {
    color: var(--warn);
  }

  .filter {
    background: var(--panel);
    border: 1px solid var(--border);
    color: var(--text);
    border-radius: var(--radius);
    padding: 6px 8px;
    font-family: inherit;
    font-size: 13px;
    width: 100%;
  }

  section {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  h3 {
    margin: 0;
    display: flex;
    align-items: baseline;
    gap: 8px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted);
  }

  .count {
    color: var(--text-faint);
    font-weight: normal;
    font-size: 11.5px;
  }

  .list {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--panel);
    overflow: hidden;
  }

  .item + .item {
    border-top: 1px solid var(--border-soft);
  }

  .item-head {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    background: none;
    border: none;
    color: var(--text);
    text-align: left;
    padding: 7px 10px;
    font-size: 12.5px;
  }

  .item-head:hover {
    background: var(--panel-alt);
  }

  .caret {
    color: var(--text-faint);
    flex-shrink: 0;
    width: 10px;
  }

  .item-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .item-other {
    color: var(--text-muted);
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .item-meta {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .reason {
    color: var(--text-faint);
    font-size: 11.5px;
    white-space: nowrap;
  }

  .pill {
    font-size: 10.5px;
    color: var(--text-muted);
    background: var(--panel-alt);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 1px 7px;
    white-space: nowrap;
  }

  .pill.same {
    color: var(--accent);
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  .pill.weak {
    color: var(--warn);
    border-color: var(--warn);
    background: var(--warn-soft);
  }
</style>
