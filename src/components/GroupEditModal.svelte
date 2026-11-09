<script>
  import {
    categoriesEqual,
    collectGroupCounts,
    combineCategories,
    getCategories,
    normalizeCategoryNames,
  } from '../lib/categories.js'

  export let contacts = []
  export let fileContacts = []
  export let onApply = () => {}
  export let onCancel = () => {}
  export let fixedMode = null
  export let singleName = false
  export let title = 'Edit groups'

  let mode = fixedMode ?? 'add'
  let text = ''
  let selectedChips = []
  let confirming = false

  $: chips = collectGroupCounts(fileContacts)
  $: names = singleName
    ? text.trim()
      ? [text.trim()]
      : []
    : normalizeCategoryNames([...selectedChips, ...text.split(',')])
  $: activeKeys = new Set(names.map((name) => name.toLowerCase()))
  $: changes = countChanges(contacts, mode, names)
  $: applyLabel =
    mode === 'add' ? `Add to ${changes}` : mode === 'remove' ? `Remove from ${changes}` : `Replace on ${changes}`

  function countChanges(list, currentMode, currentNames) {
    return (list ?? []).filter((contact) => {
      const before = getCategories(contact)
      const after = combineCategories(before, currentMode, currentNames)
      return !categoriesEqual(before, after)
    }).length
  }

  function toggleChip(name) {
    confirming = false
    if (singleName) {
      text = text.trim().toLowerCase() === name.toLowerCase() ? '' : name
      return
    }
    const key = name.toLowerCase()
    selectedChips = selectedChips.some((chip) => chip.toLowerCase() === key)
      ? selectedChips.filter((chip) => chip.toLowerCase() !== key)
      : [...selectedChips, name]
  }

  function onKeydown(e) {
    if (e.key === 'Escape') onCancel()
  }

  function apply() {
    if (changes === 0) return
    if (!singleName && mode === 'replace' && names.length === 0 && !confirming) {
      confirming = true
      return
    }
    onApply(mode, names)
  }
</script>

<svelte:window on:keydown={onKeydown} />

<div class="backdrop" on:click={(e) => e.target === e.currentTarget && onCancel()} role="presentation">
  <div class="dialog" role="dialog" aria-label={title} aria-modal="true" tabindex="-1">
    <p class="title">{title}</p>

    {#if !fixedMode}
      <label class="field">
        <span class="label">Mode</span>
        <select
          bind:value={mode}
          on:change={() => {
            confirming = false
          }}
        >
          <option value="add">Add</option>
          <option value="remove">Remove</option>
          <option value="replace">Replace</option>
        </select>
      </label>
    {/if}

    <label class="field">
      <span class="label">{singleName ? 'Group name' : 'Group names (comma-separated)'}</span>
      <input
        type="text"
        bind:value={text}
        on:input={() => {
          confirming = false
        }}
        placeholder={singleName ? 'Group name' : 'Family, Work'}
      />
    </label>

    {#if chips.length > 0}
      <div class="field">
        <span class="label">Groups in this file</span>
        <div class="chips">
          {#each chips as chip (chip.name)}
            <button
              type="button"
              class="chip"
              class:active={activeKeys.has(chip.name.toLowerCase())}
              aria-pressed={activeKeys.has(chip.name.toLowerCase())}
              title={`${chip.count} contact${chip.count === 1 ? '' : 's'}`}
              on:click={() => toggleChip(chip.name)}
            >
              <span class="chip-name">{chip.name}</span>
              <span class="chip-count">{chip.count}</span>
            </button>
          {/each}
        </div>
      </div>
    {/if}

    <p class="summary">
      {changes === 0
        ? 'No contacts will change.'
        : `${changes} of ${contacts.length} contact${contacts.length === 1 ? '' : 's'} will change.`}
    </p>

    {#if confirming}
      <p class="warn">
        Replace with no groups will remove every group from {changes} contact{changes === 1 ? '' : 's'}. This
        cannot be undone here.
      </p>
    {/if}

    <div class="actions">
      <button class="ghost" on:click={onCancel}>Cancel</button>
      {#if confirming}
        <button class="danger" on:click={() => onApply(mode, names)}>Remove all groups</button>
      {:else}
        <button class="primary" disabled={changes === 0} on:click={apply}>{applyLabel}</button>
      {/if}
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
    width: 380px;
    max-height: calc(100vh - 40px);
    overflow-y: auto;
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
  input[type='text'] {
    background: var(--panel);
    border: 1px solid var(--border);
    color: var(--text);
    border-radius: var(--radius);
    padding: 6px 8px;
    font-family: inherit;
    font-size: 13px;
    width: 100%;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 100%;
    background: var(--panel);
    border: 1px solid var(--border);
    color: var(--text-muted);
    border-radius: 12px;
    padding: 3px 8px;
    font-size: 12px;
  }

  .chip:hover,
  .chip.active {
    color: var(--text);
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  .chip-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chip-count {
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: var(--text-faint);
  }

  .chip.active .chip-count {
    color: var(--text-muted);
  }

  .summary {
    margin: 0;
    font-size: 12.5px;
    color: var(--text);
  }

  .warn {
    margin: 0;
    font-size: 11.5px;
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

  .danger {
    background: var(--warn);
    color: #fff;
    border-color: var(--warn);
    font-weight: 600;
  }

  .danger:hover {
    background: var(--warn);
    filter: brightness(1.1);
  }
</style>
