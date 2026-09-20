// id.js — short unique ids for contacts and their sub-fields (tel/email/etc).
// Not cryptographic, just unique-enough within one browser session.
let counter = 1

export function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}`
}
