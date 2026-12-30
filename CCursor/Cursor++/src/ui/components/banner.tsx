import { BrandMark, Icon } from './icons'

/** BYOK 模式横幅 */
export function Banner() {
  return (
    <div
      x-show="$store.app.state"
      class="byok-banner"
      {...{ 'x-bind:class': '$store.app.state?.byokMode ? "is-on" : "is-off"' }}
    >
      <BrandMark />
      <div class="byok-label">
        <span class="byok-title" x-text="$store.app.state?.byokMode ? 'BYOK Mode: ON' : 'BYOK Mode: OFF'"></span>
        <span class="byok-hint" x-text="$store.app.state?.byokMode ? 'Using your own providers from providers.json' : 'Passing through to official Cursor backend'"></span>
      </div>
      <button
        x-bind:class="$store.app.state?.byokMode ? 'on' : 'off'"
        x-on:click="$store.app.requestToggleByok()"
      >
        <Icon name="swap" size={13} class="when-on" />
        <Icon name="plug" size={13} class="when-off" />
        <span x-text="$store.app.state?.byokMode ? 'Switch to Official' : 'Enable BYOK'"></span>
      </button>
    </div>
  )
}
