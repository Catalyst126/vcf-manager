<script>
  import { files, pendingClose, cancelClose, confirmClose, confirmExported, isExportUnverified } from '../lib/file-state.js'
  import { downloadExportPlan } from '../lib/export-file.js'
  import { runAnalysis } from '../lib/analysis.js'
  import ExportCheckModal from './ExportCheckModal.svelte'
  import { modal } from './modal.js'

  let pendingPlan = null
  let exportError = ''
  let exporting = false
  $: file = $files.find((entry) => entry.id === $pendingClose?.fileId)
  $: awaitingConfirmation = isExportUnverified(file)
  $: if (!$pendingClose) {
    pendingPlan = null
    exportError = ''
  }

  async function exportFirst() {
    if (exporting || !file) return
    const request = $pendingClose
    const snapshot = file
    exportError = ''
    exporting = true
    try {
      const plan = await runAnalysis('buildFileExportPlan', [snapshot, '3.0'])
      if ($pendingClose !== request) return
      if (file?.revision !== snapshot.revision) {
        exportError = 'The file changed. Export the current version before closing.'
      } else if (plan && !plan.check.ok) pendingPlan = plan
      else if (!downloadExportPlan(plan)) exportError = 'The export could not start.'
    } catch {
      if ($pendingClose === request) exportError = 'The export could not start.'
    } finally {
      exporting = false
    }
  }

  function downloadAnyway() {
    const plan = pendingPlan
    pendingPlan = null
    try {
      if (!plan || plan.revision !== file?.revision || !downloadExportPlan(plan)) {
        exportError = 'The export could not start. Try exporting the current version.'
      }
    } catch {
      exportError = 'The export could not start.'
    }
  }

  function confirmDownloadAndClose() {
    if (!isExportUnverified(file)) return
    confirmExported(file.id)
    confirmClose()
  }
</script>

{#if $pendingClose && !pendingPlan}
  <div class="backdrop" use:modal={cancelClose} on:click={(e) => e.target === e.currentTarget && cancelClose()} role="presentation">
    <div class="dialog" role="dialog" aria-label="Unsaved changes" aria-modal="true" tabindex="-1">
      {#if awaitingConfirmation}
        <p class="msg">Check that <em>{$pendingClose.fileName}</em> is in your downloads before closing.</p>
      {:else}
        <p class="msg">File <em>{$pendingClose.fileName}</em> has unsaved changes.</p>
      {/if}
      {#if exportError}
        <p class="error" role="alert">{exportError}</p>
      {/if}
      <div class="actions">
        <button class="ghost" on:click={cancelClose}>Cancel</button>
        <button class="secondary" on:click={confirmClose}>Close without saving</button>
        {#if awaitingConfirmation}
          <button class="primary" on:click={confirmDownloadAndClose}>Downloaded. Close</button>
        {:else}
          <button class="primary" disabled={exporting} on:click={exportFirst}>
            {exporting ? 'Preparing export…' : 'Export first'}
          </button>
        {/if}
      </div>
    </div>
  </div>
{/if}

{#if pendingPlan}
  <ExportCheckModal
    differences={pendingPlan.check?.differences ?? []}
    onDownload={downloadAnyway}
    onCancel={() => (pendingPlan = null)}
  />
{/if}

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
    background: var(--gradient-warning-header) top / 100% 60px no-repeat var(--panel-raised);
    border: 1px solid var(--border-control);
    border-radius: var(--radius);
    padding: 16px 18px;
    max-width: 320px;
  }

  .msg {
    margin: 0 0 14px;
    font-size: 13.5px;
    color: var(--text);
    line-height: 1.5;
  }

  .msg em {
    color: var(--text-muted);
    font-style: normal;
    font-family: var(--font-mono);
    font-size: 12.5px;
  }

  .error {
    margin: 0 0 14px;
    color: var(--danger-text);
    font-size: 12.5px;
    line-height: 1.45;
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

  .secondary {
    background: var(--danger-soft);
    color: var(--danger-text);
  }

  .primary {
    border-color: var(--border-control);
    font-weight: 600;
  }

  .secondary:hover {
    border-color: var(--danger-text);
  }
</style>
