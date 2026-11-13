<script>
  import { summarizeExportDifferences } from '../lib/export-check.js'

  export let differences = []
  export let onDownload = () => {}
  export let onCancel = () => {}

  $: summary = summarizeExportDifferences(differences)

  function onKeydown(event) {
    if (event.key === 'Escape') onCancel()
  }
</script>

<svelte:window on:keydown={onKeydown} />

<div class="backdrop" on:click={(e) => e.target === e.currentTarget && onCancel()} role="presentation">
  <div class="dialog" role="dialog" aria-label="Export check" aria-modal="true" tabindex="-1">
    <p class="title">{summary.title}</p>
    <p class="hint">
      The re-parsed download does not match the contacts it came from. Downloading anyway may lose or change data.
    </p>

    {#if summary.rows.length > 0}
      <div class="difference-list">
        <table>
          <thead>
            <tr>
              <th>Field</th>
              <th>Expected</th>
              <th>Export</th>
            </tr>
          </thead>
          <tbody>
            {#each summary.rows as row, index (index)}
              <tr>
                <td class="label">{row.label}</td>
                <td>{row.expected}</td>
                <td>{row.actual}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if summary.hidden > 0}
        <p class="more">Showing {summary.rows.length} of {summary.total}; {summary.hidden} more not shown.</p>
      {/if}
    {:else}
      <p class="more">No details available.</p>
    {/if}

    <div class="actions">
      <button class="ghost" on:click={onCancel}>Cancel</button>
      <button class="primary" on:click={onDownload}>Download anyway</button>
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
    width: min(760px, 92vw);
    max-height: 82vh;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .title {
    margin: 0;
    font-size: 13.5px;
    font-weight: 600;
    color: var(--warn);
  }

  .hint {
    margin: 0;
    color: var(--text-muted);
    font-size: 12px;
    line-height: 1.5;
  }

  .difference-list {
    overflow: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }

  table {
    border-collapse: collapse;
    width: 100%;
    font-size: 12px;
  }

  thead th {
    position: sticky;
    top: 0;
    background: var(--panel-alt);
    color: var(--text-muted);
    text-align: left;
    font-weight: 600;
    padding: 6px 8px;
    border-bottom: 1px solid var(--border);
  }

  tbody td {
    padding: 6px 8px;
    border-bottom: 1px solid var(--border);
    color: var(--text);
    vertical-align: top;
    word-break: break-word;
  }

  tbody tr:last-child td {
    border-bottom: none;
  }

  .label {
    width: 190px;
    color: var(--text-muted);
  }

  .more {
    margin: 0;
    color: var(--text-faint);
    font-size: 11.5px;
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
    background: var(--warn);
    color: #201405;
    border-color: var(--warn);
    font-weight: 600;
  }
</style>
