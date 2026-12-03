<script>
  import { onMount, onDestroy } from 'svelte'

  export let items = []
  export let key = (item) => item.id
  export let estimate = 38
  export let overscan = 6
  export let threshold = 200
  export let fileId = ''

  let el = null
  let viewportHeight = 0
  let scrollTop = 0
  let rows = []
  let totalHeight = 0
  let frame = 0
  const heights = new Map()

  export function getScroller() {
    return el
  }

  function heightOf(item) {
    return heights.get(key(item)) ?? estimate
  }

  function layout() {
    if (!el) return
    scrollTop = el.scrollTop
    const useWindow = items.length > threshold
    const min = useWindow ? scrollTop - overscan * estimate : -Infinity
    const max = useWindow ? scrollTop + viewportHeight + overscan * estimate : Infinity
    const next = []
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

  function onScroll() {
    scrollTop = el?.scrollTop ?? 0
    scheduleLayout()
  }

  function measure(node) {
    const rowKey = node.dataset.rowKey
    const observer = new ResizeObserver(() => {
      const height = node.getBoundingClientRect().height
      if (height > 0 && heights.get(rowKey) !== height) {
        heights.set(rowKey, height)
        scheduleLayout()
      }
    })
    observer.observe(node)
    return {
      destroy() {
        observer.disconnect()
        heights.delete(rowKey)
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
    if (frame) cancelAnimationFrame(frame)
  })
</script>

<div class="virtual-list" bind:this={el} data-file-id={fileId} on:scroll={onScroll}>
  <div class="track" style={`height:${totalHeight}px`}>
    {#each rows as row (key(row.item))}
      <div
        class="virtual-row"
        data-row-key={key(row.item)}
        data-contact-id={key(row.item)}
        style={`transform:translateY(${row.top}px)`}
        use:measure
      >
        <slot item={row.item} />
      </div>
    {/each}
  </div>
  {#if items.length === 0}
    <div class="virtual-empty"><slot name="empty" /></div>
  {/if}
</div>

<style>
  .virtual-list {
    flex: 1;
    overflow-y: auto;
    min-height: 0;
    position: relative;
  }

  .track {
    position: relative;
    width: 100%;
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
