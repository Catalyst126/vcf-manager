<script>
  import { settings, updateSetting, DRAG_ACTIONS } from '../lib/settings.js'
  import { popover } from './modal.js'

  export let onClose = () => {}

  const LABELS = {
    copy: ['Copy', 'Dragged contacts are duplicated into the target file.'],
    move: ['Move', 'Dragged contacts are removed from the source file.'],
    ask: ['Ask each time', 'Choose Copy or Move on every drop.'],
  }

  function clickOutside(node) {
    function onDocMouseDown(e) {
      if (!node.contains(e.target)) onClose()
    }
    document.addEventListener('mousedown', onDocMouseDown)
    return { destroy: () => document.removeEventListener('mousedown', onDocMouseDown) }
  }
</script>

<div class="panel" use:clickOutside use:popover={onClose} role="dialog" aria-label="Settings">
  <div class="title">Settings</div>

  <fieldset>
    <legend>Drag action</legend>
    {#each DRAG_ACTIONS as action}
      {@const [label, hint] = LABELS[action]}
      <label class="option">
        <input
          type="radio"
          name="dragAction"
          value={action}
          checked={$settings.dragAction === action}
          on:change={() => updateSetting('dragAction', action)}
        />
        <span>
          <span class="option-label">{label}</span>
          <span class="option-hint">{hint}</span>
        </span>
      </label>
    {/each}
  </fieldset>
</div>

<style>
  .panel {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    width: 260px;
    background: var(--panel-raised);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
    padding: 12px 14px 14px;
    z-index: 20;
  }

  .title {
    font-weight: 600;
    font-size: 13px;
    margin-bottom: 10px;
  }

  fieldset {
    border: none;
    padding: 0;
    margin: 0;
  }

  legend {
    font-size: 11px;
    color: var(--text-faint);
    padding: 0;
    margin-bottom: 6px;
  }

  .option {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 6px 4px;
    border-radius: var(--radius);
    cursor: pointer;
  }

  .option:hover {
    background: var(--panel-alt);
  }

  .option input {
    margin-top: 3px;
    accent-color: var(--accent);
    flex-shrink: 0;
  }

  .option-label {
    display: block;
    color: var(--text);
    font-size: 13px;
  }

  .option-hint {
    display: block;
    color: var(--text-faint);
    font-size: 11.5px;
  }
</style>
