<script>
  import { createEventDispatcher, onDestroy } from 'svelte'
  import { toggleSelect } from '../lib/file-state.js'
  import { getCategories } from '../lib/categories.js'
  import { getBirthday } from '../lib/media-fields.js'
  import { isPhotoLine } from '../lib/vcard-parser.js'
  import { runAnalysis } from '../lib/analysis.js'

  export let contact
  export let fileId
  export let selected = false

  const dispatch = createEventDispatcher()

  let open = false
  let showRaw = false
  let photoUrl = ''
  let photo = { kind: 'none' }
  let photoSource = []
  let photoToken = 0

  $: groups = getCategories(contact)
  $: birthday = getBirthday(contact)
  $: loadPhoto(open ? contact.unknownLines.filter(isPhotoLine) : [])

  function clearPhoto() {
    if (photoUrl) URL.revokeObjectURL(photoUrl)
    photoUrl = ''
  }

  async function loadPhoto(lines) {
    if (lines.length === photoSource.length && lines.every((line, index) => line === photoSource[index])) return
    photoSource = lines
    const token = ++photoToken
    clearPhoto()
    photo = { kind: lines.length ? 'loading' : 'none' }
    if (!lines.length) return
    try {
      const result = await runAnalysis('thumbnail', [lines])
      if (token !== photoToken) return
      photo = result
      if (result.blob) photoUrl = URL.createObjectURL(result.blob)
    } catch {
      if (token === photoToken) photo = { kind: 'invalid' }
    }
  }

  onDestroy(() => {
    photoToken += 1
    clearPhoto()
  })

</script>

<div class="row" class:open class:selected={selected} data-contact-id={contact.id}>
  <div class="row-head">
    <input
      class="select-box"
      type="checkbox"
      checked={selected}
      on:change={() => toggleSelect(fileId, contact.id)}
      aria-label={`Select ${contact.fn}`}
    />
    <button
      class="drag-handle"
      type="button"
      title="Move to another open file"
      aria-label={`Move ${contact.fn} to another file`}
      on:click={() => dispatch('movetofile', contact.id)}
    >⠿</button>
    <button class="summary" on:click={() => (open = !open)} aria-expanded={open}>
      <span class="caret">{open ? '▾' : '▸'}</span>
      <span class="fn">{contact.fn}</span>
      {#if contact.org}<span class="org">{contact.org}</span>{/if}
      {#if groups.length}
        <span class="groups">
          {#each groups as group (group)}
            <span class="badge group" title={`Group: ${group}`}>{group}</span>
          {/each}
        </span>
      {/if}
      <span class="preview">{contact.tel[0]?.value ?? contact.email[0]?.value ?? ''}</span>
      {#if contact.edited}
        <span class="badge edited" title="Modified since import">edited</span>
      {/if}
      {#if contact.sourceVersion === '2.1'}
        <span class="badge warn" title="Parsed from vCard 2.1 — some fields may be lossy">2.1</span>
      {/if}
    </button>
  </div>

  {#if open}
    <div class="details">
        <div class="grid">
          <div class="field">
            <span class="label">Name</span>
            <span class="value">
              {[contact.n.prefix, contact.n.given, contact.n.additional, contact.n.family, contact.n.suffix]
                .filter(Boolean)
                .join(' ') || '—'}
            </span>
          </div>
          {#if contact.nickname}
            <div class="field"><span class="label">Nickname</span><span class="value">{contact.nickname}</span></div>
          {/if}
          {#if contact.org}
            <div class="field"><span class="label">Org</span><span class="value">{contact.org}</span></div>
          {/if}
          {#if contact.title}
            <div class="field"><span class="label">Title</span><span class="value">{contact.title}</span></div>
          {/if}

          {#if birthday.kind === 'date'}
            <div class="field"><span class="label">Birthday</span><span class="value">{birthday.canonical}</span></div>
          {:else if birthday.kind === 'noyear'}
            <div class="field"><span class="label">Birthday</span><span class="value">{birthday.display}</span></div>
          {:else if birthday.kind === 'unusual'}
            <div class="field wide"><span class="value">{birthday.display}</span></div>
          {/if}

          {#if photo.kind === 'embedded'}
            <div class="field wide photo-field">
              <span class="label">{photo.display}</span>
              {#if photoUrl}
                <img class="thumb" src={photoUrl} alt={`Photo of ${contact.fn}`} />
              {/if}
            </div>
          {:else if photo.kind === 'link'}
            <div class="field wide"><span class="label">Photo</span><span class="value">Linked photo (not loaded)</span></div>
          {:else if photo.kind === 'invalid'}
            <div class="field wide"><span class="label">Photo</span><span class="value">Photo cannot be shown.</span></div>
          {/if}

          {#each contact.tel as t (t.id)}
            <div class="field">
              <span class="label">Tel{t.type ? ` (${t.type})` : ''}</span>
              <span class="value mono">{t.value}</span>
            </div>
          {/each}

          {#each contact.email as e (e.id)}
            <div class="field">
              <span class="label">Email{e.type ? ` (${e.type})` : ''}</span>
              <span class="value mono">{e.value}</span>
            </div>
          {/each}

          {#each contact.adr as a (a.id)}
            <div class="field">
              <span class="label">Address{a.type ? ` (${a.type})` : ''}</span>
              <span class="value">{a.display || '—'}</span>
            </div>
          {/each}

          {#each contact.url as u (u.id)}
            <div class="field">
              <span class="label">URL{u.type ? ` (${u.type})` : ''}</span>
              <span class="value mono">{u.value}</span>
            </div>
          {/each}

          {#if contact.note}
            <div class="field wide"><span class="label">Note</span><span class="value">{contact.note}</span></div>
          {/if}

          {#each contact.custom as x (x.id)}
            <div class="field wide">
              <span class="label mono">{x.key}</span>
              <span class="value mono">{x.value}</span>
            </div>
          {/each}
        </div>

        <div class="detail-actions">
          <button class="raw-toggle" on:click={() => (showRaw = !showRaw)}>
            {showRaw ? 'Hide' : 'Show'} original source{contact.edited ? ' (pre-edit)' : ''}
          </button>
          <button class="edit-btn primary" on:click={() => dispatch('edit', contact)}>Edit</button>
        </div>
        {#if showRaw}
          {#if contact.edited}
            <p class="raw-note">This is the file as originally opened — the fields above reflect your edits.</p>
          {/if}
          <pre class="raw">{contact.raw}</pre>
        {/if}
    </div>
  {/if}
</div>

<style>
  .row {
    border-bottom: 1px solid var(--border-soft);
  }

  .row-head {
    display: flex;
    align-items: stretch;
  }

  .row.selected .row-head {
    background: var(--row-selected);
  }

  .select-box {
    flex-shrink: 0;
    width: 30px;
    cursor: pointer;
  }

  .drag-handle {
    flex-shrink: 0;
    width: 22px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: none;
    border: none;
    padding: 0;
    font: inherit;
    color: var(--text-faint);
    cursor: grab;
  }

  .drag-handle:hover {
    color: var(--accent);
  }

  .summary {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    background: none;
    border: none;
    color: var(--text);
    text-align: left;
    padding: 9px 14px 9px 0;
  }

  .row-head:hover {
    background: var(--panel-alt);
  }

  .caret {
    color: var(--text-faint);
    width: 10px;
    flex-shrink: 0;
  }

  .fn {
    font-weight: 600;
    min-width: min(160px, 40%);
    max-width: 260px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .org {
    color: var(--text-muted);
    font-size: 12.5px;
    max-width: 200px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .groups {
    display: flex;
    gap: 4px;
    max-width: 260px;
    overflow: hidden;
  }

  .preview {
    color: var(--text-faint);
    font-family: var(--font-mono);
    font-size: 12.5px;
    margin-left: auto;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .badge {
    font-size: 10px;
    font-family: var(--font-mono);
    border-radius: 3px;
    padding: 1px 5px;
    flex-shrink: 0;
  }

  .badge.warn {
    color: var(--warning);
    background: var(--warning-soft);
  }

  .badge.edited {
    color: var(--accent);
    background: var(--accent-soft);
  }

  .badge.group {
    color: var(--text-muted);
    background: var(--panel-alt);
    border: 1px solid var(--border);
    max-width: 120px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .details {
    padding: 4px 14px 16px 34px;
    background: var(--panel-alt);
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: 8px 20px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  .field.wide {
    grid-column: 1 / -1;
  }

  .label {
    font-size: 11px;
    color: var(--text-faint);
  }

  .value {
    color: var(--text);
    word-break: break-word;
  }

  .mono {
    font-family: var(--font-mono);
    font-size: 13px;
  }

  .photo-field {
    gap: 6px;
  }

  .thumb {
    width: 96px;
    height: 96px;
    object-fit: cover;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--panel);
  }

  .raw-toggle {
    margin-top: 12px;
    background: none;
    border: 1px solid var(--border);
    color: var(--text-muted);
    border-radius: var(--radius);
    padding: 4px 10px;
    font-size: 12px;
  }

  .raw-toggle:hover {
    color: var(--text);
    border-color: var(--text-faint);
  }

  .detail-actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .edit-btn {
    margin-top: 12px;
    border: none;
    font-weight: 600;
    border-radius: var(--radius);
    padding: 4px 12px;
    font-size: 12px;
  }

  .raw-note {
    margin: 10px 0 0;
    color: var(--text-faint);
    font-size: 11.5px;
  }

  .raw {
    margin-top: 8px;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 10px 12px;
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--text-muted);
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 260px;
    overflow-y: auto;
  }

  .row.selected {
    border-bottom-color: var(--border-control);
  }

  .row.selected .row-head:hover {
    background: var(--row-selected-hover);
  }

  .row-head button:focus-visible {
    outline-offset: -2px;
  }

  .drag-handle:active {
    cursor: grabbing;
    color: var(--accent-strong);
  }
</style>
