<script>
  import { onMount, onDestroy } from 'svelte'
  import { get } from 'svelte/store'
  import Toolbar from '../components/Toolbar.svelte'
  import FilePanel from '../components/FilePanel.svelte'
  import DropConfirm from '../components/DropConfirm.svelte'
  import CloseConfirm from '../components/CloseConfirm.svelte'
  import { files, activeFile, layoutMode, dirtyFiles, shouldWarnBeforeUnload } from '../lib/file-state.js'

  function onBeforeUnload(event) {
    if (!shouldWarnBeforeUnload(get(dirtyFiles))) return
    event.preventDefault()
    event.returnValue = ''
  }

  onMount(() => {
    window.addEventListener('beforeunload', onBeforeUnload)
  })

  onDestroy(() => {
    window.removeEventListener('beforeunload', onBeforeUnload)
  })
</script>

<Toolbar />
<DropConfirm />
<CloseConfirm />

<main>
  {#if $files.length === 0}
    <div class="empty-state">
      <p class="title">No files open</p>
      <p class="hint">Open one or more .vcf files to view their contacts.</p>
    </div>
  {:else if $layoutMode === 'sideBySide' && $files.length > 1}
    <div class="columns">
      {#each $files as f (f.id)}
        <div class="column">
          <FilePanel file={f} showHeader />
        </div>
      {/each}
    </div>
  {:else if $activeFile}
    <FilePanel file={$activeFile} />
  {/if}
</main>

<style>
  main {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  .columns {
    flex: 1;
    min-height: 0;
    display: flex;
    overflow-x: auto;
  }

  .column {
    flex: 1 0 320px;
    min-width: 320px;
    min-height: 0;
    border-right: 1px solid var(--border);
  }

  .column:last-child {
    border-right: none;
  }

  .empty-state {
    margin: auto;
    text-align: center;
    color: var(--text-faint);
  }

  .title {
    color: var(--text-muted);
    font-weight: 600;
    margin: 0 0 4px;
  }

  .hint {
    margin: 0;
    font-size: 13px;
  }
</style>
