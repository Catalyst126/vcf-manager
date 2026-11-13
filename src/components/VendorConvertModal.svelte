<script>
  import {
    defaultVendorConversionRuleIds,
    formatVendorConvertApplyLabel,
    resolveVendorConvertScope,
    scanConversions,
  } from '../lib/vendor-convert.js'

  export let fileContacts = []
  export let selectedContacts = []
  export let onApply = () => {}
  export let onCancel = () => {}

  let scope = selectedContacts.length > 0 ? 'selected' : 'all'
  let selectedRules = defaultVendorConversionRuleIds()
  let removeOriginals = false

  $: targets = resolveVendorConvertScope(scope, fileContacts, selectedContacts)
  $: scan = scanConversions(targets, selectedRules)
  $: canApply = scan.total > 0

  function toggleRule(id, checked) {
    if (checked) {
      if (!selectedRules.includes(id)) selectedRules = [...selectedRules, id]
    } else {
      selectedRules = selectedRules.filter((ruleId) => ruleId !== id)
    }
  }

  function apply() {
    if (!canApply) return
    onApply({
      contactIds: scope === 'all' ? null : targets.map((contact) => contact.id),
      ruleIds: [...selectedRules],
      removeOriginals,
    })
  }

  function onKeydown(e) {
    if (e.key === 'Escape') onCancel()
  }
</script>

<svelte:window on:keydown={onKeydown} />

<div class="backdrop" on:click={(e) => e.target === e.currentTarget && onCancel()} role="presentation">
  <div class="dialog" role="dialog" aria-label="Convert vendor fields" aria-modal="true" tabindex="-1">
    <p class="title">Convert vendor fields</p>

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

    <div class="rules">
      {#each scan.rules as rule (rule.id)}
        <label class="rule">
          <input
            type="checkbox"
            checked={selectedRules.includes(rule.id)}
            on:change={(e) => toggleRule(rule.id, e.currentTarget.checked)}
          />
          <span class="rule-body">
            <span class="rule-line">
              <span class="rule-title">{rule.title}</span>
              <span class="rule-count">
                {rule.count} change{rule.count === 1 ? '' : 's'} · {rule.contacts}
                contact{rule.contacts === 1 ? '' : 's'}
              </span>
            </span>
            <span class="rule-description">{rule.description}</span>
            {#if rule.needs40}
              <span class="rule-note">Written only in vCard 4.0 export.</span>
            {/if}
          </span>
        </label>
      {/each}
    </div>

    <label class="check">
      <input type="checkbox" bind:checked={removeOriginals} />
      Remove the vendor line after conversion
    </label>

    <p class="summary">
      {scan.total} change{scan.total === 1 ? '' : 's'} in {scan.contacts}
      contact{scan.contacts === 1 ? '' : 's'} in this scope.
    </p>

    {#if scan.preview.length > 0}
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
            {#each scan.preview as row, index (index)}
              <tr>
                <td class="name" title={row.contactName}>{row.contactName}</td>
                <td class="field">{row.before}</td>
                <td class="field after">{row.after}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if scan.total > scan.preview.length}
        <p class="more">Showing the first {scan.preview.length} of {scan.total} changes.</p>
      {/if}
    {:else}
      <p class="empty">No vendor fields would change with these options.</p>
    {/if}

    {#if scan.skipped.length > 0}
      <div class="skipped">
        <p class="section-title">Skipped</p>
        {#each scan.skipped as group (group.reason)}
          <div class="skip-group">
            <span class="skip-reason">{group.reason} ({group.count})</span>
            <span class="skip-examples">
              {#each group.examples as example}
                <span class="skip-example">{example || '(empty)'}</span>
              {/each}
            </span>
          </div>
        {/each}
      </div>
    {/if}

    {#if scan.noEquivalent.length > 0}
      <div class="no-equivalent">
        <p class="section-title">No standard equivalent (left unchanged)</p>
        {#each scan.noEquivalent as entry (entry.vendor + '|' + entry.property)}
          <div class="equivalent-row">
            <span class="field-name">{entry.property}</span>
            <span class="field-meta">
              {entry.lines} line{entry.lines === 1 ? '' : 's'} · {entry.contacts}
              contact{entry.contacts === 1 ? '' : 's'} · {entry.vendor}
            </span>
          </div>
        {/each}
      </div>
    {/if}

    <p class="device-note">The result is not tested on any device.</p>

    <div class="actions">
      <button class="ghost" on:click={onCancel}>Cancel</button>
      <button class="primary" disabled={!canApply} on:click={apply}>
        {formatVendorConvertApplyLabel(scan.total, scan.contacts)}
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
    width: 820px;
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
  .rule input {
    accent-color: var(--accent);
    flex-shrink: 0;
  }

  .rules {
    display: flex;
    flex-direction: column;
    gap: 6px;
    overflow-y: auto;
    border-top: 1px solid var(--border);
    border-bottom: 1px solid var(--border);
    padding: 6px 0;
  }

  .rule {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 4px 2px;
    cursor: pointer;
  }

  .rule-body {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .rule-line {
    display: flex;
    align-items: baseline;
    gap: 8px;
    flex-wrap: wrap;
  }

  .rule-title {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text);
  }

  .rule-count,
  .rule-description,
  .rule-note,
  .field-meta {
    font-size: 11.5px;
    color: var(--text-faint);
  }

  .rule-description {
    color: var(--text-muted);
  }

  .rule-note {
    color: var(--warn);
  }

  .summary,
  .more,
  .empty,
  .section-title,
  .skip-reason,
  .skip-example,
  .device-note {
    margin: 0;
    font-size: 11.5px;
  }

  .summary,
  .more,
  .empty,
  .device-note {
    color: var(--text-faint);
  }

  .table-wrap {
    overflow: auto;
    max-height: 240px;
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
    max-width: 170px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-muted);
  }

  .field {
    font-family: var(--font-mono);
    color: var(--text);
    overflow-wrap: anywhere;
  }

  .after {
    color: var(--accent);
  }

  .skipped,
  .no-equivalent {
    display: flex;
    flex-direction: column;
    gap: 3px;
    overflow-y: auto;
    max-height: 120px;
  }

  .section-title {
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

  .equivalent-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: baseline;
  }

  .field-name {
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--text);
    overflow-wrap: anywhere;
  }

  .device-note {
    color: var(--warn);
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
