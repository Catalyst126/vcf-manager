<script>
  import { countMediaRemovals } from '../lib/media-fields.js'

  export let fileContacts = []
  export let selectedContacts = []
  export let onApply = () => {}
  export let onCancel = () => {}

  let photos = false
  let birthdays = false
  let scope = selectedContacts.length > 0 ? 'selected' : 'all'

  $: targets = scope === 'all' ? fileContacts : selectedContacts
  $: count = countMediaRemovals(targets, { photos, birthdays })

  function onKeydown(e) {
    if (e.key === 'Escape') onCancel()
  }

  function apply() {
    if (count === 0) return
    onApply({ contactIds: targets.map((contact) => contact.id), photos, birthdays })
  }
</script>

<svelte:window on:keydown={onKeydown} />

<div class="backdrop" on:click={(e) => e.target === e.currentTarget && onCancel()} role="presentation">
  <div class="dialog" role="dialog" aria-label="Remove photos or birthdays" aria-modal="true" tabindex="-1">
    <p class="title">Remove photos or birthdays</p>

    <div class="checks">
      <label class="check"><input type="checkbox" bind:checked={photos} /> Photos</label>
      <label class="check"><input type="checkbox" bind:checked={birthdays} /> Birthdays</label>
    </div>

    <div class="scopes">
      <label class="check">
        <input type="radio" bind:group={scope} value="selected" />
        Selected contacts ({selectedContacts.length})
      </label>
      <label class="check">
        <input type="radio" bind:group={scope} value="all" />
        All contacts in the file ({fileContacts.length})
      </label>
    </div>

    <p class="summary">
      {count === 0
        ? 'No contacts will change.'
        : `${count} contact${count === 1 ? '' : 's'} will change.`}
    </p>

    <div class="actions">
      <button class="ghost" on:click={onCancel}>Cancel</button>
      <button class="primary" disabled={count === 0} on:click={apply}>Remove from {count}</button>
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
    width: 330px;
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

  .checks,
  .scopes {
    display: flex;
    flex-direction: column;
    gap: 6px;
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
  }

  .summary {
    margin: 0;
    font-size: 11.5px;
    color: var(--text-faint);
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
