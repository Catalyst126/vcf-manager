<script>
  import { pendingDrop, resolveDrop } from '../lib/file-state.js'

  function onKeydown(e) {
    if (e.key === 'Escape') resolveDrop(null)
  }
</script>

<svelte:window on:keydown={onKeydown} />

{#if $pendingDrop}
  <div class="backdrop" on:click={(e) => e.target === e.currentTarget && resolveDrop(null)} role="presentation">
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
