// settings.js — small localStorage-backed settings object. Only the keys in
// DEFAULTS are read back and validated, so old or tampered storage cannot
// inject arbitrary values.

import { writable } from 'svelte/store'

const STORAGE_KEY = 'vcard-manager:settings'

export const DRAG_ACTIONS = ['copy', 'move', 'ask']

const DEFAULTS = {
  dragAction: 'copy', // 'copy' | 'move' | 'ask'
}

function load() {
  if (typeof localStorage === 'undefined') return { ...DEFAULTS }
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
      return { ...DEFAULTS }
    }
    return {
      dragAction: DRAG_ACTIONS.includes(stored.dragAction)
        ? stored.dragAction
        : DEFAULTS.dragAction,
    }
  } catch {
    return { ...DEFAULTS }
  }
}

export const settings = writable(load())

settings.subscribe((value) => {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
  } catch {
    // storage unavailable (private browsing, quota, etc.) — settings still
    // work for the session, they just won't survive a reload
  }
})

export function updateSetting(key, value) {
  settings.update((current) => ({ ...current, [key]: value }))
}
