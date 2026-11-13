<script>
  import { files, pendingClose, cancelClose, confirmClose } from '../lib/file-state.js'
  import { exportOpenFile, downloadExportPlan } from '../lib/export-file.js'
  import ExportCheckModal from './ExportCheckModal.svelte'

  let pendingPlan = null

  function onKeydown(e) {
    if (e.key === 'Escape') cancelClose()
  }

  function exportFirst() {
    const file = $files.find((f) => f.id === $pendingClose.fileId)
    if (!file) return cancelClose()
    pendingPlan = null
    const started = exportOpenFile(file, '3.0', {
      onDifferences: (plan) => {
        pendingPlan = plan
      },
    })
    if (started) confirmClose()
  }

  function downloadAnyway() {
    const plan = pendingPlan
    pendingPlan = null
    if (plan) downloadExportPlan(plan)
    confirmClose()
  }
</script>

<svelte:window on:keydown={onKeydown} />

{#if $pendingClose}
  <div class="backdrop" on:click={(e) => e.target === e.currentTarget && cancelClose()} role="presentation">
    <div class="dialog" role="dialog" aria-label="Unsaved changes" aria-modal="true" tabindex="-1">
      <p class="msg">File <em>{$pendingClose.fileName}</em> has unsaved changes.</p>
      <div class="actions">
        <button class="ghost" on:click={cancelClose}>Cancel</button>
        <button class="secondary" on:click={confirmClose}>Close without saving</button>
        <button class="primary" on:click={exportFirst}>Export first</button>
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

  .secondary {
    background: var(--panel-alt);
    color: var(--text);
  }

  .primary {
    background: var(--accent);
    color: #201405;
    border-color: var(--accent);
    font-weight: 600;
  }

  .primary:hover {
    background: var(--accent-strong);
  }
</style>
