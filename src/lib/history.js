// history.js
// Pure undo/redo stack for file snapshots. No DOM and no store access:
// file-state.js supplies the current snapshot to undo()/redo() and applies
// the returned snapshot. Snapshots share contact objects with the live state,
// so a step is cheap even for a file with thousands of contacts.

import { writable } from 'svelte/store'

const LIMIT = 50

/** Retained-payload budget in estimated bytes (strings counted as UTF-16).
 * A photo-heavy file can otherwise keep ~50 full copies alive. */
export const HISTORY_BYTE_LIMIT = 100 * 1024 * 1024

let past = []
let future = []

/** Contact objects retained by any step -> how many steps reference them. */
const contactRefs = new Map()
/** Immutable contacts, so their payload size only needs to be computed once. */
const contactBytesCache = new WeakMap()
let retainedBytes = 0

/** Reactive summary for the toolbar. */
export const historyInfo = writable({
  canUndo: false,
  canRedo: false,
  undoLabel: null,
  redoLabel: null,
})

function normalizeLabel(label) {
  const text = typeof label === 'string' ? label.trim() : ''
  return text || 'Change'
}

function topLabel(stack) {
  return stack.length > 0 ? stack[stack.length - 1].label : null
}

function refresh() {
  historyInfo.set({
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    undoLabel: topLabel(past),
    redoLabel: topLabel(future),
  })
}

function contactBytes(contact) {
  const cached = contactBytesCache.get(contact)
  if (cached !== undefined) return cached
  let bytes = 0
  const stack = [contact]
  const seen = new Set()
  while (stack.length > 0) {
    const value = stack.pop()
    if (typeof value === 'string') {
      bytes += value.length * 2
    } else if (Array.isArray(value)) {
      for (const item of value) stack.push(item)
    } else if (value && typeof value === 'object') {
      if (seen.has(value)) continue
      seen.add(value)
      for (const key of Object.keys(value)) stack.push(value[key])
    }
  }
  contactBytesCache.set(contact, bytes)
  return bytes
}

function contactsIn(snapshot) {
  const contacts = []
  if (!Array.isArray(snapshot)) return contacts
  for (const file of snapshot) {
    if (!file || !Array.isArray(file.contacts)) continue
    for (const contact of file.contacts) {
      if (contact && typeof contact === 'object') contacts.push(contact)
    }
  }
  return contacts
}

function track(step) {
  const contacts = contactsIn(step.snapshot)
  for (const contact of contacts) {
    const refs = contactRefs.get(contact) ?? 0
    if (refs === 0) retainedBytes += contactBytes(contact)
    contactRefs.set(contact, refs + 1)
  }
  step.contacts = contacts
}

function untrack(step) {
  if (!step.contacts) return
  for (const contact of step.contacts) {
    const refs = contactRefs.get(contact) ?? 0
    if (refs <= 1) {
      contactRefs.delete(contact)
      retainedBytes -= contactBytes(contact)
    } else {
      contactRefs.set(contact, refs - 1)
    }
  }
  step.contacts = null
}

function dropOldest() {
  const step = past.shift()
  if (step) untrack(step)
}

function dropOldestFuture() {
  const step = future.shift()
  if (step) untrack(step)
}

function trim() {
  while (past.length > LIMIT) dropOldest()
  while (future.length > LIMIT) dropOldestFuture()
  while (past.length > 1 && retainedBytes > HISTORY_BYTE_LIMIT) dropOldest()
  while (future.length > 1 && retainedBytes > HISTORY_BYTE_LIMIT) dropOldestFuture()
}

/** Record the state before an operation. A new action clears redo. */
export function push(label, snapshot) {
  const step = { label: normalizeLabel(label), snapshot }
  track(step)
  past.push(step)
  for (const old of future) untrack(old)
  future = []
  trim()
  refresh()
}

/** Returns the step to restore, or null when there is nothing to undo. */
export function undo(currentSnapshot) {
  const step = past.pop()
  if (!step) return null
  untrack(step)
  const current = { label: step.label, snapshot: currentSnapshot }
  track(current)
  future.push(current)
  trim()
  refresh()
  return step
}

/** Returns the step to restore, or null when there is nothing to redo. */
export function redo(currentSnapshot) {
  const step = future.pop()
  if (!step) return null
  untrack(step)
  const current = { label: step.label, snapshot: currentSnapshot }
  track(current)
  past.push(current)
  trim()
  refresh()
  return step
}

export function canUndo() {
  return past.length > 0
}

export function canRedo() {
  return future.length > 0
}

export function labels() {
  return { undo: topLabel(past), redo: topLabel(future) }
}

export function clear() {
  past = []
  future = []
  contactRefs.clear()
  retainedBytes = 0
  refresh()
}

/** Pure keyboard decision. Editable targets keep the browser's own undo. */
export function historyShortcut({
  key,
  ctrlKey,
  metaKey,
  shiftKey,
  altKey,
  tagName,
  isContentEditable,
} = {}) {
  if (!(ctrlKey || metaKey) || altKey) return null
  if (isContentEditable) return null
  const tag = String(tagName ?? '').toUpperCase()
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return null
  const pressed = String(key ?? '').toLowerCase()
  if (pressed === 'z') return shiftKey ? 'redo' : 'undo'
  if (pressed === 'y') return shiftKey ? null : 'redo'
  return null
}
