// id.js — short unique ids for contacts and their sub-fields (tel/email/etc).
// The window and each worker need distinct namespaces for their counters.
const namespace = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)
let counter = 1

export function newId(prefix) {
  return `${prefix}-${namespace}-${(counter++).toString(36)}`
}
