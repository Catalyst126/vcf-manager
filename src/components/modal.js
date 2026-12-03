// Shared modal behaviour: focus on mount, Tab trap, top-only Escape,
// focus return, inert background and a page scroll lock.

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

export function createModalStack() {
  const layers = []
  return {
    push(layer) {
      layers.push(layer)
    },
    remove(layer) {
      const index = layers.indexOf(layer)
      if (index >= 0) layers.splice(index, 1)
    },
    isTop(layer) {
      return layers[layers.length - 1] === layer
    },
    size() {
      return layers.length
    },
  }
}

const modalStack = createModalStack()

export function hasOpenModal() {
  return modalStack.size() > 0
}

let rememberedTrigger = null

export function rememberModalTrigger(element) {
  rememberedTrigger = element ?? null
}

function takeModalTrigger() {
  const element = rememberedTrigger
  rememberedTrigger = null
  return element
}

// Reference-counted so stacked dialogs restore the background correctly.
const inertState = new Map()

function markInert(element) {
  let state = inertState.get(element)
  if (!state) {
    state = { count: 0, wasInert: element.inert }
    inertState.set(element, state)
  }
  state.count += 1
  element.inert = true
}

function unmarkInert(element) {
  const state = inertState.get(element)
  if (!state) return
  state.count -= 1
  if (state.count <= 0) {
    inertState.delete(element)
    element.inert = state.wasInert
  }
}

function markBackground(node) {
  const marked = []
  let current = node
  while (current?.parentElement) {
    const parent = current.parentElement
    for (const sibling of parent.children) {
      if (sibling === current) continue
      markInert(sibling)
      marked.push(sibling)
    }
    current = parent
  }
  return marked
}

function focusableInside(container) {
  return [...container.querySelectorAll(FOCUSABLE)].filter((element) => element.getClientRects().length > 0)
}

function focusDialog(dialog) {
  const first = focusableInside(dialog)[0]
  ;(first ?? dialog).focus()
}

let scrollLockCount = 0
let previousBodyOverflow = ''
let previousHtmlOverflow = ''

function lockScroll() {
  if (scrollLockCount === 0) {
    previousBodyOverflow = document.body.style.overflow
    previousHtmlOverflow = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
  }
  scrollLockCount += 1
}

function unlockScroll() {
  scrollLockCount -= 1
  if (scrollLockCount <= 0) {
    scrollLockCount = 0
    document.body.style.overflow = previousBodyOverflow
    document.documentElement.style.overflow = previousHtmlOverflow
  }
}

export function modal(node, onEscape) {
  const dialog = node.querySelector('[role="dialog"]') ?? node
  const remembered = takeModalTrigger()
  const active = document.activeElement
  const trigger =
    remembered?.isConnected
      ? remembered
      : active && active !== document.body && active.isConnected
        ? active
        : null
  const layer = { node, onEscape }
  const previousTabindex = dialog.getAttribute('tabindex')
  const marked = markBackground(node)

  if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1')
  modalStack.push(layer)
  lockScroll()

  function handleKeydown(event) {
    if (!modalStack.isTop(layer)) return

    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      layer.onEscape?.()
      return
    }

    if (event.key !== 'Tab') return
    const items = focusableInside(dialog)
    if (items.length === 0) {
      event.preventDefault()
      dialog.focus()
      return
    }
    const first = items[0]
    const last = items[items.length - 1]
    if (!dialog.contains(document.activeElement)) {
      event.preventDefault()
      first.focus()
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  node.addEventListener('keydown', handleKeydown)
  focusDialog(dialog)

  return {
    update(next) {
      layer.onEscape = next
    },
    destroy() {
      node.removeEventListener('keydown', handleKeydown)
      const wasTop = modalStack.isTop(layer)
      modalStack.remove(layer)
      unlockScroll()
      for (const element of marked) unmarkInert(element)
      if (previousTabindex === null) dialog.removeAttribute('tabindex')
      else dialog.setAttribute('tabindex', previousTabindex)
      if (!wasTop) return
      if (trigger?.isConnected) trigger.focus()
    },
  }
}

// Shared popover behaviour: focus moves inside, Escape closes, and focus
// returns to the trigger. Used by the file menus and the settings popover.
export function popover(node, onClose) {
  const trigger = document.activeElement
  const first = focusableInside(node)[0]

  function handleKeydown(event) {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    onClose()
  }

  node.addEventListener('keydown', handleKeydown)
  first?.focus()

  return {
    update(next) {
      onClose = next
    },
    destroy() {
      node.removeEventListener('keydown', handleKeydown)
      if (hasOpenModal()) return
      const active = document.activeElement
      if (active && active !== document.body && !node.contains(active)) return
      if (trigger?.isConnected) trigger.focus()
    },
  }
}
