// history.js
// Pure undo/redo stack for file snapshots. No DOM and no store access:
// file-state.js supplies the current snapshot to undo()/redo() and applies
// the returned snapshot. Snapshots share contact objects with the live state,
// so a step is cheap even for a file with thousands of contacts.

import { writable } from 'svelte/store'

const LIMIT = 50

let past = []
let future = []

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

/** Record the state before an operation. A new action clears redo. */
export function push(label, snapshot) {
  past.push({ label: normalizeLabel(label), snapshot })
  if (past.length > LIMIT) past.splice(0, past.length - LIMIT)
  future = []
  refresh()
}

/** Returns the step to restore, or null when there is nothing to undo. */
export function undo(currentSnapshot) {
  const step = past.pop()
  if (!step) return null
  future.push({ label: step.label, snapshot: currentSnapshot })
  refresh()
  return step
}

/** Returns the step to restore, or null when there is nothing to redo. */
export function redo(currentSnapshot) {
  const step = future.pop()
  if (!step) return null
  past.push({ label: step.label, snapshot: currentSnapshot })
  if (past.length > LIMIT) past.splice(0, past.length - LIMIT)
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
