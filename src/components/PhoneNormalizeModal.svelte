<script>
  import {
    buildPhonePreview,
    countryLabel,
    filterCountries,
    findCountry,
    formatPhoneApplyLabel,
  } from '../lib/phone-normalize.js'

  export let fileContacts = []
  export let selectedContacts = []
  export let onApply = () => {}
  export let onCancel = () => {}

  let scope = selectedContacts.length > 0 ? 'selected' : 'all'
  let cleanSeparators = false
  let toInternational = false
  let countryQuery = ''
  let selectedIso = ''

  $: targets = scope === 'all' ? fileContacts : selectedContacts
  $: countryOptions = (() => {
    const list = filterCountries(countryQuery)
    if (!selectedIso || list.some((country) => country.iso === selectedIso)) return list
    const chosen = findCountry(selectedIso)
    return chosen ? [chosen, ...list] : list
  })()
  $: selectedCountry = findCountry(selectedIso)
  $: options = {
    defaultIso: selectedIso,
    cleanSeparators,
    toInternational: toInternational && !!selectedIso,
  }
  $: preview = buildPhonePreview(targets, options)
  $: canApply = preview.counts.changed > 0 && (cleanSeparators || (toInternational && !!selectedIso))

  function onCountryChange(event) {
    selectedIso = event.currentTarget.value
    if (!selectedIso) toInternational = false
  }

  function apply() {
    if (!canApply) return
    onApply({
      contactIds: scope === 'all' ? null : targets.map((contact) => contact.id),
      cleanSeparators,
      toInternational: toInternational && !!selectedIso,
      defaultIso: selectedIso,
    })
  }

  function onKeydown(e) {
    if (e.key === 'Escape') onCancel()
  }
</script>

<svelte:window on:keydown={onKeydown} />

<div class="backdrop" on:click={(e) => e.target === e.currentTarget && onCancel()} role="presentation">
  <div class="dialog" role="dialog" aria-label="Normalize phone numbers" aria-modal="true" tabindex="-1">
    <p class="title">Normalize phone numbers</p>

    <div class="scopes">
      <label class="check">
        <input
          type="radio"
          bind:group={scope}
          value="selected"
          disabled={selectedContacts.length === 0}
        />
        Selected contacts ({selectedContacts.length})
      </label>
      <label class="check">
        <input type="radio" bind:group={scope} value="all" />
        All contacts in the file ({fileContacts.length})
      </label>
    </div>

    <div class="options">
      <label class="check">
        <input type="checkbox" bind:checked={cleanSeparators} />
        Remove spaces, dashes and brackets
      </label>

      <label class="check">
        <input type="checkbox" bind:checked={toInternational} disabled={!selectedIso} />
        Write numbers with the country code (+…)
      </label>

      <div class="country-row">
        <input
          class="country-filter"
          type="search"
          placeholder="Filter countries…"
          bind:value={countryQuery}
          aria-label="Filter countries"
        />
        <select class="country-select" bind:value={selectedIso} on:change={onCountryChange} aria-label="Default country">
          <option value="">Choose a country…</option>
          {#each countryOptions as country (country.iso)}
            <option value={country.iso}>{countryLabel(country)}</option>
          {/each}
        </select>
        {#if selectedCountry && selectedCountry.trunk === null}
          <p class="note">National numbers cannot be converted for this country.</p>
        {/if}
      </div>
    </div>

    <div class="summary">
      {preview.total} phone number{preview.total === 1 ? '' : 's'} in scope ·
      {preview.counts.changed} will change in {preview.counts.contacts}
      contact{preview.counts.contacts === 1 ? '' : 's'} ·
      {preview.counts.unchanged} already in the requested form ·
      {preview.counts.skipped} skipped
    </div>

    {#if preview.rows.length > 0}
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Contact</th>
              <th>Before</th>
              <th>After</th>
            </tr>
          </thead>
          <tbody>
            {#each preview.rows as row (row.contactId + '|' + row.before)}
              <tr>
                <td class="name" title={row.contactName}>{row.contactName}</td>
                <td class="phone">{row.before}</td>
                <td class="phone after">{row.after}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if preview.counts.changed > preview.rows.length}
        <p class="more">Showing the first {preview.rows.length} of {preview.counts.changed} changes.</p>
      {/if}
    {:else}
      <p class="empty">No numbers would change with these options.</p>
    {/if}

    {#if preview.skipped.length > 0}
      <div class="skipped">
        <p class="skipped-title">Numbers left unchanged</p>
        {#each preview.skipped as group (group.reason)}
          <div class="skip-group">
            <span class="skip-reason">{group.reason} ({group.count})</span>
            <span class="skip-examples">
              {#each group.examples as example}
                <span class="skip-example">{example}</span>
              {/each}
            </span>
          </div>
        {/each}
      </div>
    {/if}

    <div class="actions">
      <button class="ghost" on:click={onCancel}>Cancel</button>
      <button class="primary" disabled={!canApply} on:click={apply}>
        {formatPhoneApplyLabel(preview.counts)}
      </button>
    </div>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.45);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 50;
  }

  .dialog {
    background: var(--panel-raised);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
    padding: 16px 18px;
    width: 760px;
    max-width: calc(100vw - 32px);
    max-height: calc(100vh - 48px);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .title {
    margin: 0;
    font-size: 13.5px;
    font-weight: 600;
    color: var(--text);
  }

  .scopes,
  .options {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .scopes {
    flex-direction: row;
    flex-wrap: wrap;
    gap: 14px;
  }

  .check {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 12.5px;
    color: var(--text);
  }

  .check input {
    accent-color: var(--accent);
    flex-shrink: 0;
  }

  .country-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding-left: 20px;
  }

  .country-filter,
  .country-select {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    color: var(--text);
    font-size: 12.5px;
    padding: 5px 7px;
  }

  .country-filter {
    width: 180px;
  }

  .country-select {
    min-width: 220px;
    max-width: 100%;
  }

  .note {
    margin: 0;
    font-size: 11.5px;
    color: var(--warn);
    flex-basis: 100%;
  }

  .summary,
  .more,
  .empty,
  .skipped-title,
  .skip-reason,
  .skip-example {
    margin: 0;
    font-size: 11.5px;
  }

  .summary,
  .more,
  .empty {
    color: var(--text-faint);
  }

  .table-wrap {
    overflow: auto;
    max-height: 260px;
    border-top: 1px solid var(--border);
    border-bottom: 1px solid var(--border);
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
  }

  th {
    position: sticky;
    top: 0;
    background: var(--panel-raised);
    text-align: left;
    font-weight: 600;
    color: var(--text-muted);
    padding: 6px 8px;
    border-bottom: 1px solid var(--border);
  }

  td {
    padding: 5px 8px;
    border-bottom: 1px solid var(--border);
    vertical-align: top;
  }

  tr:last-child td {
    border-bottom: none;
  }

  .name {
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-muted);
  }

  .phone {
    font-family: var(--font-mono);
    color: var(--text);
    overflow-wrap: anywhere;
  }

  .after {
    color: var(--accent);
  }

  .skipped {
    display: flex;
    flex-direction: column;
    gap: 3px;
    overflow-y: auto;
    max-height: 120px;
  }

  .skipped-title {
    font-weight: 600;
    color: var(--text-muted);
  }

  .skip-group {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: baseline;
  }

  .skip-reason {
    color: var(--warn);
  }

  .skip-example {
    font-family: var(--font-mono);
    color: var(--text-faint);
    background: var(--bg);
    border-radius: 3px;
    padding: 1px 4px;
    overflow-wrap: anywhere;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  button {
    border-radius: var(--radius);
    padding: 6px 12px;
    font-size: 12.5px;
    border: 1px solid var(--border);
  }

  .ghost {
    background: none;
    color: var(--text-muted);
  }

  .ghost:hover {
    color: var(--text);
  }

  .primary {
    background: var(--accent);
    color: #201405;
    border-color: var(--accent);
    font-weight: 600;
  }

  .primary:hover:not(:disabled) {
    background: var(--accent-strong);
  }

  .primary:disabled {
    color: var(--text-faint);
    cursor: not-allowed;
  }
</style>
