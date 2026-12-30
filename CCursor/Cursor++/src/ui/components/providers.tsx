import { ProviderAccordion } from './provider-accordion'

/** Provider 列表容器 */
export function Providers() {
  return (
    <div>
      <template x-if="$store.app.customProviders.length === 0">
        <div class="cp-empty" role="img" aria-label="No custom providers yet">
          <svg viewBox="0 0 140 84" width="140" height="84" aria-hidden="true">
            <title>No custom providers yet</title>
            <defs>
              <linearGradient id="cp-empty-fade" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="currentColor" stop-opacity="0.10" />
                <stop offset="100%" stop-color="currentColor" stop-opacity="0" />
              </linearGradient>
            </defs>
            <rect x="12" y="10" width="116" height="64" rx="10" fill="url(#cp-empty-fade)" stroke="currentColor" stroke-opacity="0.22" stroke-width="1.2" stroke-dasharray="4 4" />
            <path d="M52 40h-6a8 8 0 0 1 0-16h6M88 40h6a8 8 0 0 0 0-16h-6M58 24v-7M70 24v-7M82 24v-7" fill="none" stroke="currentColor" stroke-opacity="0.55" stroke-width="2" stroke-linecap="round" />
            <rect x="58" y="24" width="24" height="12" rx="5" fill="none" stroke="currentColor" stroke-opacity="0.55" stroke-width="2" />
            <path d="M70 36v6" fill="none" stroke="currentColor" stroke-opacity="0.55" stroke-width="2" stroke-linecap="round" />
            <g transform="translate(102 54)">
              <circle r="10" fill="var(--vscode-editorWidget-background, #252526)" stroke="var(--tone-orange, #e8926b)" stroke-width="1.4" />
              <path d="M-4 0h8M0 -4v8" stroke="var(--tone-orange, #e8926b)" stroke-width="1.8" stroke-linecap="round" />
            </g>
            <circle cx="28" cy="28" r="2" fill="currentColor" fill-opacity="0.28" />
            <circle cx="34" cy="58" r="1.5" fill="currentColor" fill-opacity="0.22" />
            <circle cx="108" cy="24" r="1.8" fill="currentColor" fill-opacity="0.25" />
          </svg>
        </div>
      </template>
      <template x-for="(p, pIdx) in $store.app.customProviders" x-bind:key="p.id">
        <ProviderAccordion />
      </template>
    </div>
  )
}
