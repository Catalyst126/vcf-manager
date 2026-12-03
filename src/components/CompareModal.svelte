<script>
  import { activeFileId, createFileFromContacts, files } from '../lib/file-state.js'
  import { compareForCleanup, MATCH_REASON_LABELS } from '../lib/compare.js'
  import ContactCompare from './ContactCompare.svelte'
  import { modal } from './modal.js'

  export let onClose = () => {}

  let tab = 'cleanup'
  let targetId = $activeFileId ?? $files[0]?.id ?? ''
  let selectedRefIds = []
  let includeWeak = false
  let showMatches = false
  let result = null
  let actionError = ''
  let comparison = null
  let compareError = ''
  let comparing = false
  let compareKey = ''
  let compareToken = 0

  $: targetFile = $files.find((f) => f.id === targetId) ?? $files[0] ?? null
  $: otherFiles = $files.filter((f) => f.id !== targetFile?.id)
  $: referenceFiles = otherFiles.filter((f) => selectedRefIds.includes(f.id))

  function comparisonKey(target, refs, weak) {
    if (!target || refs.length === 0) return ''
    return `${target.id}:${target.revision}|${refs.map((f) => `${f.id}:${f.revision}`).join(',')}|${weak}`
  }

  /** Comparison is expensive, so run it after the dialog paints and only
   * recompute when the file revisions or options actually change. */
  async function runComparison() {
    const key = comparisonKey(targetFile, referenceFiles, includeWeak)
    const token = ++compareToken
    if (!key) {
      comparison = null
      compareError = ''
      compareKey = ''
      comparing = false
      return
    }
    if (key === compareKey) return
    comparing = true
    compareError = ''
    comparison = null
    await new Promise((resolve) => setTimeout(resolve, 0))
    if (token !== compareToken) return
    const scan = safeComparison(targetFile, referenceFiles, includeWeak)
    if (token !== compareToken) return
    comparison = scan.result
    compareError = scan.error
    compareKey = key
    comparing = false
  }

  $: {
    targetFile
    referenceFiles
    includeWeak
    runComparison()
  }

  function safeComparison(target, refs, weak) {
    if (!target || refs.length === 0) return { result: null, error: '' }
    try {
      return { result: compareForCleanup(target, refs, { includeWeak: weak }), error: '' }
    } catch {
      return { result: null, error: 'Could not compare these files.' }
    }
  }

  function changeTarget(e) {
    targetId = e.target.value
    selectedRefIds = []
    includeWeak = false
    showMatches = false
  }

  function toggleRef(id, checked) {
    selectedRefIds = checked ? [...new Set([...selectedRefIds, id])] : selectedRefIds.filter((x) => x !== id)
    includeWeak = false
    showMatches = false
  }

  function matchLabel(contact) {
    const matches = comparison?.matchesByContactId.get(contact.id) ?? []
    return matches.map((m) => `${MATCH_REASON_LABELS[m.reason]} — ${m.fileName}`).join(' · ')
  }

  function createCleaned() {
    if (!comparison || comparison.remove.length === 0) return
    actionError = ''
    try {
      const base = targetFile.name.replace(/\.vcf$/i, '')
      const file = createFileFromContacts(`${base} (cleaned).vcf`, comparison.keep)
      result = { name: file.name, count: file.contacts.length }
    } catch {
      actionError = 'Could not create the cleaned file.'
    }
  }
</script>

<div class="backdrop" use:modal={onClose} on:click={(e) => e.target === e.currentTarget && onClose()} role="presentation">
  <div class="dialog" class:wide={tab === 'compare' && !result} role="dialog" aria-label="Compare files" aria-modal="true" tabindex="-1">
    {#if result}
      <p class="title">Done</p>
      <p class="message">Created <strong>{result.name}</strong> with {result.count} contacts.</p>
      <div class="actions">
        <button class="primary" on:click={onClose}>Close</button>
      </div>
    {:else}
      <p class="title">Compare files</p>

      <div class="tabs">
        <button aria-pressed={tab === 'cleanup'} class:active={tab === 'cleanup'} on:click={() => (tab = 'cleanup')}>
          Clean up
        </button>
        <button aria-pressed={tab === 'compare'} class:active={tab === 'compare'} on:click={() => (tab = 'compare')}>
          Compare contacts
        </button>
      </div>

      {#if $files.length < 2}
        <p class="hint">Open at least two files to compare.</p>
        <div class="actions">
          <button class="ghost" on:click={onClose}>Close</button>
        </div>
      {:else if tab === 'cleanup'}
        <p class="section-title">Clean up a file</p>

        <label class="field">
          <span class="label">File to clean</span>
          <select value={targetId} on:change={changeTarget}>
            {#each $files as f (f.id)}
              <option value={f.id}>{f.name}</option>
            {/each}
          </select>
        </label>

        <div class="field">
          <span class="label">Remove contacts that are also in</span>
          <div class="refs">
            {#each otherFiles as f (f.id)}
              <label class="ref">
                <input
                  type="checkbox"
                  checked={selectedRefIds.includes(f.id)}
                  on:change={(e) => toggleRef(f.id, e.target.checked)}
                />
                <span>{f.name}</span>
              </label>
            {/each}
          </div>
        </div>

        {#if !referenceFiles.length}
          <p class="hint">Choose at least one file to compare against.</p>
        {:else if comparing}
          <p class="hint">Comparing files…</p>
        {:else if !comparison}
          <p class="error" role="alert">{compareError || 'Could not compare these files.'}</p>
        {:else}
          <p class="summary">
            <strong>{comparison.keep.length}</strong> will be kept.
            <strong>{comparison.remove.length}</strong> will be removed.
          </p>

          {#if comparison.weakRemoveCount > 0}
            <label class="weak">
              <input type="checkbox" bind:checked={includeWeak} />
              Also remove {comparison.weakRemoveCount} contacts that match by name only (less certain)
            </label>
          {/if}

          {#if comparison.remove.length > 0}
            <button class="link" on:click={() => (showMatches = !showMatches)}>
              {showMatches ? 'Hide' : 'Show'} the {comparison.remove.length} contacts that will be removed
            </button>
            {#if showMatches}
              <ul class="matches">
                {#each comparison.remove as c (c.id)}
                  <li>
                    <span class="match-name">{c.fn}</span>
                    <span class="match-reason">{matchLabel(c)}</span>
                  </li>
                {/each}
              </ul>
            {/if}
          {:else}
            <p class="hint">No matching contacts found.</p>
          {/if}
        {/if}

        {#if actionError}
          <p class="error" role="alert">{actionError}</p>
        {/if}

        <div class="actions">
          <button class="ghost" on:click={onClose}>Cancel</button>
          <button class="primary" on:click={createCleaned} disabled={comparing || !comparison || comparison.remove.length === 0}>
            Create cleaned file
          </button>
        </div>
      {:else}
        <ContactCompare />
      {/if}
    {/if}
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
    width: 560px;
    max-width: calc(100vw - 40px);
    max-height: calc(100vh - 60px);
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .dialog.wide {
    width: 780px;
  }

  .tabs {
    display: flex;
    gap: 16px;
    border-bottom: 1px solid var(--border);
    margin-top: -4px;
  }

  .tabs button {
    background: none;
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    padding: 6px 2px;
    margin-bottom: -1px;
    color: var(--text-faint);
    font-size: 12.5px;
  }

  .tabs button:hover {
    color: var(--text);
  }

  .tabs button.active {
    color: var(--text);
    border-bottom-color: var(--accent);
  }

  .title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    color: var(--text);
  }

  .section-title {
    margin: 0;
    font-size: 12px;
    color: var(--text-faint);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .message {
    margin: 0;
    font-size: 13.5px;
    color: var(--text);
    line-height: 1.5;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 5px;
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

  .refs {
    display: flex;
    flex-direction: column;
    gap: 4px;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 8px 10px;
  }

  .ref {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    color: var(--text);
    cursor: pointer;
  }

  .ref input {
    accent-color: var(--accent);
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
    margin: 0;
    font-size: 12.5px;
    color: var(--warn);
  }

  .weak {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    font-size: 12.5px;
    color: var(--text-muted);
    cursor: pointer;
  }

  .weak input {
    margin-top: 2px;
    accent-color: var(--accent);
    flex-shrink: 0;
  }

  .link {
    background: none;
    border: none;
    color: var(--accent);
    font-size: 12.5px;
    padding: 0;
    text-align: left;
    align-self: flex-start;
  }

  .link:hover {
    color: var(--accent-strong);
    text-decoration: underline;
  }

  .matches {
    list-style: none;
    margin: 0;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    max-height: 180px;
    overflow-y: auto;
    background: var(--panel);
  }

  .matches li {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--border-soft);
    font-size: 12.5px;
  }

  .matches li:last-child {
    border-bottom: none;
  }

  .match-name {
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .match-reason {
    color: var(--text-faint);
    flex-shrink: 0;
    font-size: 11.5px;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 2px;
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
    opacity: 0.45;
    cursor: not-allowed;
  }
</style>
