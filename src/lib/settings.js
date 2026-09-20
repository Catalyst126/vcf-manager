// settings.js — small localStorage-backed settings object. Room to grow:
// anything added to DEFAULTS below is automatically persisted and merged
// with whatever's already in storage, so old saved settings never crash a
// newer build that adds more keys.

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
    return { ...DEFAULTS, ...stored }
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
