<script>
  import { diffContacts } from '../lib/compare.js'

  export let a = null
  export let b = null
  export let labelA = 'File A'
  export let labelB = 'File B'

  $: rows = diffContacts(a, b)
</script>

<div class="diff">
  <table>
    <thead>
      <tr>
        <th class="field-col" scope="col">Field</th>
        <th scope="col">{labelA}</th>
        <th scope="col">{labelB}</th>
      </tr>
    </thead>
    <tbody>
      {#each rows as row (row.label)}
        <tr class:differs={!row.same}>
          <th class="field-col" scope="row">{row.label}</th>
          <td class:missing={!row.a}>
            {#if row.a}{row.a}{:else}—{/if}
          </td>
          <td class:missing={!row.b}>
            {#if row.b}{row.b}{:else}—{/if}
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>

<style>
  .diff {
    margin: 0 10px 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    overflow: hidden;
    background: var(--panel);
  }

  table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    font-size: 12px;
    line-height: 1.45;
  }

  th,
  td {
    text-align: left;
    vertical-align: top;
    padding: 5px 8px;
    border-bottom: 1px solid var(--border-soft);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  tbody tr:last-child th,
  tbody tr:last-child td {
    border-bottom: none;
  }

  thead th {
    color: var(--text-faint);
    font-weight: 600;
    font-size: 10.5px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    background: var(--panel);
    white-space: normal;
  }

  .field-col {
    width: 108px;
    color: var(--text-faint);
    font-weight: normal;
  }

  td {
    color: var(--text-muted);
  }

  tr.differs td,
  tr.differs th.field-col {
    background: var(--warning-soft);
    color: var(--text);
  }

  tr.differs th.field-col {
    box-shadow: inset 2px 0 0 var(--warning);
  }

  tbody td.missing {
    color: var(--text-faint);
    background: var(--missing);
  }
</style>
