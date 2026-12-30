import { Icon } from './icons'
import { ProviderAccordion } from './provider-accordion'

/** Provider 列表容器 */
export function Providers() {
  return (
    <div>
      <template x-if="$store.app.customProviders.length === 0">
        <div class="empty">
          No custom providers configured. Click
          <b class="inline-action">
            <Icon name="plus" size={11} />
            Add
          </b>
          {' '}
          to add Anthropic or OpenAI-compatible.
        </div>
      </template>
      <template x-for="(p, pIdx) in $store.app.customProviders" x-bind:key="p.id">
        <ProviderAccordion />
      </template>
    </div>
  )
}
