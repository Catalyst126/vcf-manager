// download.js — triggers a client-side file save via a throwaway <a download>
// element and an object URL. No network involved; the bytes never leave
// this tab. Kept out of file-state.js so that module (and its Node-based
// verification scripts) never needs a DOM.

export function downloadTextFile(filename, text) {
  const blob = new Blob([text], { type: 'text/vcard;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
