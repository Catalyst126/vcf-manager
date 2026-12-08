let worker
let nextId = 0
const pending = new Map()

function startWorker() {
  const instance = new Worker(new URL('./analysis.worker.js', import.meta.url), { type: 'module' })
  instance.onmessage = ({ data: { id, value, error } }) => {
    const request = pending.get(id)
    if (!request) return
    pending.delete(id)
    if (error) request.reject(new Error(error))
    else request.resolve(value)
  }
  instance.onerror = () => {
    instance.terminate()
    worker = undefined
    for (const request of pending.values()) request.reject(new Error('The background task could not run.'))
    pending.clear()
  }
  return instance
}

export function runAnalysis(operation, args, transfer = []) {
  return new Promise((resolve, reject) => {
    worker ??= startWorker()
    const id = ++nextId
    pending.set(id, { resolve, reject })
    try {
      worker.postMessage({ id, operation, args }, transfer)
    } catch (error) {
      pending.delete(id)
      reject(error)
    }
  })
}
