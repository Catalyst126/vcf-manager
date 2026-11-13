<script>
  import { summarizeCheck } from '../lib/vcard-check.js'

  export let check = null
  export let fileName = ''
  export let onClose = () => {}

  $: summary = summarizeCheck(check)
  $: versionText = summary.versions.length
    ? summary.versions.map((entry) => `vCard ${entry.version}: ${entry.count}`).join(' · ')
    : 'No version lines found.'

  function onKeydown(event) {
    if (event.key === 'Escape') onClose()
  }
</script>

<svelte:window on:keydown={onKeydown} />

<div class="backdrop" on:click={(e) => e.target === e.currentTarget && onClose()} role="presentation">
  <div class="dialog" role="dialog" aria-label="Check file" aria-modal="true" tabindex="-1">
    <p class="title">Check file</p>
    <p class="file-name" title={fileName}>{fileName}</p>

    <div class="summary">
      <span>{summary.cards} card{summary.cards === 1 ? '' : 's'}</span>
      <span>{versionText}</span>
      <span>{summary.errors} error{summary.errors === 1 ? '' : 's'} · {summary.warnings} warning{summary.warnings === 1 ? '' : 's'} · {summary.information} information</span>
    </div>

    {#if summary.issues.length > 0}
      <div class="issue-list">
        <table>
          <thead>
            <tr>
              <th class="line">Line</th>
              <th class="severity">Severity</th>
              <th>Message</th>
            </tr>
          </thead>
          <tbody>
            {#each summary.issues as issue, index (index)}
              <tr>
                <td class="line">{issue.line > 0 ? issue.line : '—'}</td>
                <td class="severity {issue.severity}">{issue.severity}</td>
                <td>{issue.message}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if summary.hiddenIssues > 0}
        <p class="more">
          Showing {summary.issues.length} of {summary.totalIssues} issues; {summary.hiddenIssues} more not shown.
        </p>
      {:else}
        <p class="more">{summary.totalIssues} issue{summary.totalIssues === 1 ? '' : 's'} shown.</p>
      {/if}
    {:else}
      <p class="more">No problems found.</p>
    {/if}

    <div class="actions">
      <button class="primary" on:click={onClose}>Close</button>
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
    width: min(720px, 92vw);
    max-height: 82vh;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .title {
    margin: 0;
    font-size: 13.5px;
    font-weight: 600;
    color: var(--text);
  }

  .file-name {
    margin: 0;
    color: var(--text-muted);
    font-family: var(--font-mono);
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .summary {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 8px 10px;
    background: var(--panel-alt);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    color: var(--text);
    font-size: 12px;
    font-family: var(--font-mono);
  }

  .issue-list {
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
  }

  tbody tr:last-child td {
    border-bottom: none;
  }

  .line {
    width: 58px;
    font-family: var(--font-mono);
    color: var(--text-faint);
  }

  .severity {
    width: 90px;
    font-family: var(--font-mono);
  }

  .severity.error {
    color: var(--warn);
  }

  .severity.warning {
    color: var(--accent);
  }

  .severity.information {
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
