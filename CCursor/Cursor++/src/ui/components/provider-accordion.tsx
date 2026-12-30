import { Icon, ProviderTypeIcon } from './icons'
import { ModelsSection } from './models-section'
import { ProviderFields } from './provider-fields'

/** 单个 Provider 折叠面板 — 在 x-for="p in ..." 作用域内使用 */
export function ProviderAccordion() {
  return (
    <div class="acc" {...{ 'x-bind:class': '{ \'dirty\': $store.app.isDirty(p.id) }' }}>
      {/* Head — 始終可見 */}
      <div
        class="acc-head"
        role="button"
        tabindex={0}
        {...{ 'x-bind:aria-expanded': '!!$store.app.expanded[p.id]' }}
        {...{ 'x-on:click': '$store.app.toggleExpand(p.id)' }}
        {...{ 'x-on:keydown.enter.prevent': '$store.app.toggleExpand(p.id)' }}
        {...{ 'x-on:keydown.space.prevent': '$store.app.toggleExpand(p.id)' }}
      >
        <span class="acc-caret" {...{ 'x-bind:class': '{ \'open\': $store.app.expanded[p.id] }' }}><Icon name="chevron-right" size={12} /></span>
        <ProviderTypeIcon typeExpr="$store.app.getDraftOrOriginal(p.id).type" />
        <div class="acc-heading">
          <div class="acc-title-row">
            <span class="acc-title" {...{ 'x-text': '$store.app.getDraftOrOriginal(p.id).name || \'New provider\'' }}></span>
            <span class="acc-unsaved" x-show="$store.app.isDirty(p.id)">Unsaved</span>
          </div>
          <div class="acc-sub">
            <span class="acc-type" {...{ 'x-text': '$store.app.getDraftOrOriginal(p.id).type' }}></span>
            <span class="acc-meta" title="Enabled / total models" {...{ 'x-text': '$store.app.modelCountLabel(p.id) + \' models\'' }}></span>
          </div>
        </div>
        <span class="acc-sort" {...{ 'x-on:click.stop': '' }}>
          <button class="sort-btn" title="Move up" aria-label="Move up" {...{ 'x-on:click': '$store.app.moveProvider(p.id, -1)' }} {...{ 'x-show': 'pIdx > 0' }}><Icon name="chevron-up" size={12} /></button>
          <button class="sort-btn" title="Move down" aria-label="Move down" {...{ 'x-on:click': '$store.app.moveProvider(p.id, 1)' }} {...{ 'x-show': 'pIdx < $store.app.customProviders.length - 1' }}><Icon name="chevron-down" size={12} /></button>
        </span>
      </div>
      {/* Body — 可折叠 */}
      <div class="acc-body" {...{ 'x-show': '$store.app.expanded[p.id]' }} x-cloak>
        <ProviderFields />
        <ModelsSection />
        <div class="actions-bar">
          <button class="danger" {...{ 'x-on:click': '$store.app.deleteProvider(p.id)' }}>
            <Icon name="trash" size={13} />
            <span x-text="$store.app.isNewProvider(p.id) ? 'Discard' : 'Delete'"></span>
          </button>
          <button class="ghost" x-show="!$store.app.isNewProvider(p.id)" {...{ 'x-on:click': '$store.app.resetProvider(p.id)' }}>
            <Icon name="undo" size={13} />
            Reset
          </button>
          <button {...{ 'x-on:click': '$store.app.saveProvider(p.id)' }}>
            <Icon name="check" size={13} />
            <span x-text="$store.app.isNewProvider(p.id) ? 'Save provider' : 'Save'"></span>
          </button>
        </div>
      </div>
    </div>
  )
}
