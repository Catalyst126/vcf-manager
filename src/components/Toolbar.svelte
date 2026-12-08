<script>
  import { files, activeFileId, layoutMode, loadFiles, requestCloseFile, setActiveFile, createNewFile, dirtyFiles, MAX_RECOMMENDED_FILES, undo, redo } from '../lib/file-state.js'
  import { historyInfo, historyShortcut } from '../lib/history.js'
  import { runAnalysis } from '../lib/analysis.js'
  import Settings from './Settings.svelte'
  import CompareModal from './CompareModal.svelte'
  import { hasOpenModal } from './modal.js'

  let fileInput
  let settingsBtn
  let settingsOpen = false
  let compareOpen = false
  let historyMessage = ''
  let historyMessageTimer
  let loadError = ''
  let loading = false

  $: if ($files.length < 2 && compareOpen) compareOpen = false

  async function onPick(e) {
    const input = e.target
    if (loading || !input.files?.length) return
    loadError = ''
    loading = true
    try {
      await loadFiles(input.files, (bytes) => runAnalysis('inspectVcardBytes', [bytes], [bytes]), (error) => {
        loadError = [loadError, error].filter(Boolean).join(' ')
      })
    } catch {
      loadError = 'Could not open the file. It may be unreadable or too large.'
    } finally {
      loading = false
      input.value = ''
    }
  }

  function showHistoryMessage(text) {
    historyMessage = text
    clearTimeout(historyMessageTimer)
    historyMessageTimer = setTimeout(() => (historyMessage = ''), 2500)
  }

  function runUndo() {
    const step = undo()
    if (step) showHistoryMessage(`Undone: ${step.label}`)
  }

  function runRedo() {
    const step = redo()
    if (step) showHistoryMessage(`Redone: ${step.label}`)
  }

  function onKeydown(event) {
    if (hasOpenModal()) return
    const action = historyShortcut({
      key: event.key,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      tagName: event.target?.tagName,
      isContentEditable: event.target?.isContentEditable,
    })
    if (!action) return
    event.preventDefault()
    if (action === 'undo') runUndo()
    else runRedo()
  }

  $: undoTitle = $historyInfo.undoLabel
    ? `Undo ${$historyInfo.undoLabel} (Ctrl+Z)`
    : 'Nothing to undo (Ctrl+Z)'
  $: redoTitle = $historyInfo.redoLabel
    ? `Redo ${$historyInfo.redoLabel} (Ctrl+Y)`
    : 'Nothing to redo (Ctrl+Y)'
</script>

<svelte:window on:keydown={onKeydown} />

<div class="toolbar">
  <div class="brand">
    <span class="mark">◆</span>
    <span class="name">vCard Manager</span>
  </div>

  <div class="chips">
    {#each $files as f (f.id)}
      <div class="chip" class:active={$layoutMode === 'tabs' && f.id === $activeFileId}>
        <button
          class="chip-main"
          on:click={() => setActiveFile(f.id)}
          title={f.name}
          aria-current={$layoutMode === 'tabs' && f.id === $activeFileId ? 'page' : undefined}
        >
          <span class="chip-name">{f.name}</span>
          {#if $dirtyFiles.has(f.id)}
            <span class="dirty-dot" title="Unsaved changes" role="img" aria-label="Unsaved changes"></span>
          {/if}
          <span class="chip-count">{f.contacts.length}</span>
        </button>
        <button class="chip-close" on:click={() => requestCloseFile(f.id)} aria-label={`Close ${f.name}`}>×</button>
      </div>
    {/each}
  </div>

  {#if $files.length > 1}
    <div class="layout-toggle" role="group" aria-label="Panel layout">
      <button
        class:active={$layoutMode === 'tabs'}
        aria-pressed={$layoutMode === 'tabs'}
        on:click={() => layoutMode.set('tabs')}
      >
        Tabs
      </button>
      <button
        class:active={$layoutMode === 'sideBySide'}
        aria-pressed={$layoutMode === 'sideBySide'}
        on:click={() => layoutMode.set('sideBySide')}
      >
        Side-by-side
      </button>
    </div>
  {/if}

  {#if $files.length > 1}
    <button class="compare-btn" on:click={() => (compareOpen = true)}>Compare</button>
  {/if}

  {#if $files.length > MAX_RECOMMENDED_FILES}
    <span class="many-files-hint" title="Nothing breaks past this — it just isn't the tuned case">
      {$files.length} files open
    </span>
  {/if}

  <button class="new-btn" on:click={createNewFile}>New file</button>
  <button class="open-btn primary" disabled={loading} on:click={() => fileInput.click()}>
    {loading ? 'Opening files…' : 'Open .vcf file(s)'}
  </button>
  <input
    bind:this={fileInput}
    type="file"
    accept=".vcf,text/vcard,text/x-vcard"
    multiple
    hidden
    on:change={onPick}
  />

  <div class="history-buttons" role="group" aria-label="History">
    <button
      class="history-btn"
      disabled={!$historyInfo.canUndo}
      title={undoTitle}
      aria-label={undoTitle}
      on:click={runUndo}
    >
      ↶ Undo
    </button>
    <button
      class="history-btn"
      disabled={!$historyInfo.canRedo}
      title={redoTitle}
      aria-label={redoTitle}
      on:click={runRedo}
    >
      ↷ Redo
    </button>
  </div>

  {#if historyMessage}
    <span class="history-message" role="status">{historyMessage}</span>
  {/if}

  {#if loadError}
    <span class="load-error" role="alert">{loadError}</span>
  {/if}

  <div class="settings-anchor">
    <button
      class="icon-btn"
      class:active={settingsOpen}
      on:click={() => (settingsOpen = !settingsOpen)}
      aria-label="Settings"
      aria-haspopup="dialog"
      aria-expanded={settingsOpen}
    >
      ⚙
    </button>
    {#if settingsOpen}
      <Settings onClose={() => (settingsOpen = false)} />
    {/if}
  </div>

  {#if compareOpen}
    <CompareModal onClose={() => (compareOpen = false)} />
  {/if}
</div>

<style>
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    position: relative;
    align-items: center;
    gap: 12px;
    padding: 10px 16px;
    background: var(--gradient-toolbar);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 600;
    color: var(--text);
    flex-shrink: 0;
  }

  .mark {
    color: var(--accent-strong);
    font-size: 12px;
  }

  .chips {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    flex: 1 1 100px;
    min-width: 0;
  }

  .chip {
    display: flex;
    align-items: center;
    gap: 6px;
    background: var(--panel-alt);
    border: 1px solid var(--border);
    color: var(--text-muted);
    border-radius: var(--radius);
    padding: 5px 6px 5px 10px;
    white-space: nowrap;
    max-width: 220px;
  }

  .chip.active {
    color: var(--text);
    border-color: var(--accent);
    background: var(--gradient-chip);
  }

  .chip-main {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    background: none;
    border: none;
    color: inherit;
    padding: 0;
    text-align: left;
  }

  .chip-name {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .chip-count {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--text-faint);
    background: var(--panel);
    border-radius: 10px;
    padding: 1px 6px;
  }

  .dirty-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--warning);
    flex-shrink: 0;
  }

  .chip-close {
    background: none;
    border: none;
    color: var(--text-on-chip);
    padding: 0 2px;
    border-radius: 3px;
    line-height: 1;
  }

  .chip-close:hover {
    color: var(--danger-text-on-chip);
  }

  .layout-toggle {
    display: flex;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    overflow: hidden;
    flex-shrink: 0;
  }

  .layout-toggle button {
    background: var(--panel-alt);
    color: var(--text-muted);
    border: none;
    padding: 7px 12px;
    font-size: 12.5px;
  }

  .layout-toggle button + button {
    border-left: 1px solid var(--border);
  }

  .layout-toggle button.active {
    background: var(--accent-soft);
    color: var(--text);
  }

  .layout-toggle button:hover:not(.active) {
    color: var(--text);
    background: var(--row-selected-hover);
  }

  .many-files-hint {
    flex-shrink: 0;
    font-size: 11px;
    color: var(--text-muted);
    font-family: var(--font-mono);
  }

  .compare-btn {
    flex-shrink: 0;
    background: var(--panel-alt);
    border: 1px solid var(--border);
    color: var(--text);
    font-weight: 600;
    padding: 8px 14px;
    border-radius: var(--radius);
  }

  .compare-btn:hover {
    border-color: var(--accent);
    background: var(--row-selected-hover);
  }

  .new-btn {
    flex-shrink: 0;
    background: var(--panel-alt);
    border: 1px solid var(--border);
    color: var(--text);
    font-weight: 600;
    padding: 8px 14px;
    border-radius: var(--radius);
  }

  .new-btn:hover {
    border-color: var(--accent);
    background: var(--row-selected-hover);
  }

  .open-btn {
    flex-shrink: 0;
    border: none;
    font-weight: 600;
    padding: 8px 14px;
    border-radius: var(--radius);
  }

  .settings-anchor {
    position: relative;
    flex-shrink: 0;
  }

  @media (max-width: 76rem) {
    .settings-anchor {
      position: static;
    }
  }

  .history-buttons {
    display: flex;
    flex-shrink: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    overflow: hidden;
  }

  .history-btn {
    background: var(--panel-alt);
    color: var(--text-muted);
    border: none;
    padding: 7px 12px;
    font-size: 12.5px;
    font-weight: 600;
  }

  .history-btn + .history-btn {
    border-left: 1px solid var(--border);
  }

  .history-btn:hover:not(:disabled) {
    color: var(--text);
    border-color: var(--accent);
    background: var(--row-selected-hover);
  }

  .history-btn:disabled {
    color: var(--disabled-text);
    background: var(--disabled-surface);
  }

  .history-message {
    flex-shrink: 0;
    max-width: 260px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
    color: var(--text-muted);
    background: var(--accent-soft);
    border-radius: var(--radius);
    padding: 6px 10px;
  }

  .load-error {
    flex-shrink: 0;
    max-width: 260px;
    font-size: 12px;
    color: var(--danger-text);
    background: var(--danger-soft);
    border-radius: var(--radius);
    padding: 6px 10px;
  }

  .icon-btn {
    width: 32px;
    height: 32px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--panel-alt);
    border: 1px solid var(--border);
    color: var(--text-muted);
    border-radius: var(--radius);
    font-size: 14px;
  }

  .icon-btn:hover,
  .icon-btn.active {
    color: var(--text);
    border-color: var(--accent);
    background: var(--row-selected-hover);
  }

  .chip:not(.active):hover {
    background: var(--row-selected-hover);
  }

  .chip.active:hover {
    border-color: var(--accent-strong);
  }

  .toolbar :focus-visible {
    outline-color: var(--accent-strong);
  }

  .chips button:focus-visible,
  .layout-toggle button:focus-visible,
  .history-btn:focus-visible {
    outline-offset: -2px;
  }

  .compare-btn:active,
  .new-btn:active,
  .icon-btn:active,
  .layout-toggle button:active:not(.active),
  .history-btn:active:not(:disabled) {
    background: var(--input);
  }
</style>
