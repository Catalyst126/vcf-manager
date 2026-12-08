<script>
  import { modal } from './modal.js'

  export let count
  export let onApply = () => {}
  export let onCancel = () => {}

  const FIELDS = [
    { key: 'fn', label: 'Full name' },
    { key: 'org', label: 'Organization' },
    { key: 'title', label: 'Title' },
    { key: 'note', label: 'Note' },
  ]

  let fieldKey = 'org'
  let value = ''

  function apply() {
    onApply(fieldKey, value)
  }
</script>

<div class="backdrop" use:modal={onCancel} on:click={(e) => e.target === e.currentTarget && onCancel()} role="presentation">
  <div class="dialog" role="dialog" aria-label="Batch edit field" aria-modal="true" tabindex="-1">
    <p class="title">Set a field on {count} selected contact{count === 1 ? '' : 's'}</p>

    <label class="field">
      <span class="label">Field</span>
      <select bind:value={fieldKey}>
        {#each FIELDS as f}
          <option value={f.key}>{f.label}</option>
        {/each}
      </select>
    </label>

    <label class="field">
      <span class="label">New value</span>
      {#if fieldKey === 'note'}
        <textarea rows="3" bind:value placeholder="New note text"></textarea>
      {:else}
        <input type="text" bind:value placeholder="New value" />
      {/if}
    </label>

    <p class="warn">This overwrites the field on every selected contact — it doesn't merge with what's there now.</p>

    <div class="actions">
      <button class="ghost" on:click={onCancel}>Cancel</button>
      <button class="primary" on:click={apply}>Apply to {count}</button>
    </div>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: var(--scrim);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 50;
  }

  .dialog {
    background: var(--gradient-header) top / 100% 42px no-repeat var(--panel-raised);
    border: 1px solid var(--border-control);
    border-radius: var(--radius);
    padding: 16px 18px;
    width: 320px;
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

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .label {
    font-size: 11px;
    color: var(--text-faint);
  }

  select,
  input[type='text'],
  textarea {
    background: var(--input);
    border: 1px solid var(--border-control);
    color: var(--text);
    border-radius: var(--radius);
    padding: 6px 8px;
    font-family: inherit;
    font-size: 13px;
    width: 100%;
  }

  textarea {
    resize: vertical;
  }

  .warn {
    margin: 0;
    font-size: 11.5px;
    color: var(--warning);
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
    background: var(--panel-alt);
  }

  .primary {
    border-color: var(--border-control);
    font-weight: 600;
  }
</style>
