<script>
  import { pendingDrop, resolveDrop } from '../lib/file-state.js'
  import { modal } from './modal.js'

  function cancelDrop() {
    resolveDrop(null)
  }
</script>

{#if $pendingDrop}
  <div class="backdrop" use:modal={cancelDrop} on:click={(e) => e.target === e.currentTarget && cancelDrop()} role="presentation">
    <div class="dialog" role="dialog" aria-label="Confirm drop" aria-modal="true" tabindex="-1">
      <p class="msg">
        <strong>{$pendingDrop.contactLabel}</strong> from <em>{$pendingDrop.sourceFileName}</em> into
        <em>{$pendingDrop.targetFileName}</em>
      </p>
      <div class="actions">
        <button class="ghost" on:click={() => resolveDrop(null)}>Cancel</button>
        <button class="secondary" on:click={() => resolveDrop('move')}>Move</button>
        <button class="primary" on:click={() => resolveDrop('copy')}>Copy</button>
      </div>
    </div>
  </div>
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
    background: var(--gradient-header) top / 100% 60px no-repeat var(--panel-raised);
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
    background: var(--panel-alt);
    color: var(--text);
  }

  .primary {
    border-color: var(--border-control);
    font-weight: 600;
  }

  .secondary:hover {
    background: var(--row-selected-hover);
  }
</style>
