<script>
  import { mergeContacts, mergeDuplicateGroups, removeDuplicateCopies } from '../lib/file-state.js'
  import {
    buildMerge,
    countFilledFields,
    findMergeConflicts,
    getIdenticalMergePlan,
    NOTE_KEEP_BOTH,
  } from '../lib/duplicates.js'
  import { MATCH_REASON_LABELS } from '../lib/compare.js'
  import ContactDiff from './ContactDiff.svelte'
  import { modal, rememberModalTrigger } from './modal.js'
  import { onMount } from 'svelte'
  import { runAnalysis } from '../lib/analysis.js'

  export let file
  export let onClose = () => {}

  let matchNameOnly = false
  let hiddenGroupIds = new Set()
  let primaryOverrides = new Map()
  let choiceOverrides = new Map()
  let confirmation = null
  let dialogEl
  let message = ''
  let allGroups = []
  let scanError = ''
  let scanning = true
  let scanToken = 0

  async function runScan() {
    const token = ++scanToken
    scanning = true
    scanError = ''
    allGroups = []
    try {
      const groups = await runAnalysis('findDuplicateGroups', [file?.contacts, { matchNameOnly }])
      if (token === scanToken) allGroups = groups
    } catch {
      if (token === scanToken) scanError = 'Could not scan for duplicates. Try again.'
    } finally {
      if (token === scanToken) scanning = false
    }
  }

  onMount(runScan)

  $: groups = allGroups.filter((group) => !hiddenGroupIds.has(group.id))

  $: resolvedPrimaryIds = new Map(
    groups.map((group) => {
      const chosen = primaryOverrides.get(group.id)
      return [group.id, chosen && group.contactIds.includes(chosen) ? chosen : group.primaryId]
    })
  )

  $: keepContacts = new Map(
    groups.map((group) => [
      group.id,
      group.contacts.find((contact) => contact.id === resolvedPrimaryIds.get(group.id)) ?? group.contacts[0],
    ])
  )

  $: otherContactsByGroup = new Map(
    groups.map((group) => {
      const keep = keepContacts.get(group.id)
      return [group.id, group.contacts.filter((contact) => contact !== keep)]
    })
  )

  function scanConflicts(groupList, primaryIds) {
    const byGroup = new Map()
    const errors = new Set()
    for (const group of groupList) {
      try {
        byGroup.set(group.id, findMergeConflicts(group.contacts, primaryIds.get(group.id)))
      } catch {
        byGroup.set(group.id, [])
        errors.add(group.id)
      }
    }
    return { byGroup, errors }
  }

  $: conflictScan = scanConflicts(groups, resolvedPrimaryIds)
  $: conflictsByGroup = conflictScan.byGroup
  $: conflictErrors = conflictScan.errors

  $: resolvedChoices = new Map(
    groups.flatMap((group) => {
      const groupChoices = choiceOverrides.get(group.id)
      return (conflictsByGroup.get(group.id) ?? []).map((conflict) => {
        const chosen = groupChoices?.get(conflict.field)
        const valid = (conflict.allowKeepBoth && chosen === NOTE_KEEP_BOTH) ||
          conflict.options.some((option) => option.contactId === chosen)
        return [`${group.id}|${conflict.field}`, valid ? chosen : conflict.requiresChoice ? '' : conflict.defaultContactId]
      })
    })
  )

  $: missingChoices = new Set(groups.filter((group) =>
    (conflictsByGroup.get(group.id) ?? []).some((conflict) =>
      conflict.requiresChoice && !resolvedChoices.get(`${group.id}|${conflict.field}`)
    )
  ).map((group) => group.id))

  $: identicalPlan = getIdenticalMergePlan(groups)

  function contactLabel(contact) {
    if (!contact) return 'Contact'
    return contact.fn || contact.email?.[0]?.value || contact.tel?.[0]?.value || contact.id || 'Contact'
  }

  function reasonText(group) {
    return (group.reasons ?? []).map((reason) => MATCH_REASON_LABELS[reason] ?? reason).join(' · ')
  }

  function setPrimary(group, contactId) {
    const nextPrimary = new Map(primaryOverrides)
    nextPrimary.set(group.id, contactId)
    primaryOverrides = nextPrimary

    const nextChoices = new Map(choiceOverrides)
    nextChoices.delete(group.id)
    choiceOverrides = nextChoices
    confirmation = null
    message = ''
  }

  function setChoice(group, field, value) {
    const next = new Map(choiceOverrides)
    const groupChoices = new Map(next.get(group.id) ?? [])
    groupChoices.set(field, value)
    next.set(group.id, groupChoices)
    choiceOverrides = next
  }

  function toggleNameOnly(event) {
    matchNameOnly = event.target.checked
    primaryOverrides = new Map()
    choiceOverrides = new Map()
    confirmation = null
    message = ''
    runScan()
  }

  function hideGroup(group) {
    const next = new Set(hiddenGroupIds)
    next.add(group.id)
    hiddenGroupIds = next
    confirmation = null
    message = ''
  }

  function requestMerge(group) {
    if (conflictErrors.has(group.id)) {
      message = 'Could not check merge conflicts for this group, so merging is disabled.'
      return
    }
    rememberModalTrigger(dialogEl)
    confirmation = {
      kind: 'merge',
      groupId: group.id,
      primaryId: resolvedPrimaryIds.get(group.id),
      choices: new Map(choiceOverrides.get(group.id) ?? []),
      removedCount: group.contactIds.length - 1,
    }
    message = ''
  }

  function requestDelete(group) {
    rememberModalTrigger(dialogEl)
    confirmation = {
      kind: 'delete',
      groupId: group.id,
      primaryId: resolvedPrimaryIds.get(group.id),
      removedCount: group.contactIds.length - 1,
    }
    message = ''
  }

  function requestBulk() {
    rememberModalTrigger(dialogEl)
    confirmation = {
      kind: 'bulk',
      groupIds: identicalPlan.groups.map((group) => group.id),
      removedCount: identicalPlan.removedCount,
    }
    message = ''
  }

  function cancelConfirmation() {
    confirmation = null
  }

  function confirmAction() {
    if (!confirmation) return
    const action = confirmation
    confirmation = null

    try {
      if (action.kind === 'merge') {
        const group = allGroups.find((item) => item.id === action.groupId)
        if (!group) {
          message = 'Those contacts are no longer in the list.'
          return
        }
        const merged = buildMerge(group.contacts, action.primaryId, action.choices)
        if (!merged) {
          message = 'Could not merge these contacts.'
          return
        }
        const removedIds = group.contactIds.filter((id) => id !== action.primaryId)
        const removed = mergeContacts(file.id, action.primaryId, merged, removedIds)
        message =
          removed > 0
            ? `Merged the group and removed ${removed} contact${removed === 1 ? '' : 's'}. Export the file to save the change.`
            : 'The contacts were not changed.'
      } else if (action.kind === 'delete') {
        const group = allGroups.find((item) => item.id === action.groupId)
        if (!group) {
          message = 'Those contacts are no longer in the list.'
          return
        }
        const removedIds = group.contactIds.filter((id) => id !== action.primaryId)
        const removed = removeDuplicateCopies(file.id, action.primaryId, removedIds)
        message =
          removed > 0
            ? `Deleted ${removed} cop${removed === 1 ? 'y' : 'ies'}. Export the file to save the change.`
            : 'The contacts were not changed.'
      } else if (action.kind === 'bulk') {
        const selectedGroups = allGroups.filter((group) => action.groupIds.includes(group.id))
        const plan = getIdenticalMergePlan(selectedGroups)
        const merges = plan.groups
          .map((group) => ({
            primaryId: group.primaryId,
            mergedContact: buildMerge(group.contacts, group.primaryId, {}),
            removedIds: group.contactIds.filter((id) => id !== group.primaryId),
          }))
          .filter((merge) => merge.mergedContact)
        const removed = mergeDuplicateGroups(file.id, merges)
        message =
          removed > 0
            ? `Merged ${merges.length} group${merges.length === 1 ? '' : 's'} and removed ${removed} contact${removed === 1 ? '' : 's'}. Export the file to save the change.`
            : 'The contacts were not changed.'
      }

      primaryOverrides = new Map()
      choiceOverrides = new Map()
    } catch {
      message = 'Could not change the contacts. Nothing was saved.'
    }
  }

  function handleEscape() {
    onClose()
  }

  $: confirmationTitle =
    confirmation?.kind === 'merge'
      ? 'Merge this group?'
      : confirmation?.kind === 'delete'
        ? 'Delete the other copies?'
        : 'Merge all identical duplicates?'

  $: confirmationButton =
    confirmation?.kind === 'merge'
      ? 'Yes, merge'
      : confirmation?.kind === 'delete'
        ? 'Yes, delete'
        : 'Yes, merge all'

  $: confirmationDetail =
    confirmation?.kind === 'bulk'
      ? `This removes ${confirmation.removedCount} contact${confirmation.removedCount === 1 ? '' : 's'} from ${confirmation.groupIds.length} group${confirmation.groupIds.length === 1 ? '' : 's'}.`
      : `This keeps one contact and removes ${confirmation?.removedCount ?? 0} other cop${confirmation?.removedCount === 1 ? 'y' : 'ies'} in this group.`
</script>

<div class="backdrop" use:modal={handleEscape} on:click={(event) => event.target === event.currentTarget && onClose()} role="presentation">
  <div class="dialog" bind:this={dialogEl} role="dialog" aria-label="Find duplicates" aria-modal="true" tabindex="-1">
    <p class="title">Find duplicates</p>
    <p class="summary">
      {scanning
        ? 'Scanning for duplicates…'
        : scanError
          ? 'Duplicate scan failed.'
          : `${allGroups.length} group${allGroups.length === 1 ? '' : 's'} of duplicate contacts found.`}
    </p>

    <label class="name-only">
      <input type="checkbox" checked={matchNameOnly} on:change={toggleNameOnly} />
      <span>Also match contacts with the same name only (less certain)</span>
    </label>

    {#if scanError}
      <div class="message error" role="alert">{scanError}</div>
    {/if}

    {#if allGroups.duplicateIds?.length}
      <div class="message error" role="alert">Contacts with repeated internal IDs were skipped.</div>
    {/if}

    {#if allGroups.limited}
      <div class="message" role="status">Many contacts share a matching field. The scan may miss some matches in this file.</div>
    {/if}

    {#if message}
      <div class="message" role="status">{message}</div>
    {/if}

    {#if confirmation}
      <div
        class="confirm"
        class:destructive={confirmation.kind === 'delete'}
        role="alertdialog"
        aria-modal="true"
        aria-label={confirmationTitle}
        tabindex="-1"
        use:modal={cancelConfirmation}
      >
        <p class="confirm-title">{confirmationTitle}</p>
        <p class="confirm-detail">{confirmationDetail}</p>
        <p class="confirm-warning">
          The original file on disk does not change. The change is lost if you close the tab before you export.
        </p>
        <div class="actions">
          <button class="ghost" on:click={cancelConfirmation}>Cancel</button>
          <button class="primary" class:danger-action={confirmation.kind === 'delete'} on:click={confirmAction}>{confirmationButton}</button>
        </div>
      </div>
    {:else if scanning}
      <p class="hint">Scanning for duplicates…</p>
    {:else if groups.length === 0 && !scanError}
      <p class="hint">No duplicate contacts found.</p>
    {:else}
      {#if identicalPlan.groups.length > 0}
        <div class="bulk">
          <button class="primary" disabled={scanError || conflictErrors.size > 0} on:click={requestBulk}>
            Merge all identical duplicates ({identicalPlan.groups.length} groups)
          </button>
          <span class="hint">Removes {identicalPlan.removedCount} contacts.</span>
        </div>
        {#if conflictErrors.size > 0}
          <p class="error" role="alert">Could not check merge conflicts for every group, so bulk merging is disabled.</p>
        {/if}
      {/if}

      {#each groups as group, index (group.id)}
        <div class="group">
          <div class="group-head">
            <span class="group-title">Group {index + 1}</span>
            <span class="reasons">Match: {reasonText(group)}</span>
          </div>

          {#if group.chained}
            <div class="chain-warning">
              ⚠ This group is chained: not every contact matches every other contact directly. Check carefully before merging.
            </div>
          {/if}
          {#if group.pairs.some((pair) => pair.strength === 'weak')}
            <p class="hint">This group includes less certain matches. Check the contacts before merging or deleting.</p>
          {/if}

          <div class="keep-list">
            {#each group.contacts as contact (contact.id)}
              <label class="keep-option">
                <input
                  type="radio"
                  name={`keep-${group.id}`}
                  value={contact.id}
                  checked={resolvedPrimaryIds.get(group.id) === contact.id}
                  on:change={() => setPrimary(group, contact.id)}
                />
                <span class="keep-name">{contactLabel(contact)}</span>
                <span class="keep-count">{countFilledFields(contact)} filled fields</span>
              </label>
            {/each}
          </div>

          <div class="diffs">
            {#each otherContactsByGroup.get(group.id) ?? [] as other (other.id)}
              <ContactDiff
                a={keepContacts.get(group.id)}
                b={other}
                labelA={`Keep: ${contactLabel(keepContacts.get(group.id))}`}
                labelB={contactLabel(other)}
              />
            {/each}
          </div>

          {#if (conflictsByGroup.get(group.id) ?? []).length > 0}
            <div class="conflicts">
              <p class="section-label">Values to keep</p>
              {#each conflictsByGroup.get(group.id) as conflict (conflict.field)}
                <label class="conflict">
                  <span class="conflict-label">{conflict.label}</span>
                  <select
                    value={resolvedChoices.get(`${group.id}|${conflict.field}`)}
                    on:change={(event) => setChoice(group, conflict.field, event.target.value)}
                  >
                    {#if conflict.requiresChoice}
                      <option value="" disabled>Choose a value to keep</option>
                    {/if}
                    {#each conflict.options as option (option.contactId)}
                      <option value={option.contactId}>{option.display || '—'}</option>
                    {/each}
                    {#if conflict.allowKeepBoth}
                      <option value={NOTE_KEEP_BOTH}>Keep both (joined by a blank line)</option>
                    {/if}
                  </select>
                </label>
              {/each}
            </div>
          {/if}

          <div class="group-actions">
            <button class="primary" disabled={conflictErrors.has(group.id) || missingChoices.has(group.id)} on:click={() => requestMerge(group)}>
              Merge
            </button>
            <button class="danger" on:click={() => requestDelete(group)}>
              Delete the other copies
            </button>
            <button class="ghost" on:click={() => hideGroup(group)}>Not duplicates</button>
          </div>
          {#if conflictErrors.has(group.id)}
            <p class="error" role="alert">Could not check merge conflicts for this group, so merging is disabled.</p>
          {/if}
        </div>
      {/each}
    {/if}

    {#if !confirmation}
      <div class="actions">
        <button class="ghost" on:click={onClose}>Close</button>
      </div>
    {/if}
  </div>
</div>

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
    background: var(--gradient-header) top / 100% 42px no-repeat var(--panel-raised);
    border: 1px solid var(--border-control);
    border-radius: var(--radius);
    padding: 16px 18px;
    width: 920px;
    max-width: calc(100vw - 40px);
    max-height: calc(100vh - 60px);
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 12px;
    overscroll-behavior: contain;
  }

  .title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    color: var(--text);
  }

  .summary {
    margin: 0;
    padding: 8px 10px;
    background: var(--accent-soft);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    font-size: 13px;
    color: var(--text);
  }

  .name-only {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    font-size: 12.5px;
    color: var(--text-muted);
    cursor: pointer;
  }

  .name-only input {
    margin-top: 2px;
    flex-shrink: 0;
  }

  .message {
    padding: 8px 10px;
    background: var(--accent-soft);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    font-size: 12.5px;
    color: var(--text);
  }

  .message.error,
  .error {
    color: var(--danger-text);
  }

  .error {
    margin: 0;
    font-size: 12.5px;
  }

  .bulk {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    padding: 8px 10px;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }

  .group {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--panel);
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .group-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 10px;
    flex-wrap: wrap;
  }

  .group-title {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text);
  }

  .reasons {
    font-size: 11.5px;
    color: var(--text-faint);
  }

  .chain-warning {
    padding: 6px 8px;
    background: var(--warning-soft);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    color: var(--warning);
    font-size: 12px;
  }

  .keep-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .keep-option {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12.5px;
    color: var(--text);
    cursor: pointer;
  }

  .keep-option input {
    flex-shrink: 0;
  }

  .keep-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .keep-count {
    color: var(--text-faint);
    font-size: 11.5px;
    flex-shrink: 0;
  }

  .diffs {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .conflicts {
    display: flex;
    flex-direction: column;
    gap: 6px;
    border-top: 1px solid var(--border-soft);
    padding-top: 8px;
  }

  .section-label {
    margin: 0;
    font-size: 11px;
    color: var(--text-faint);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .conflict {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .conflict-label {
    font-size: 11px;
    color: var(--warning);
  }

  select {
    background: var(--input);
    border: 1px solid var(--border-control);
    color: var(--text);
    border-radius: var(--radius);
    padding: 5px 8px;
    font-family: inherit;
    font-size: 12.5px;
    width: 100%;
  }

  .group-actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }

  .confirm {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border: 1px solid var(--warning);
    border-radius: var(--radius);
    background: var(--gradient-warning-header) top / 100% 42px no-repeat var(--warning-soft);
  }

  .confirm-title {
    margin: 0;
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
  }

  .confirm-detail,
  .confirm-warning {
    margin: 0;
    font-size: 12.5px;
    color: var(--text-muted);
    line-height: 1.45;
  }

  .confirm-warning {
    color: var(--warning);
  }

  .hint {
    margin: 0;
    font-size: 12px;
    color: var(--text-faint);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 2px;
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

  .primary {
    border-color: var(--border-control);
    font-weight: 600;
  }

  .danger {
    background: none;
    color: var(--danger-text);
  }

  .danger:hover {
    border-color: var(--danger-text);
  }

  .confirm.destructive {
    background: var(--gradient-danger-header) top / 100% 42px no-repeat var(--danger-soft);
    border-color: var(--danger-text);
  }
</style>
