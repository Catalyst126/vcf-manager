<script>
  import {
    UNKNOWN_VENDOR,
    GROUP_PREFIX_ENTRY,
    scanVendorFields,
    summarizeVendorSelection,
    vendorSelectionKeys,
  } from '../lib/vendor-fields.js'

  export let fileContacts = []
  export let selectedContacts = []
  export let onApply = () => {}
  export let onCancel = () => {}

  let scope = selectedContacts.length > 0 ? 'selected' : 'all'
  let selection = new Set()
  let removePrefixes = false

  function buildRows(scanned, selected) {
    const rows = []
    for (const [vendor, props] of scanned) {
      const keys = vendorSelectionKeys(scanned, vendor)
      rows.push({
        vendor,
        keys,
        allSelected: keys.length > 0 && keys.every((key) => selected.has(key)),
        hasLabel: props.has('X-ABLABEL'),
        fields: [...props.entries()].map(([property, info]) => ({
          property,
          info,
          key: `${vendor}|${property}`,
          isGroupEntry: property === GROUP_PREFIX_ENTRY,
          selectable: property.startsWith('X-'),
          checked: property.startsWith('X-') && selected.has(`${vendor}|${property}`),
        })),
      })
    }
    return rows
  }

  $: targets = scope === 'all' ? fileContacts : selectedContacts
  $: scan = scanVendorFields(targets)
  $: rows = buildRows(scan, selection)
  $: summary = summarizeVendorSelection(targets, selection)
  $: unknownSelected = rows.some(
    (row) =>
      row.vendor === UNKNOWN_VENDOR &&
      row.fields.some((field) => field.selectable && field.checked)
  )
  $: hasPrefixes = rows.some((row) => row.fields.some((field) => field.isGroupEntry))
  $: canApply = selection.size > 0 || removePrefixes

  function toggleVendor(vendor, checked) {
    const next = new Set(selection)
    for (const key of vendorSelectionKeys(scan, vendor)) {
      if (checked) next.add(key)
      else next.delete(key)
    }
    selection = next
  }

  function toggleField(key, checked) {
    const next = new Set(selection)
    if (checked) next.add(key)
    else next.delete(key)
    selection = next
  }

  function changeScope() {
    selection = new Set()
  }

  function apply() {
    if (!canApply) return
    onApply({
      contactIds: scope === 'all' ? null : targets.map((contact) => contact.id),
      selection: [...selection],
      removePrefixes,
    })
  }

  function onKeydown(e) {
    if (e.key === 'Escape') onCancel()
  }
</script>

<svelte:window on:keydown={onKeydown} />

<div class="backdrop" on:click={(e) => e.target === e.currentTarget && onCancel()} role="presentation">
  <div class="dialog" role="dialog" aria-label="Vendor fields" aria-modal="true" tabindex="-1">
    <p class="title">Vendor fields</p>

    <div class="scopes">
      <label class="check">
        <input
          type="radio"
          bind:group={scope}
          value="selected"
          disabled={selectedContacts.length === 0}
          on:change={changeScope}
        />
        Selected contacts ({selectedContacts.length})
      </label>
      <label class="check">
        <input type="radio" bind:group={scope} value="all" on:change={changeScope} />
        All contacts in the file ({fileContacts.length})
      </label>
    </div>

    {#if rows.length === 0}
      <p class="empty">No vendor-specific fields were found in this scope.</p>
    {:else}
      <div class="vendors">
        {#each rows as row (row.vendor)}
          <section class="vendor">
            <div class="vendor-head">
              {#if row.keys.length > 0}
                <input
                  type="checkbox"
                  checked={row.allSelected}
                  on:change={(e) => toggleVendor(row.vendor, e.currentTarget.checked)}
                  aria-label={`Select all ${row.vendor} fields`}
                />
              {/if}
              <span class="vendor-name">{row.vendor}</span>
            </div>

            {#each row.fields as field (field.property)}
              {#if field.isGroupEntry}
                <div class="field prefix-field">
                  <span class="field-name">{field.property}</span>
                  <span class="field-meta">
                    {field.info.lines} line{field.info.lines === 1 ? '' : 's'} · {field.info.contacts}
                    contact{field.info.contacts === 1 ? '' : 's'}
                  </span>
                  {#if field.info.samples.length}
                    <span class="samples">
                      {#each field.info.samples as sample}
                        <span class="sample">{sample}</span>
                      {/each}
                    </span>
                  {/if}
                </div>
              {:else}
                <label class="field">
                  <input
                    type="checkbox"
                    checked={field.checked}
                    on:change={(e) => toggleField(field.key, e.currentTarget.checked)}
                  />
                  <span class="field-body">
                    <span class="field-line">
                      <span class="field-name">{field.property}</span>
                      <span class="field-meta">
                        {field.info.lines} line{field.info.lines === 1 ? '' : 's'} · {field.info.contacts}
                        contact{field.info.contacts === 1 ? '' : 's'}
                      </span>
                    </span>
                    {#if field.info.samples.length}
                      <span class="samples">
                        {#each field.info.samples as sample}
                          <span class="sample">{sample || '(empty)'}</span>
                        {/each}
                      </span>
                    {/if}
                  </span>
                </label>
              {/if}
            {/each}

            {#if row.vendor === 'Apple' && row.hasLabel}
              <p class="note">Removing labels can remove custom names such as 'Mother'.</p>
            {/if}
          </section>
        {/each}
      </div>
    {/if}

    {#if unknownSelected}
      <p class="warning">These fields may hold data that you want to keep.</p>
    {/if}

    {#if hasPrefixes}
      <label class="check prefix-check">
        <input type="checkbox" bind:checked={removePrefixes} />
        Remove unused group prefixes (item1.)
      </label>
    {/if}

    <p class="summary">
      {summary.lines} line{summary.lines === 1 ? '' : 's'} in {summary.contacts} contact{summary.contacts === 1 ? '' : 's'} will be removed.{#if removePrefixes}{' '}Unused group prefixes will also be removed.{/if}
    </p>

    <div class="actions">
      <button class="ghost" on:click={onCancel}>Cancel</button>
      <button class="primary" disabled={!canApply} on:click={apply}>Apply</button>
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
    width: 620px;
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

  .scopes {
    display: flex;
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

  .check input,
  .field input,
  .vendor-head input {
    accent-color: var(--accent);
    flex-shrink: 0;
  }

  .vendors {
    overflow-y: auto;
    min-height: 40px;
    border-top: 1px solid var(--border);
    border-bottom: 1px solid var(--border);
  }

  .vendor {
    padding: 10px 0;
    border-bottom: 1px solid var(--border);
  }

  .vendor:last-child {
    border-bottom: none;
  }

  .vendor-head {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .vendor-name {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text);
  }

  .field {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 5px 0 5px 4px;
    margin-left: 20px;
    cursor: pointer;
  }

  .prefix-field {
    margin-left: 20px;
    cursor: default;
  }

  .field-body,
  .field-line {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .field-line {
    flex-direction: row;
    align-items: baseline;
    gap: 8px;
    flex-wrap: wrap;
  }

  .field-name {
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--text);
    overflow-wrap: anywhere;
  }

  .field-meta {
    font-size: 11.5px;
    color: var(--text-faint);
    white-space: nowrap;
  }

  .samples {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  .sample {
    font-size: 11.5px;
    color: var(--text-muted);
    overflow-wrap: anywhere;
  }

  .note,
  .warning,
  .summary,
  .empty {
    margin: 0;
    font-size: 11.5px;
  }

  .note {
    color: var(--text-faint);
    margin-left: 20px;
    padding-top: 2px;
  }

  .warning {
    color: var(--warn);
  }

  .summary {
    color: var(--text-faint);
  }

  .empty {
    color: var(--text-faint);
    padding: 8px 0;
  }

  .prefix-check {
    align-items: flex-start;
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
