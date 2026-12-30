import { Icon } from './icons'
import { ModelCard } from './model-card'

/** Models 子区域 — 在 provider accordion body 内 */
export function ModelsSection() {
  return (
    <div class="models-section" style="position:relative">
      {/* Loading 遮罩 */}
      <template {...{ 'x-if': '$store.app.remoteModels[p.id] && $store.app.remoteModels[p.id].loading' }}>
        <div class="models-loading-overlay">
          <span class="models-loading-spinner">
            <span class="ac-spinner"></span>
            Fetching models...
          </span>
        </div>
      </template>

      <div class="models-header">
        <span class="models-title" title="Enabled / total models">
          <Icon name="cube" tone="violet" />
          <span {...{ 'x-text': '\'Models (\' + $store.app.modelCountLabel(p.id) + \')\'' }}></span>
        </span>
        <span class="models-header-actions">
          <button class="tiny secondary" {...{ 'x-on:click': '$store.app.fetchRemoteModels(p.id)' }}>
            <Icon name="cloud-down" size={13} tone="cyan" />
            Fetch
          </button>
          <button class="tiny secondary" {...{ 'x-on:click': '$store.app.addModel(p.id)' }}>
            <Icon name="cube-plus" size={13} tone="orange" />
            Add Model
          </button>
        </span>
      </div>

      {/* Remote models 结果面板 */}
      <template {...{ 'x-if': '$store.app.remoteModels[p.id] && $store.app.remoteModels[p.id].models && $store.app.remoteModels[p.id].models.length > 0' }}>
        <div class="remote-models-panel">
          <div class="remote-models-header">
            <span class="remote-models-title">
              <Icon name="cloud-down" size={13} tone="cyan" />
              <span {...{ 'x-text': '\'Available (\' + $store.app.filteredRemoteModels(p.id).length + (\' / \' + $store.app.remoteModels[p.id].models.length) + \')\'' }}></span>
            </span>
            <input
              type="search"
              class="remote-models-filter"
              placeholder="Filter models…"
              aria-label="Filter available models"
              x-bind:value="$store.app.remoteModels[p.id].filterText || ''"
              x-on:input="$store.app.setRemoteModelFilter(p.id, $event.target.value)"
            />
            <button class="icon-btn" title="Close" aria-label="Close available models" {...{ 'x-on:click': '$store.app.dismissRemoteModels(p.id)' }}><Icon name="close" size={12} /></button>
          </div>
          <div class="remote-models-list">
            <template {...{ 'x-for': 'rm in $store.app.filteredRemoteModels(p.id)', 'x-bind:key': 'rm.id' }}>
              <button
                type="button"
                class="remote-model-item"
                x-bind:title={`rm.id + (rm.source ? ' · auto: ' + rm.source : '')`}
                {...{ 'x-on:click': '$store.app.applyRemoteModel(p.id, rm)' }}
              >
                <Icon name="cube" size={12} />
                <span class="truncate remote-model-id" x-text="rm.id"></span>
                <span
                  class="remote-model-meta"
                  x-show="rm.contextLimit || rm.thinking || rm.supportsImages || rm.supportsAgent"
                  x-text="(rm.contextLimit ? $store.app.fmtCtx(rm.contextLimit) : '') + (rm.thinking ? ' · think' : '') + (rm.supportsImages ? ' · img' : '') + (rm.supportsAgent ? ' · tools' : '')"
                >
                </span>
              </button>
            </template>
          </div>
        </div>
      </template>

      <template {...{ 'x-if': '!$store.app.getDraft(p.id).models || $store.app.getDraft(p.id).models.length === 0' }}>
        <div class="model-empty">
          No models. Click
          {' '}
          <b class="inline-action">
            <Icon name="cube-plus" size={12} />
            Add Model
          </b>
          {' '}
          or
          {' '}
          <b class="inline-action">
            <Icon name="cloud-down" size={12} />
            Fetch
          </b>
          {' '}
          to get started.
        </div>
      </template>
      <template {...{ 'x-for': 'm in ($store.app.getDraft(p.id).models || [])', 'x-bind:key': 'm.id' }}>
        <ModelCard />
      </template>
    </div>
  )
}
