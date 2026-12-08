<script>
  import { onMount, onDestroy, tick } from 'svelte'
  import { get } from 'svelte/store'
  import Sortable from 'sortablejs'
  import ContactRow from './ContactRow.svelte'
  import ContactEditor from './ContactEditor.svelte'
  import VirtualList from './VirtualList.svelte'
  import BatchEditModal from './BatchEditModal.svelte'
  import GroupEditModal from './GroupEditModal.svelte'
  import DuplicatesModal from './DuplicatesModal.svelte'
  import RemoveFieldsModal from './RemoveFieldsModal.svelte'
  import VendorCleanupModal from './VendorCleanupModal.svelte'
  import VendorConvertModal from './VendorConvertModal.svelte'
  import PhoneNormalizeModal from './PhoneNormalizeModal.svelte'
  import FileCheckModal from './FileCheckModal.svelte'
  import ExportCheckModal from './ExportCheckModal.svelte'
  import { modal, popover, rememberModalTrigger } from './modal.js'
  import {
    requestCloseFile,
    isDirty,
    isExportUnverified,
    confirmExported,
    updateContact,
    DRAG_GROUP,
    batchCopyToFile,
    batchMoveToFile,
    batchRemove,
    batchSetField,
    requestDrop,
    selection,
    setManySelected,
    clearSelection,
    files,
    countMissingUid,
    addMissingUids,
    setGroupsForSelected,
    addGroupToUngrouped,
    removeMediaFields,
    removeVendorFieldsForContacts,
    convertVendorFieldsForContacts,
    normalizePhonesForContacts,
  } from '../lib/file-state.js'
  import { collectGroupCounts, getCategories } from '../lib/categories.js'
  import { settings } from '../lib/settings.js'
  import { downloadExportPlan } from '../lib/export-file.js'
  import { checkBannerText } from '../lib/vcard-check.js'
  import { runAnalysis } from '../lib/analysis.js'

  export let file
  export let showHeader = false

  let query = ''
  let listEl
  let sortable
  let addTargetId = ''
  let addTargetSelect
  let selectAllEl
  let batchEditOpen = false
  let uidMenuOpen = false
  let uidMessage = ''
  let lastFileId = file.id
  let groupFilter = ''
  let groupEditOpen = false
  let ungroupedEditOpen = false
  let duplicatesOpen = false
  let duplicateGroupsCount = 0
  let duplicateScanError = ''
  let removeFieldsOpen = false
  let vendorFieldsOpen = false
  let vendorConvertOpen = false
  let vendorConvertMessage = ''
  let phoneNormalizeOpen = false
  let phoneMessage = ''
  let checkOpen = false
  let checkData = null
  let exportMenuOpen = false
  let selectedExportMenuOpen = false
  let exportCheckPlan = null
  let panelError = ''
  let virtualList
  let cachedRevision = null
  let missingUidCount = 0
  let fileGroups = []
  let ungroupedContacts = []
  let scanningDuplicates = false
  let duplicateScanRevision = null
  let checkBusy = false
  let exporting = false
  let busyMessage = ''
  let editingContact = null
  let panelGeneration = 0

  // Menu items unmount when their menu closes, so remember the stable
  // trigger button in the same menu wrapper before opening a dialog.
  function menuTrigger() {
    const active = document.activeElement
    const wrap = active?.closest?.('.menu-wrap')
    return wrap?.querySelector('button') ?? active
  }

  function rememberMenuTrigger() {
    rememberModalTrigger(menuTrigger())
  }

  async function exportFile(version, selected = false) {
    if (exporting || checkBusy) return
    const snapshot = file
    const generation = panelGeneration
    const trigger = menuTrigger()
    exportMenuOpen = false
    selectedExportMenuOpen = false
    panelError = ''
    exporting = true
    busyMessage = 'Preparing export…'
    try {
      const plan = selected
        ? await runAnalysis('buildSelectedExportPlan', [snapshot, sel, version])
        : await runAnalysis('buildFileExportPlan', [snapshot, version])
      if (generation !== panelGeneration) return
      if (file.revision !== snapshot.revision) {
        panelError = 'The file changed while the export was prepared. Export it again.'
      } else if (plan && !plan.check.ok) {
        rememberModalTrigger(trigger)
        exportCheckPlan = plan
      } else if (!downloadExportPlan(plan)) panelError = 'The export could not start.'
    } catch {
      if (generation === panelGeneration) panelError = 'The export failed.'
    } finally {
      if (generation === panelGeneration) {
        exporting = false
        busyMessage = ''
      }
    }
  }

  function downloadCheckedExport() {
    const plan = exportCheckPlan
    exportCheckPlan = null
    try {
      if (!downloadExportPlan(plan)) panelError = 'The export could not start.'
    } catch {
      panelError = 'The export failed.'
    }
  }

  async function openFileCheck() {
    if (checkBusy || exporting) return
    const trigger = menuTrigger()
    const generation = panelGeneration
    const snapshot = file
    uidMenuOpen = false
    panelError = ''
    if (file.check) {
      rememberModalTrigger(trigger)
      checkData = file.check
      checkOpen = true
      return
    }
    checkBusy = true
    busyMessage = 'Checking file…'
    try {
      const result = await runAnalysis('checkContacts', [snapshot.contacts])
      if (generation !== panelGeneration || snapshot.revision !== file.revision) return
      checkData = result
      rememberModalTrigger(trigger)
      checkOpen = true
    } catch {
      if (generation === panelGeneration) panelError = 'Could not check this file.'
    } finally {
      if (generation === panelGeneration) {
        checkBusy = false
        busyMessage = ''
      }
    }
  }

  $: dirty = isDirty(file)
  $: checkErrors = file.check?.totals?.error ?? 0
  $: checkBanner = checkBannerText(checkErrors)

  $: if (file.revision !== cachedRevision) {
    cachedRevision = file.revision
    missingUidCount = countMissingUid(file)
    fileGroups = collectGroupCounts(file.contacts)
    ungroupedContacts = file.contacts.filter((c) => getCategories(c).length === 0)
  }
  $: ungroupedCount = ungroupedContacts.length
  $: if (file.id !== lastFileId) {
    lastFileId = file.id
    panelGeneration += 1
    editingContact = null
    uidMenuOpen = false
    uidMessage = ''
    groupFilter = ''
    groupEditOpen = false
    ungroupedEditOpen = false
    duplicatesOpen = false
    duplicateGroupsCount = 0
    duplicateScanRevision = null
    duplicateScanError = ''
    scanningDuplicates = false
    removeFieldsOpen = false
    vendorFieldsOpen = false
    vendorConvertOpen = false
    vendorConvertMessage = ''
    phoneNormalizeOpen = false
    phoneMessage = ''
    checkOpen = false
    checkData = null
    exportMenuOpen = false
    selectedExportMenuOpen = false
    exportCheckPlan = null
    panelError = ''
    checkBusy = false
    exporting = false
    busyMessage = ''
  }
  $: if (
    groupFilter &&
    groupFilter !== '__none__' &&
    !fileGroups.some((g) => g.name.toLowerCase() === groupFilter.toLowerCase())
  ) {
    groupFilter = ''
  }

  function clickOutside(node) {
    function onDocMouseDown(e) {
      if (uidMenuOpen && !node.contains(e.target)) uidMenuOpen = false
    }
    document.addEventListener('mousedown', onDocMouseDown)
    return { destroy: () => document.removeEventListener('mousedown', onDocMouseDown) }
  }

  function clickOutsideExport(node) {
    function onDocMouseDown(e) {
      if (exportMenuOpen && !node.contains(e.target)) exportMenuOpen = false
    }
    document.addEventListener('mousedown', onDocMouseDown)
    return { destroy: () => document.removeEventListener('mousedown', onDocMouseDown) }
  }

  function clickOutsideSelectedExport(node) {
    function onDocMouseDown(e) {
      if (selectedExportMenuOpen && !node.contains(e.target)) selectedExportMenuOpen = false
    }
    document.addEventListener('mousedown', onDocMouseDown)
    return { destroy: () => document.removeEventListener('mousedown', onDocMouseDown) }
  }

  function doAddMissingUids() {
    const fixed = addMissingUids(file.id)
    uidMessage = `Added UID to ${fixed} contacts. Export the file to save the change.`
    uidMenuOpen = false
  }

  const searchTextCache = new WeakMap()

  /** Contacts are immutable after commit, so the lowercase haystack only
   * needs to be built once per contact object. */
  function searchText(contact) {
    let text = searchTextCache.get(contact)
    if (text === undefined) {
      text = [
        contact.fn,
        contact.org,
        contact.note,
        ...contact.tel.map((t) => t.value),
        ...contact.email.map((e) => e.value),
        ...contact.adr.map((a) => a.display),
      ]
        .join(' ')
        .toLowerCase()
      searchTextCache.set(contact, text)
    }
    return text
  }

  $: needle = query.trim().toLowerCase()
  $: filterGroupKey = groupFilter.toLowerCase()
  $: visible = file.contacts.filter((c) => {
    if (needle && !searchText(c).includes(needle)) return false
    if (!groupFilter) return true
    const groups = getCategories(c)
    if (groupFilter === '__none__') return groups.length === 0
    return groups.some((g) => g.toLowerCase() === filterGroupKey)
  })

  $: sel = $selection.get(file.id) ?? new Set()
  $: selectedIds = [...sel]
  $: allVisibleSelected = visible.length > 0 && visible.every((c) => sel.has(c.id))
  $: if (selectAllEl) selectAllEl.indeterminate = !allVisibleSelected && visible.some((c) => sel.has(c.id))
  $: otherFiles = $files.filter((f) => f.id !== file.id)

  function toggleSelectAllVisible() {
    setManySelected(file.id, visible.map((c) => c.id), !allVisibleSelected)
  }

  function doBatchRemove() {
    batchRemove(file.id, selectedIds)
    clearSelection(file.id)
  }

  function doBatchAdd() {
    if (!addTargetId) return
    batchCopyToFile(file.id, selectedIds, addTargetId)
    clearSelection(file.id)
    addTargetId = ''
  }

  function doBatchMove() {
    if (!addTargetId) return
    batchMoveToFile(file.id, selectedIds, addTargetId)
    clearSelection(file.id)
    addTargetId = ''
  }

  async function openMovePicker(contactId) {
    if (otherFiles.length === 0) {
      panelError = 'Open another file before moving this contact.'
      return
    }
    panelError = ''
    if (!sel.has(contactId)) {
      clearSelection(file.id)
      setManySelected(file.id, [contactId], true)
    }
    await tick()
    addTargetSelect?.focus()
    try {
      addTargetSelect?.showPicker?.()
    } catch {
      // showPicker is optional and may require a user gesture.
    }
  }

  function applyBatchEdit(fieldKey, value) {
    batchSetField(file.id, selectedIds, fieldKey, value)
    batchEditOpen = false
    clearSelection(file.id)
  }

  function applyGroups(mode, names) {
    setGroupsForSelected(file.id, selectedIds, mode, names)
    groupEditOpen = false
    clearSelection(file.id)
  }

  function applyUngroupedGroup(_mode, names) {
    addGroupToUngrouped(file.id, names[0])
    ungroupedEditOpen = false
  }

  function openUngroupedGroup() {
    rememberMenuTrigger()
    uidMenuOpen = false
    ungroupedEditOpen = true
  }

  async function toggleActionsMenu() {
    if (uidMenuOpen) {
      uidMenuOpen = false
      return
    }
    uidMenuOpen = true
    if (scanningDuplicates || duplicateScanRevision === file.revision) return
    duplicateScanError = ''
    scanningDuplicates = true
    const revision = file.revision
    const generation = panelGeneration
    try {
      const count = await runAnalysis('duplicateCount', [file.contacts])
      if (generation === panelGeneration && file.revision === revision) {
        duplicateGroupsCount = count
        duplicateScanRevision = revision
      }
    } catch {
      if (generation === panelGeneration && file.revision === revision) {
        duplicateGroupsCount = null
        duplicateScanError = 'Could not scan for duplicates.'
      }
    } finally {
      if (generation === panelGeneration) scanningDuplicates = false
    }
  }

  function openDuplicates() {
    rememberMenuTrigger()
    uidMenuOpen = false
    duplicatesOpen = true
  }

  function openRemoveFields() {
    rememberMenuTrigger()
    uidMenuOpen = false
    removeFieldsOpen = true
  }

  function applyRemoveFields(options) {
    removeMediaFields(file.id, options.contactIds, options)
    removeFieldsOpen = false
  }

  function openVendorFields() {
    rememberMenuTrigger()
    uidMenuOpen = false
    vendorFieldsOpen = true
  }

  function applyVendorFields(options) {
    removeVendorFieldsForContacts(
      file.id,
      options.contactIds,
      new Set(options.selection),
      options.removePrefixes
    )
    vendorFieldsOpen = false
  }

  function openVendorConvert() {
    rememberMenuTrigger()
    uidMenuOpen = false
    vendorConvertOpen = true
  }

  function applyVendorConvert(options) {
    const counts = convertVendorFieldsForContacts(
      file.id,
      options.contactIds,
      options.ruleIds,
      options.removeOriginals
    )
    vendorConvertOpen = false
    vendorConvertMessage =
      counts.total > 0
        ? `Converted ${counts.total} vendor field${counts.total === 1 ? '' : 's'} in ${counts.contacts} contact${counts.contacts === 1 ? '' : 's'}. Export the file to save the change.`
        : 'No vendor fields were converted.'
  }

  function openPhoneNormalize() {
    rememberMenuTrigger()
    uidMenuOpen = false
    phoneNormalizeOpen = true
  }

  function applyPhoneNormalize(options) {
    const counts = normalizePhonesForContacts(file.id, options.contactIds, options)
    phoneNormalizeOpen = false
    phoneMessage =
      counts.changed > 0
        ? `Normalized ${counts.changed} phone number${counts.changed === 1 ? '' : 's'} in ${counts.contacts} contact${counts.contacts === 1 ? '' : 's'}. Export the file to save the change.`
        : 'No phone numbers changed.'
  }

  onMount(() => {
    listEl = virtualList?.getDropTarget()
    if (!listEl) return
    sortable = Sortable.create(listEl, {
      group: { name: DRAG_GROUP, pull: 'clone', put: true },
      handle: '.drag-handle',
      draggable: '.virtual-row',
      sort: false, // reordering contacts within a file isn't a feature yet
      onAdd(evt) {
        const contactId = evt.item.dataset.contactId
        const sourceFileId = evt.from.dataset.fileId
        const targetFileId = evt.to.dataset.fileId
        // Sortable moves the original to the destination and leaves a clone
        // at the source. Restore the Svelte-owned row before changing state.
        if (evt.clone?.parentNode === evt.from) evt.clone.replaceWith(evt.item)
        else evt.from.insertBefore(evt.item, evt.from.children[evt.oldIndex] ?? null)

        // If the dragged row is part of an active multi-selection in its
        // source file, the whole selection moves/copies together.
        const sourceSel = get(selection).get(sourceFileId)
        const ids = sourceSel && sourceSel.has(contactId) && sourceSel.size > 1 ? [...sourceSel] : [contactId]

        const action = get(settings).dragAction
        if (action === 'move') {
          batchMoveToFile(sourceFileId, ids, targetFileId)
          if (ids.length > 1) clearSelection(sourceFileId)
        } else if (action === 'ask') {
          requestDrop(sourceFileId, ids, targetFileId)
        } else {
          batchCopyToFile(sourceFileId, ids, targetFileId)
          if (ids.length > 1) clearSelection(sourceFileId)
        }
      },
    })
  })

  onDestroy(() => {
    panelGeneration += 1
    sortable?.destroy()
  })

  function cancelEdit() {
    editingContact = null
  }

  function saveContact(contact) {
    updateContact(file.id, contact.id, contact)
    cancelEdit()
  }

  function warnAboutDraft(event) {
    if (!editingContact) return
    event.preventDefault()
    event.returnValue = ''
  }
</script>

<svelte:window on:beforeunload={warnAboutDraft} />

<div class="panel">
  {#if showHeader}
    <div class="file-header">
      <span class="file-name" title={file.name}>{file.name}</span>
      <button class="close" on:click={() => requestCloseFile(file.id)} aria-label={`Close ${file.name}`}>×</button>
    </div>
  {/if}

  {#if file.warnings.length}
    <div class="warnings">
      {#each file.warnings as w}
        <div class="warning">⚠ {w}</div>
      {/each}
    </div>
  {/if}

  {#if missingUidCount > 0}
    <div class="warnings">
      <div class="warning">⚠ {missingUidCount} contacts have no UID. Nextcloud may refuse to import this file.</div>
    </div>
  {/if}

  {#if checkBanner}
    <div class="warnings">
      <div class="warning">⚠ {checkBanner}</div>
    </div>
  {/if}

  <div class="panel-head">
    <input bind:this={selectAllEl} class="select-all" type="checkbox" checked={allVisibleSelected} on:change={toggleSelectAllVisible} aria-label="Select all visible contacts" />
    <input class="search" type="search" placeholder="Filter contacts…" bind:value={query} aria-label="Filter contacts" />
    <select class="group-filter" bind:value={groupFilter} aria-label="Filter by group">
      <option value="">All groups</option>
      {#each fileGroups as g (g.name)}
        <option value={g.name}>{g.name} ({g.count})</option>
      {/each}
      <option value="__none__">No group</option>
    </select>
    <span class="count">{visible.length} / {file.contacts.length} contacts</span>
    <div class="menu-wrap" use:clickOutsideExport>
      <button class="export-btn primary" disabled={file.contacts.length === 0 || exporting} on:click={() => exportFile('3.0')}>
        Export (.vcf, 3.0)
      </button>
      <button
        class="export-caret"
        disabled={file.contacts.length === 0 || exporting}
        on:click={() => (exportMenuOpen = !exportMenuOpen)}
        aria-label="Export options"
        aria-haspopup="menu"
        aria-expanded={exportMenuOpen}
      >
        ▾
      </button>
      {#if exportMenuOpen}
        <div class="menu" role="menu" use:popover={() => (exportMenuOpen = false)}>
          <button class="menu-item" role="menuitem" on:click={() => exportFile('4.0')}>
            Export as vCard 4.0
          </button>
        </div>
      {/if}
    </div>
    {#if dirty}
      <span class="dirty-label">Unsaved changes</span>
    {:else if isExportUnverified(file)}
      <button class="batch-btn" on:click={() => confirmExported(file.id)}>Confirm download</button>
    {/if}

    <div class="menu-wrap" use:clickOutside>
      <button
        class="menu-btn"
        class:active={uidMenuOpen}
        on:click={toggleActionsMenu}
        disabled={file.contacts.length === 0 && !file.check}
        aria-label="File actions"
        aria-haspopup="menu"
        aria-expanded={uidMenuOpen}
      >
        ⋯
      </button>

      {#if uidMenuOpen}
        <div class="menu" role="menu" use:popover={() => (uidMenuOpen = false)}>
          <button class="menu-item" role="menuitem" on:click={openFileCheck} disabled={checkBusy}>
            {checkBusy ? 'Checking file…' : 'Check file…'}
          </button>
          <button class="menu-item" role="menuitem" on:click={openDuplicates} disabled={scanningDuplicates}>
            {scanningDuplicates
              ? 'Find duplicates (scanning…)'
              : duplicateGroupsCount === null
                ? 'Find duplicates (scan failed)'
                : `Find duplicates (${duplicateGroupsCount} groups)`}
          </button>
          {#if duplicateScanError}
            <p class="menu-error" role="alert">{duplicateScanError}</p>
          {/if}
          <button class="menu-item" role="menuitem" on:click={openRemoveFields}>
            Remove photos or birthdays…
          </button>
          <button class="menu-item" role="menuitem" on:click={openVendorFields}>
            Vendor fields…
          </button>
          <button class="menu-item" role="menuitem" on:click={openVendorConvert}>
            Convert vendor fields…
          </button>
          <button class="menu-item" role="menuitem" on:click={openPhoneNormalize}>
            Normalize phone numbers…
          </button>
          {#if missingUidCount > 0}
            <button class="menu-item" role="menuitem" on:click={doAddMissingUids}>
              Add missing UIDs ({missingUidCount})
            </button>
          {/if}
          {#if ungroupedCount > 0}
            <button class="menu-item" role="menuitem" on:click={openUngroupedGroup}>
              Add group to ungrouped contacts… ({ungroupedCount})
            </button>
          {/if}
        </div>
      {/if}
    </div>
  </div>

  {#if uidMessage}
    <div class="uid-message" role="status">{uidMessage}</div>
  {/if}

  {#if phoneMessage}
    <div class="uid-message" role="status">{phoneMessage}</div>
  {/if}

  {#if vendorConvertMessage}
    <div class="uid-message" role="status">{vendorConvertMessage}</div>
  {/if}

  {#if busyMessage}
    <div class="uid-message busy" role="status">{busyMessage}</div>
  {/if}

  {#if panelError}
    <div class="panel-error" role="alert">{panelError}</div>
  {/if}

  {#if sel.size > 0}
    <div class="batch-bar">
      <span class="batch-count">{sel.size} selected</span>

      <button class="batch-btn danger" on:click={doBatchRemove}>Remove</button>

      <div class="add-to">
        <select bind:this={addTargetSelect} bind:value={addTargetId} disabled={otherFiles.length === 0} aria-label="Target file for selected contacts">
          <option value="" disabled>Choose file…</option>
          {#each otherFiles as f (f.id)}
            <option value={f.id}>{f.name}</option>
          {/each}
        </select>
        <button class="batch-btn" disabled={!addTargetId} on:click={doBatchAdd}>Add</button>
        <button class="batch-btn" disabled={!addTargetId} on:click={doBatchMove}>Move to…</button>
      </div>

      <button class="batch-btn" on:click={() => (batchEditOpen = true)}>Edit field…</button>
      <button class="batch-btn" on:click={() => (groupEditOpen = true)}>Groups…</button>
      <div class="menu-wrap" use:clickOutsideSelectedExport>
        <button
          class="batch-btn primary"
          title="Includes selected contacts hidden by the filter."
          disabled={sel.size === 0 || exporting}
          on:click={() => exportFile('3.0', true)}
        >
          Export selected ({sel.size})
        </button>
        <button
          class="batch-btn export-caret"
          disabled={sel.size === 0 || exporting}
          on:click={() => (selectedExportMenuOpen = !selectedExportMenuOpen)}
          aria-label="Selected export options"
          aria-haspopup="menu"
          aria-expanded={selectedExportMenuOpen}
        >
          ▾
        </button>
        {#if selectedExportMenuOpen}
          <div class="menu" role="menu" use:popover={() => (selectedExportMenuOpen = false)}>
            <button class="menu-item" role="menuitem" on:click={() => exportFile('4.0', true)}>
              Export as vCard 4.0
            </button>
          </div>
        {/if}
      </div>
      <button class="batch-btn ghost" on:click={() => clearSelection(file.id)}>Clear</button>
    </div>
  {/if}

  {#if batchEditOpen}
    <BatchEditModal count={sel.size} onApply={applyBatchEdit} onCancel={() => (batchEditOpen = false)} />
  {/if}

  {#if groupEditOpen}
    <GroupEditModal
      contacts={file.contacts.filter((c) => sel.has(c.id))}
      fileContacts={file.contacts}
      onApply={applyGroups}
      onCancel={() => (groupEditOpen = false)}
    />
  {/if}

  {#if ungroupedEditOpen}
    <GroupEditModal
      title="Add group to ungrouped contacts"
      contacts={ungroupedContacts}
      fileContacts={file.contacts}
      fixedMode="add"
      singleName
      onApply={applyUngroupedGroup}
      onCancel={() => (ungroupedEditOpen = false)}
    />
  {/if}

  {#if duplicatesOpen}
    <DuplicatesModal file={file} onClose={() => (duplicatesOpen = false)} />
  {/if}

  {#if removeFieldsOpen}
    <RemoveFieldsModal
      fileContacts={file.contacts}
      selectedContacts={file.contacts.filter((c) => sel.has(c.id))}
      onApply={applyRemoveFields}
      onCancel={() => (removeFieldsOpen = false)}
    />
  {/if}

  {#if vendorFieldsOpen}
    <VendorCleanupModal
      fileContacts={file.contacts}
      selectedContacts={file.contacts.filter((c) => sel.has(c.id))}
      onApply={applyVendorFields}
      onCancel={() => (vendorFieldsOpen = false)}
    />
  {/if}

  {#if vendorConvertOpen}
    <VendorConvertModal
      fileContacts={file.contacts}
      selectedContacts={file.contacts.filter((c) => sel.has(c.id))}
      onApply={applyVendorConvert}
      onCancel={() => (vendorConvertOpen = false)}
    />
  {/if}

  {#if phoneNormalizeOpen}
    <PhoneNormalizeModal
      fileContacts={file.contacts}
      selectedContacts={file.contacts.filter((c) => sel.has(c.id))}
      onApply={applyPhoneNormalize}
      onCancel={() => (phoneNormalizeOpen = false)}
    />
  {/if}

  {#if checkOpen}
    <FileCheckModal check={checkData} fileName={file.name} onClose={() => (checkOpen = false)} />
  {/if}

  {#if exportCheckPlan}
    <ExportCheckModal
      differences={exportCheckPlan.check?.differences ?? []}
      onDownload={downloadCheckedExport}
      onCancel={() => (exportCheckPlan = null)}
    />
  {/if}

  {#if editingContact}
    <div class="editor-backdrop" use:modal={cancelEdit} role="presentation">
      <div class="editor-dialog" role="dialog" aria-modal="true" aria-label="Edit contact" tabindex="-1">
        <ContactEditor contact={editingContact} onSave={saveContact} onCancel={cancelEdit} />
      </div>
    </div>
  {/if}

  <VirtualList bind:this={virtualList} items={visible} fileId={file.id} let:item>
    <ContactRow
      contact={item}
      fileId={file.id}
      selected={sel.has(item.id)}
      on:movetofile={(event) => openMovePicker(event.detail)}
      on:edit={(event) => (editingContact = event.detail)}
    />
    <div slot="empty" class="empty">
      {query || groupFilter ? 'No contacts match the current filters.' : 'No contacts.'}
    </div>
  </VirtualList>
</div>

<style>
  .editor-backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    padding: 12px;
    background: var(--scrim);
  }

  .editor-dialog {
    width: min(100%, 720px);
    max-height: 100%;
    overflow: auto;
    background: var(--panel-raised);
    border: 1px solid var(--focus);
    border-radius: var(--radius);
    overscroll-behavior: contain;
  }

  .panel {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--panel);
  }

  .file-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 14px;
    background: var(--gradient-header);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .file-name {
    font-weight: 600;
    font-size: 12.5px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .close {
    background: none;
    border: none;
    color: var(--text-faint);
    line-height: 1;
    font-size: 16px;
    padding: 0 2px;
    border-radius: 3px;
    flex-shrink: 0;
  }

  .close:hover {
    color: var(--danger-text);
  }

  .warnings {
    padding: 8px 16px;
    background: var(--warning-soft);
    border-bottom: 1px solid var(--border);
  }

  .warning {
    color: var(--warning);
    font-size: 12.5px;
  }

  .panel-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
    padding: 10px 16px;
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
    background: var(--gradient-header);
    position: relative;
    z-index: 2;
    container-type: inline-size;
  }

  .select-all {
    flex-shrink: 0;
    cursor: pointer;
  }

  .search {
    flex: 1 1 150px;
    min-width: 0;
    max-width: 320px;
    background: var(--input);
    border: 1px solid var(--border-control);
    color: var(--text);
    border-radius: var(--radius);
    padding: 6px 10px;
  }

  .search::placeholder {
    color: var(--text-faint);
  }

  .group-filter {
    flex-shrink: 0;
    max-width: 170px;
    background: var(--input);
    border: 1px solid var(--border-control);
    color: var(--text);
    border-radius: var(--radius);
    padding: 6px 8px;
    font-size: 12.5px;
  }

  .count {
    color: var(--text-faint);
    font-size: 12.5px;
    font-family: var(--font-mono);
  }

  .export-btn {
    flex-shrink: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius) 0 0 var(--radius);
    padding: 6px 10px;
    font-size: 12.5px;
  }

  .export-btn:hover:not(:disabled) {
    border-color: var(--accent);
  }

  .export-caret {
    flex-shrink: 0;
    background: var(--panel-alt);
    border: 1px solid var(--border);
    border-left: none;
    color: var(--text);
    border-radius: 0 var(--radius) var(--radius) 0;
    padding: 6px 8px;
    font-size: 11px;
    line-height: 1.2;
  }

  .export-caret:hover:not(:disabled) {
    border-color: var(--accent);
  }

  .export-caret:disabled {
    color: var(--disabled-text);
    cursor: not-allowed;
    background: var(--disabled-surface);
  }

  .dirty-label {
    flex-shrink: 0;
    color: var(--warning);
    font-size: 11.5px;
  }

  .menu-wrap {
    position: relative;
    flex-shrink: 0;
    display: flex;
    align-items: center;
  }

  .menu-btn {
    background: var(--panel-alt);
    border: 1px solid var(--border);
    color: var(--text);
    border-radius: var(--radius);
    padding: 6px 9px;
    font-size: 14px;
    line-height: 1.1;
  }

  .menu-btn:hover:not(:disabled),
  .menu-btn.active {
    border-color: var(--accent);
  }

  .menu-btn:disabled {
    color: var(--disabled-text);
    cursor: not-allowed;
    background: var(--disabled-surface);
  }

  .menu {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    min-width: 200px;
    background: var(--panel-raised);
    border: 1px solid var(--border-control);
    border-radius: var(--radius);
    padding: 4px;
    z-index: 20;
  }

  .menu-item {
    display: block;
    width: 100%;
    text-align: left;
    background: none;
    border: none;
    color: var(--text);
    border-radius: 4px;
    padding: 7px 9px;
    font-size: 12.5px;
  }

  .menu-item:hover:not(:disabled) {
    background: var(--panel-alt);
  }

  .menu-error {
    margin: 4px 6px;
    color: var(--danger-text);
    font-size: 11.5px;
  }

  .uid-message {
    padding: 8px 16px;
    background: var(--success-soft);
    border-bottom: 1px solid var(--border);
    color: var(--success);
    font-size: 12.5px;
    flex-shrink: 0;
  }

  .panel-error {
    padding: 8px 16px;
    background: var(--danger-soft);
    border-bottom: 1px solid var(--border);
    color: var(--danger-text);
    font-size: 12.5px;
    flex-shrink: 0;
  }

  .batch-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 16px;
    background: var(--gradient-selection);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
    flex-wrap: wrap;
    position: relative;
    z-index: 1;
    container-type: inline-size;
  }

  .batch-count {
    font-size: 12.5px;
    color: var(--text);
    font-weight: 600;
    margin-right: 4px;
  }

  .batch-btn {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 5px 10px;
    font-size: 12.5px;
  }

  .batch-btn:where(:not(.primary)) {
    background: var(--panel-alt);
    color: var(--text);
  }

  .batch-btn:hover:not(:disabled) {
    border-color: var(--accent);
  }

  .batch-btn.danger {
    background: var(--danger-soft);
    color: var(--danger-text);
  }

  .batch-btn.danger:hover {
    border-color: var(--danger-text);
  }

  .batch-btn.ghost {
    color: var(--text-muted);
  }

  .batch-btn.export-caret {
    padding: 5px 8px;
    font-size: 11px;
    line-height: 1.2;
    border-left: none;
    border-radius: 0 var(--radius) var(--radius) 0;
  }

  .add-to {
    display: flex;
    gap: 6px;
    max-width: 100%;
  }

  .add-to select {
    background: var(--input);
    border: 1px solid var(--border-control);
    color: var(--text);
    border-radius: var(--radius);
    padding: 5px 8px;
    font-size: 12.5px;
    max-width: 160px;
    min-width: 0;
  }

  .empty {
    padding: 24px 16px;
    color: var(--text-faint);
  }

  .uid-message.busy {
    background: var(--accent-soft);
    color: var(--text);
  }

  .batch-btn:not(.primary):disabled,
  .menu-item:disabled {
    background: var(--disabled-surface);
    color: var(--disabled-text);
  }

  .batch-btn:not(.primary, .danger):hover:not(:disabled),
  .export-caret:hover:not(:disabled),
  .menu-btn:hover:not(:disabled) {
    background: var(--row-selected-hover);
  }

  .batch-btn:not(.primary):active:not(:disabled),
  .export-caret:active:not(:disabled),
  .menu-btn:active:not(:disabled),
  .menu-item:active:not(:disabled) {
    background: var(--input);
  }

  .batch-bar :focus-visible {
    outline-color: var(--accent-strong);
  }

  @container (max-width: 36rem) {
    .menu-wrap {
      position: static;
    }

    .menu {
      right: 16px;
      max-width: calc(100% - 32px);
    }
  }
</style>
