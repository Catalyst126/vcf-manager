<script>
  import { onMount, onDestroy } from 'svelte'

  export let items = []
  export let key = (item) => item.id
  export let estimate = 38
  export let overscan = 6
  export let threshold = 200
  export let fileId = ''

  let el = null
  let track = null
  let viewportHeight = 0
  let rows = []
  let totalHeight = 0
  let frame = 0
  const heights = new Map()

  export function getDropTarget() {
    return track
  }

  function heightOf(item) {
    return heights.get(key(item)) ?? estimate
  }

  function layout() {
    if (!el) return
    const scrollTop = el.scrollTop
    const useWindow = items.length > threshold
    const min = useWindow ? scrollTop - overscan * estimate : -Infinity
    const max = useWindow ? scrollTop + viewportHeight + overscan * estimate : Infinity
    const next = []
    if (heights.size === 0 && estimate > 0) {
      // Collapsed rows use the estimate, so only visit the visible window.
      const first = useWindow ? Math.max(0, Math.ceil(min / estimate) - 1) : 0
      const end = Math.min(items.length, Math.floor(max / estimate) + 1)
      for (let index = first; index < end; index += 1) {
        next.push({ item: items[index], top: index * estimate })
      }
      rows = next
      totalHeight = items.length * estimate
      return
    }

    let top = 0
    for (const item of items) {
      const height = heightOf(item)
      if (top + height >= min && top <= max) next.push({ item, top })
      top += height
    }
    rows = next
    totalHeight = top
  }

  function scheduleLayout() {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      layout()
    })
  }

  const rowObserver = new ResizeObserver((entries) => {
    let changed = false
    for (const entry of entries) {
      const rowKey = entry.target.dataset.rowKey
      const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.target.getBoundingClientRect().height
      if (height <= 0 || height === (heights.get(rowKey) ?? estimate)) continue
      if (height === estimate) heights.delete(rowKey)
      else heights.set(rowKey, height)
      changed = true
    }
    if (changed) scheduleLayout()
  })

  function measure(node) {
    const rowKey = node.dataset.rowKey
    rowObserver.observe(node, { box: 'border-box' })
    return {
      destroy() {
        rowObserver.unobserve(node)
        if (heights.delete(rowKey)) scheduleLayout()
      },
    }
  }

  $: if (items) {
    items
    scheduleLayout()
  }

  onMount(() => {
    const resize = new ResizeObserver(() => {
      viewportHeight = el?.clientHeight ?? 0
      scheduleLayout()
    })
    if (el) {
      resize.observe(el)
      viewportHeight = el.clientHeight
      layout()
    }
    return () => resize.disconnect()
  })

  onDestroy(() => {
    rowObserver.disconnect()
    heights.clear()
    if (frame) cancelAnimationFrame(frame)
  })
</script>

<div class="virtual-list" bind:this={el} data-file-id={fileId} on:scroll={scheduleLayout}>
  <div class="track" bind:this={track} data-file-id={fileId} style={`height:${totalHeight}px`}>
    {#each rows as row (key(row.item))}
      <div
        class="virtual-row"
        data-row-key={key(row.item)}
        data-contact-id={key(row.item)}
        style={`top:${row.top}px`}
        use:measure
      >
        <slot item={row.item} />
      </div>
    {/each}
    {#if items.length === 0}
      <div class="virtual-empty"><slot name="empty" /></div>
    {/if}
  </div>
</div>

<style>
  .virtual-list {
    flex: 1;
    overflow-y: auto;
    min-height: 0;
    position: relative;
    background: var(--row);
  }

  .track {
    position: relative;
    width: 100%;
    min-height: 100%;
  }

  .virtual-row {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
  }

  .virtual-empty {
    padding: 24px 16px;
    color: var(--text-faint);
  }
</style>
