<script>
  import { newId } from '../lib/id.js'
  import { adrToDisplay } from '../lib/vcard-parser.js'
  import {
    getBirthday,
    setBirthday,
    removeBirthday,
    getPhotoInfo,
    setPhoto,
    removePhoto,
    detectImageType,
    getImageDimensions,
    isUploadImageType,
    isValidBirthdayValue,
    birthdayValueFromInput,
    MAX_UPLOAD_PHOTO_BYTES,
    MAX_PHOTO_PIXELS,
  } from '../lib/media-fields.js'

  export let contact
  export let onSave = () => {}
  export let onCancel = () => {}

  // Edited in place, committed only on Save. Fresh clone each time this
  // component is mounted (ContactRow mounts a new instance per edit session).
  let draft = structuredClone(contact)

  const initialBirthday = getBirthday(draft)
  let birthdayDate = initialBirthday.dateValue
  let birthdayNoYear = initialBirthday.kind === 'noyear'
  let unusualBirthday = initialBirthday.kind === 'unusual' ? initialBirthday.display : ''
  let hasBirthday = initialBirthday.kind !== 'none'
  let birthdayRemoved = false
  let birthdayError = ''

  let photoInfo = getPhotoInfo(draft)
  let hasPhoto = photoInfo.kind !== 'none'
  let photoError = ''
  let photoBusy = false

  function addTel() {
    draft.tel = [...draft.tel, { id: newId('tel'), value: '', type: '' }]
  }
  function addEmail() {
    draft.email = [...draft.email, { id: newId('email'), value: '', type: '' }]
  }
  function addUrl() {
    draft.url = [...draft.url, { id: newId('url'), value: '', type: '' }]
  }
  function addAdr() {
    draft.adr = [
      ...draft.adr,
      { id: newId('adr'), type: '', poBox: '', ext: '', street: '', city: '', region: '', postalCode: '', country: '' },
    ]
  }
  function addCustom() {
    draft.custom = [...draft.custom, { id: newId('x'), key: 'X-', value: '' }]
  }

  function remove(listKey, id) {
    draft[listKey] = draft[listKey].filter((item) => item.id !== id)
  }

  function normalizeCustomKey(key) {
    const trimmed = key.trim().toUpperCase()
    if (!trimmed) return 'X-CUSTOM'
    return trimmed.startsWith('X-') ? trimmed : `X-${trimmed}`
  }

  function applyBirthday() {
    birthdayError = ''
    if (!birthdayDate) return
    birthdayRemoved = false
    const value = birthdayValueFromInput(birthdayDate, birthdayNoYear)
    if (!isValidBirthdayValue(value)) {
      birthdayError = 'Enter a real calendar date.'
      return
    }
    draft = setBirthday(draft, value)
    unusualBirthday = ''
    hasBirthday = true
  }

  function removeBirthdayFromDraft() {
    draft = removeBirthday(draft)
    birthdayDate = ''
    birthdayNoYear = false
    unusualBirthday = ''
    hasBirthday = false
    birthdayRemoved = true
    birthdayError = ''
  }

  function removePhotoFromDraft() {
    draft = removePhoto(draft)
    photoInfo = getPhotoInfo(draft)
    hasPhoto = false
    photoError = ''
  }

  async function handlePhotoFile(event) {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    photoError = ''
    photoBusy = true
    try {
      if (file.size > MAX_UPLOAD_PHOTO_BYTES) {
        photoError = 'Photo could not be read.'
        return
      }
      // Read enough of the header to know the pixels before the browser
      // decodes the full image.
      const header = new Uint8Array(await file.slice(0, 65536).arrayBuffer())
      if (!isUploadImageType(detectImageType(header))) {
        photoError = 'Photo could not be read.'
        return
      }
      const dimensions = getImageDimensions(header)
      if (!dimensions || dimensions.width * dimensions.height > MAX_PHOTO_PIXELS) {
        photoError = 'Photo could not be read.'
        return
      }

      const scale = Math.min(1, 512 / Math.max(dimensions.width, dimensions.height))
      let width = Math.max(1, Math.round(dimensions.width * scale))
      let height = Math.max(1, Math.round(dimensions.height * scale))
      const bitmap = await createImageBitmap(file, { resizeWidth: width, resizeHeight: height })

      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) {
        bitmap.close?.()
        photoError = 'Photo could not be read.'
        return
      }
      context.fillStyle = '#fff'
      context.fillRect(0, 0, width, height)
      context.drawImage(bitmap, 0, 0, width, height)
      bitmap.close?.()

      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob((result) => (result ? resolve(result) : reject(new Error('encode failed'))), 'image/jpeg', 0.85)
      })
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const next = setPhoto(draft, bytes)
      if (next === draft) {
        photoError = 'Photo could not be read.'
        return
      }
      draft = next
      photoInfo = getPhotoInfo(draft)
      hasPhoto = true
    } catch {
      photoError = 'Photo could not be read.'
    } finally {
      photoBusy = false
    }
  }

  function save() {
    if (birthdayDate && !birthdayRemoved) {
      const value = birthdayValueFromInput(birthdayDate, birthdayNoYear)
      if (!isValidBirthdayValue(value)) {
        birthdayError = 'Enter a real calendar date.'
        return
      }
      draft = setBirthday(draft, value)
    }
    const finalized = {
      ...draft,
      fn: draft.fn.trim() || '(no name)',
      tel: draft.tel.filter((t) => t.value.trim() !== ''),
      email: draft.email.filter((e) => e.value.trim() !== ''),
      url: draft.url.filter((u) => u.value.trim() !== ''),
      adr: draft.adr
        .filter((a) => [a.poBox, a.ext, a.street, a.city, a.region, a.postalCode, a.country].some((v) => v.trim() !== ''))
        .map((a) => ({ ...a, display: adrToDisplay(a) })),
      custom: draft.custom.filter((x) => x.key.trim() !== '').map((x) => ({ ...x, key: normalizeCustomKey(x.key) })),
      edited: true,
    }
    onSave(finalized)
  }
</script>

<div class="editor">
  <div class="grid">
    <label class="field">
      <span class="label">Full name</span>
      <input type="text" bind:value={draft.fn} />
    </label>
    <label class="field">
      <span class="label">Prefix</span>
      <input type="text" bind:value={draft.n.prefix} />
    </label>
    <label class="field">
      <span class="label">Given</span>
      <input type="text" bind:value={draft.n.given} />
    </label>
    <label class="field">
      <span class="label">Additional</span>
      <input type="text" bind:value={draft.n.additional} />
    </label>
    <label class="field">
      <span class="label">Family</span>
      <input type="text" bind:value={draft.n.family} />
    </label>
    <label class="field">
      <span class="label">Suffix</span>
      <input type="text" bind:value={draft.n.suffix} />
    </label>
    <label class="field">
      <span class="label">Nickname</span>
      <input type="text" bind:value={draft.nickname} />
    </label>
    <label class="field">
      <span class="label">Org</span>
      <input type="text" bind:value={draft.org} />
    </label>
    <label class="field">
      <span class="label">Title</span>
      <input type="text" bind:value={draft.title} />
    </label>
  </div>

  <div class="section">
    <div class="section-head">
      <span class="section-title">Phone</span>
      <button class="add" on:click={addTel}>+ Add</button>
    </div>
    {#each draft.tel as t, index (t.id)}
      <div class="multi-row">
        <input class="type" type="text" placeholder="type" aria-label={`Phone type ${index + 1}`} bind:value={t.type} />
        <input class="value mono" type="text" placeholder="number" aria-label={`Phone number ${index + 1}`} bind:value={t.value} />
        <button class="remove" on:click={() => remove('tel', t.id)} aria-label={`Remove phone number ${index + 1}`}>×</button>
      </div>
    {/each}
  </div>

  <div class="section">
    <div class="section-head">
      <span class="section-title">Email</span>
      <button class="add" on:click={addEmail}>+ Add</button>
    </div>
    {#each draft.email as e, index (e.id)}
      <div class="multi-row">
        <input class="type" type="text" placeholder="type" aria-label={`Email type ${index + 1}`} bind:value={e.type} />
        <input class="value mono" type="text" placeholder="address" aria-label={`Email address ${index + 1}`} bind:value={e.value} />
        <button class="remove" on:click={() => remove('email', e.id)} aria-label={`Remove email ${index + 1}`}>×</button>
      </div>
    {/each}
  </div>

  <div class="section">
    <div class="section-head">
      <span class="section-title">Address</span>
      <button class="add" on:click={addAdr}>+ Add</button>
    </div>
    {#each draft.adr as a, index (a.id)}
      <div class="adr-block">
        <div class="adr-row">
          <input class="type" type="text" placeholder="type" aria-label={`Address type ${index + 1}`} bind:value={a.type} />
          <button class="remove" on:click={() => remove('adr', a.id)} aria-label={`Remove address ${index + 1}`}>×</button>
        </div>
        <div class="adr-grid">
          <input type="text" placeholder="Street" aria-label={`Address ${index + 1} street`} bind:value={a.street} />
          <input type="text" placeholder="City" aria-label={`Address ${index + 1} city`} bind:value={a.city} />
          <input type="text" placeholder="Region" aria-label={`Address ${index + 1} region`} bind:value={a.region} />
          <input type="text" placeholder="Postal code" aria-label={`Address ${index + 1} postal code`} bind:value={a.postalCode} />
          <input type="text" placeholder="Country" aria-label={`Address ${index + 1} country`} bind:value={a.country} />
          <input type="text" placeholder="PO box" aria-label={`Address ${index + 1} PO box`} bind:value={a.poBox} />
          <input type="text" placeholder="Extended (e.g. suite)" aria-label={`Address ${index + 1} extended`} bind:value={a.ext} />
        </div>
      </div>
    {/each}
  </div>

  <div class="section">
    <div class="section-head">
      <span class="section-title">URL</span>
      <button class="add" on:click={addUrl}>+ Add</button>
    </div>
    {#each draft.url as u, index (u.id)}
      <div class="multi-row">
        <input class="type" type="text" placeholder="type" aria-label={`URL type ${index + 1}`} bind:value={u.type} />
        <input class="value mono" type="text" placeholder="https://…" aria-label={`URL ${index + 1}`} bind:value={u.value} />
        <button class="remove" on:click={() => remove('url', u.id)} aria-label={`Remove URL ${index + 1}`}>×</button>
      </div>
    {/each}
  </div>

  <label class="field wide">
    <span class="label">Note</span>
    <textarea rows="3" bind:value={draft.note}></textarea>
  </label>

  <div class="section">
    <div class="section-head">
      <span class="section-title">Birthday</span>
      {#if hasBirthday}
        <button class="remove-text" type="button" on:click={removeBirthdayFromDraft}>Remove birthday</button>
      {/if}
    </div>
    {#if unusualBirthday}
      <p class="unusual">{unusualBirthday}</p>
    {/if}
    <div class="birthday-row">
      <input type="date" bind:value={birthdayDate} on:change={applyBirthday} aria-label="Birthday" />
      <label class="checkbox">
        <input type="checkbox" bind:checked={birthdayNoYear} on:change={applyBirthday} />
        No year
      </label>
    </div>
    {#if birthdayError}
      <p class="field-error">{birthdayError}</p>
    {/if}
  </div>

  <div class="section">
    <div class="section-head">
      <span class="section-title">Photo</span>
      {#if hasPhoto}
        <button class="remove-text" type="button" on:click={removePhotoFromDraft}>Remove photo</button>
      {/if}
    </div>
    {#if photoInfo.kind === 'embedded'}
      <p class="photo-info">{photoInfo.display}</p>
    {:else if photoInfo.kind === 'link'}
      <p class="photo-info">Linked photo (not loaded)</p>
    {:else if photoInfo.kind === 'invalid'}
      <p class="photo-info">Photo cannot be shown.</p>
    {/if}
    <input
      type="file"
      accept="image/jpeg,image/png,image/webp"
      on:change={handlePhotoFile}
      disabled={photoBusy}
      aria-label="Replace photo"
    />
    {#if photoError}
      <p class="field-error">{photoError}</p>
    {/if}
  </div>

  <div class="section">
    <div class="section-head">
      <span class="section-title">Custom fields</span>
      <button class="add" on:click={addCustom}>+ Add</button>
    </div>
    {#each draft.custom as x, index (x.id)}
      <div class="multi-row">
        <input class="type mono" type="text" placeholder="X-FIELD-NAME" aria-label={`Custom field ${index + 1} name`} bind:value={x.key} />
        <input class="value mono" type="text" placeholder="value" aria-label={`Custom field ${index + 1} value`} bind:value={x.value} />
        <button class="remove" on:click={() => remove('custom', x.id)} aria-label={`Remove custom field ${index + 1}`}>×</button>
      </div>
    {/each}
  </div>

  <div class="actions">
    <button class="ghost" on:click={onCancel}>Cancel</button>
    <button class="primary" on:click={save}>Save</button>
  </div>
</div>

<style>
  .editor {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding-top: 4px;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
    gap: 10px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .field.wide {
    width: 100%;
  }

  .label {
    font-size: 11px;
    color: var(--text-faint);
  }

  input[type='text'],
  input[type='date'],
  textarea {
    background: var(--panel-raised);
    border: 1px solid var(--border);
    color: var(--text);
    border-radius: var(--radius);
    padding: 6px 8px;
    font-family: inherit;
    font-size: 13px;
    width: 100%;
  }

  input.mono {
    font-family: var(--font-mono);
  }

  textarea {
    resize: vertical;
    font-family: inherit;
  }

  input::placeholder,
  textarea::placeholder {
    color: var(--text-faint);
  }

  .section {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .section-title {
    font-size: 11px;
    color: var(--text-faint);
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .add {
    background: none;
    border: 1px solid var(--border);
    color: var(--text-muted);
    border-radius: var(--radius);
    padding: 2px 8px;
    font-size: 11.5px;
  }

  .add:hover {
    color: var(--accent);
    border-color: var(--accent);
  }

  .multi-row {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .multi-row .type {
    flex: 0 0 110px;
  }

  .multi-row .value {
    flex: 1;
    min-width: 0;
  }

  .birthday-row {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .birthday-row input[type='date'] {
    width: auto;
  }

  .checkbox {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    color: var(--text-muted);
  }

  .checkbox input {
    accent-color: var(--accent);
  }

  .remove-text {
    background: none;
    border: 1px solid var(--border);
    color: var(--text-muted);
    border-radius: var(--radius);
    padding: 2px 8px;
    font-size: 11.5px;
  }

  .remove-text:hover {
    color: var(--warn);
    border-color: var(--warn);
  }

  .unusual,
  .photo-info {
    margin: 0;
    color: var(--text-muted);
    font-size: 12.5px;
    word-break: break-word;
  }

  .field-error {
    margin: 0;
    color: var(--warn);
    font-size: 12px;
  }

  .adr-block {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .adr-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .adr-row .type {
    flex: 0 0 140px;
  }

  .adr-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    gap: 8px;
  }

  .remove {
    flex-shrink: 0;
    width: 24px;
    height: 24px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: none;
    border: 1px solid var(--border);
    color: var(--text-faint);
    border-radius: var(--radius);
    line-height: 1;
  }

  .remove:hover {
    color: var(--warn);
    border-color: var(--warn);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding-top: 4px;
    border-top: 1px solid var(--border-soft);
  }

  .ghost {
    background: none;
    border: 1px solid var(--border);
    color: var(--text-muted);
    border-radius: var(--radius);
    padding: 6px 14px;
    font-size: 13px;
  }

  .ghost:hover {
    color: var(--text);
  }

  .primary {
    background: var(--accent);
    color: #201405;
    border: none;
    font-weight: 600;
    border-radius: var(--radius);
    padding: 6px 16px;
    font-size: 13px;
  }

  .primary:hover {
    background: var(--accent-strong);
  }
</style>
