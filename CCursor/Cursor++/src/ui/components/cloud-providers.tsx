import type { BrandName } from './brand-icons'
import type { IconName, IconTone } from './icons'
import { BrandIcon, Icon } from './icons'

const CLOUD_CARDS: ReadonlyArray<{
  type: string
  name: string
  subtitle: string
  brand?: BrandName
  icon?: IconName
  tone: IconTone
  external?: boolean
  connectLabel?: string
}> = [
  {
    type: 'claude-agent',
    name: 'Claude Agent (Claude Code)',
    subtitle: 'Uses the local claude CLI and your Claude subscription',
    brand: 'claude',
    tone: 'orange',
    external: true,
    connectLabel: 'Check login',
  },
  {
    type: 'chatgpt',
    name: 'ChatGPT / Codex',
    subtitle: 'Sign in with ChatGPT — uses your OpenAI subscription',
    brand: 'openai',
    tone: 'green',
  },
  {
    type: 'ollama-cloud',
    name: 'Ollama Cloud',
    subtitle: 'API key from ollama.com — runs cloud-hosted Ollama models',
    brand: 'ollama',
    tone: 'teal',
    connectLabel: 'Save key',
  },
]

const KEY_REVEAL_DATA = `{ showKey: false, copied: false, copyKey() { const el = this.$refs.keyInput; const v = el?.value || ''; if (!v) return; const done = () => { this.copied = true; clearTimeout(this.copiedTimer); this.copiedTimer = setTimeout(() => { this.copied = false }, 1200) }; if (navigator.clipboard?.writeText) { navigator.clipboard.writeText(v).then(done, () => { el.select(); document.execCommand('copy'); done() }) } else { el.select(); document.execCommand('copy'); done() } } }`

export function CloudProviders() {
  return (
    <div class="cloud-list">
      <div class="quota-note is-error" x-show="$store.app.quotaError" x-text="'Quota unavailable: ' + ($store.app.quotaError || '')"></div>
      {CLOUD_CARDS.map(card => (
        <div class={`cloud-card cloud-${card.type}`} key={card.type}>
          <div class="cloud-head">
            <span class={`cloud-glyph tone-${card.tone}`}>
              {card.brand ? <BrandIcon name={card.brand} size={18} /> : card.icon && <Icon name={card.icon} size={18} />}
            </span>
            <div class="cloud-heading">
              <span class="cloud-name">{card.name}</span>
              <span class="cloud-sub">{card.subtitle}</span>
            </div>
            <span class="cloud-pill is-on" x-show={`$store.app.cloudStatus('${card.type}').connected`}>
              <span class="status-dot online"></span>
              Connected
            </span>
            <span class="cloud-pill" x-show={`!$store.app.cloudStatus('${card.type}').connected`}>
              Not connected
            </span>
          </div>

          <div class="cloud-account" x-show={`$store.app.cloudStatus('${card.type}').connected && $store.app.cloudAccountLabel('${card.type}')`}>
            <Icon name="tag" size={12} tone="teal" />
            <span x-text={`$store.app.cloudAccountLabel('${card.type}')`}></span>
          </div>

          <div class="cloud-quota" x-show={`$store.app.cloudStatus('${card.type}').connected`} x-cloak>
            <template x-if={`$store.app.quotaFor('${card.type}')?.windows?.length`}>
              <div>
                <div class="cloud-quota-head">
                  <span class="cloud-quota-plan" x-text={`$store.app.quotaPlan('${card.type}') || 'Usage'`}></span>
                  <button
                    type="button"
                    class="tiny ghost quota-refresh"
                    title="Refresh this provider's quota"
                    aria-label="Refresh quota"
                    x-bind:disabled="$store.app.quotaLoading"
                    x-on:click={`$store.app.requestQuota(true, '${card.type}')`}
                  >
                    <span x-show={`$store.app.quotaLoadingProvider !== '${card.type}'`}><Icon name="undo" size={11} /></span>
                    <span class="ac-spinner" x-show={`$store.app.quotaLoadingProvider === '${card.type}'`}></span>
                    <span x-text={`$store.app.quotaLoadingProvider === '${card.type}' ? 'Refreshing…' : 'Refresh'`}></span>
                  </button>
                </div>
                <template x-for={`w in $store.app.quotaFor('${card.type}').windows`} x-bind:key="w.key">
                  <div class="quota-row">
                    <div class="quota-row-head">
                      <span class="quota-label" x-text={`$store.app.quotaWindowLabel('${card.type}', w)`}></span>
                      <span class="quota-reset" x-show="w.resetsAt" x-text="$store.app.fmtQuotaReset(w.resetsAt)"></span>
                    </div>
                    <div class="quota-bar-row">
                      <div class="quota-track">
                        <div class="quota-fill" x-bind:style="'width: ' + $store.app.quotaUsedPercent(w) + '%'"></div>
                      </div>
                      <span class="quota-pct" x-text={`$store.app.quotaUsedPercent(w) + '% used'`}></span>
                    </div>
                  </div>
                </template>
                <div class="quota-note" x-show={`$store.app.quotaFor('${card.type}')?.stale`}>Cached reading. Refresh is rate limited.</div>
              </div>
            </template>
            <div
              class="quota-note is-error"
              x-show={`$store.app.quotaFor('${card.type}')?.error && !$store.app.quotaFor('${card.type}')?.windows?.length`}
              x-text={`$store.app.quotaFor('${card.type}')?.error`}
            >
            </div>
            <div class="quota-note" x-show={`!$store.app.quotaFor('${card.type}') && $store.app.quotaLoading`}>Checking quota…</div>
          </div>

          <div class="cloud-actions" x-show={`$store.app.cloudStatus('${card.type}').connected`}>
            <button
              type="button"
              class="tiny secondary"
              x-bind:disabled={`!!$store.app.cloudRefreshing['${card.type}']`}
              x-on:click={`$store.app.refreshCloudModels('${card.type}')`}
            >
              <Icon name="cloud-down" size={13} tone="cyan" />
              <span x-text={`$store.app.cloudRefreshing['${card.type}'] ? 'Refreshing…' : 'Refresh models'`}></span>
            </button>
            <button
              type="button"
              class="tiny secondary"
              x-on:click={`$store.app.toggleCloudModels('${card.type}')`}
              x-bind:aria-expanded={`!!$store.app.cloudOpenModels['${card.type}']`}
            >
              <Icon name="cube" size={13} tone="violet" />
              <span x-text={`'Models (' + (($store.app.cloudProviderEntry('${card.type}')?.models || []).length) + ')'`}></span>
            </button>
            {!card.external && (
              <button
                type="button"
                class="tiny danger"
                x-on:click={`$store.app.requestCloudDisconnect('${card.type}')`}
              >
                <Icon name="undo" size={13} />
                Disconnect
              </button>
            )}
          </div>

          <div class="cloud-models" x-show={`$store.app.cloudOpenModels['${card.type}'] && $store.app.cloudStatus('${card.type}').connected`} x-cloak>
            <template x-for={`m in ($store.app.cloudProviderEntry('${card.type}')?.models || [])`} x-bind:key="m.id">
              <div class="cloud-model-row">
                <span class="cloud-model-glyph" x-bind:class="{ 'is-on': m.defaultOn === true }"><Icon name="cube" size={12} tone="violet" /></span>
                <span class="cloud-model-name" x-text="m.displayName || m.apiModel"></span>
                <span class="cloud-model-id" x-text="m.apiModel"></span>
              </div>
            </template>
            <div class="cloud-model-empty" x-show={`($store.app.cloudProviderEntry('${card.type}')?.models || []).length === 0`}>No models yet. Click Refresh models to load them.</div>
          </div>

          <div class="cloud-pending" x-show={`!!$store.app.cloudPending['${card.type}']`} x-cloak>
            <div class="cloud-pending-title">
              <span class="ac-spinner"></span>
              <span x-text={`$store.app.cloudPending['${card.type}']?.mode === 'device' ? 'Waiting for device authorization…' : 'Waiting for browser sign-in…'`}></span>
            </div>
            <div class="cloud-pending-hint" x-text={`$store.app.cloudPending['${card.type}']?.instructions || ''`}></div>
            <div class="cloud-device-code" x-show={`$store.app.cloudPending['${card.type}']?.userCode`}>
              <code x-text={`$store.app.cloudPending['${card.type}']?.userCode || ''`}></code>
            </div>
            <div class="cloud-pending-actions">
              <button
                type="button"
                class="tiny secondary"
                x-on:click={`$store.app.openCloudUrl($store.app.cloudPending['${card.type}']?.url || '')`}
              >
                <Icon name="link" size={12} tone="cyan" />
                Open page
              </button>
              <button type="button" class="tiny ghost" x-on:click={`$store.app.cancelCloud('${card.type}')`}>
                <Icon name="close" size={12} />
                Cancel
              </button>
            </div>
          </div>

          {card.type === 'ollama-cloud' && (
            <div class="cloud-key-form" x-show={`!$store.app.cloudStatus('${card.type}').connected && !$store.app.cloudPending['${card.type}']`}>
              <div class="input-reveal has-copy" x-data={KEY_REVEAL_DATA}>
                <input
                  type="password"
                  x-ref="keyInput"
                  aria-label="Ollama Cloud API key"
                  placeholder="Paste your Ollama Cloud API key"
                  autocomplete="off"
                  x-bind:type="showKey ? 'text' : 'password'"
                  x-bind:value={`$store.app.cloudKeyDraft['${card.type}'] || ''`}
                  x-on:input={`$store.app.setCloudKeyDraft('${card.type}', $event.target.value)`}
                />
                <button
                  type="button"
                  class="reveal-btn copy-btn"
                  x-bind:class="{ copied }"
                  x-on:click="copyKey()"
                  title="Copy key"
                  aria-label="Copy key"
                >
                  <span class="copy-idle"><Icon name="copy" size={13} /></span>
                  <span class="copy-done"><Icon name="check" size={13} /></span>
                </button>
                <button
                  type="button"
                  class="reveal-btn"
                  x-on:click="showKey = !showKey"
                  title="Toggle visibility"
                  aria-label="Toggle visibility"
                  x-bind:aria-pressed="showKey"
                >
                  <Icon name="eye" size={13} class="when-hidden" />
                  <Icon name="eye-off" size={13} class="when-shown" />
                </button>
              </div>
              <div class="cloud-key-actions">
                <button type="button" class="tiny ghost" x-on:click="$store.app.openCloudUrl('https://ollama.com/settings/keys')">
                  <Icon name="link" size={12} tone="cyan" />
                  Get API key
                </button>
                <button
                  type="button"
                  x-bind:disabled={`!!$store.app.cloudConnecting['${card.type}'] || !($store.app.cloudKeyDraft['${card.type}'] || '').trim()`}
                  x-on:click={`$store.app.connectCloudWithKey('${card.type}')`}
                >
                  <Icon name="key" size={13} tone="amber" />
                  <span x-text={`$store.app.cloudConnecting['${card.type}'] ? 'Checking key…' : 'Save key'`}></span>
                </button>
              </div>
            </div>
          )}

          {card.external && (
            <div class="cloud-cli-hint" x-show={`!$store.app.cloudStatus('${card.type}').connected`}>
              Install Claude Code and run
              {' '}
              <code>claude auth login</code>
              {' '}
              once in a terminal, then click Check login.
            </div>
          )}

          <div
            class="cloud-actions"
            x-show={`!$store.app.cloudStatus('${card.type}').connected && !$store.app.cloudPending['${card.type}'] && '${card.type}' !== 'ollama-cloud'`}
          >
            <button
              type="button"
              x-bind:disabled={`!!$store.app.cloudConnecting['${card.type}']`}
              x-on:click={`$store.app.connectCloud('${card.type}')`}
            >
              <Icon name="key" size={13} tone="amber" />
              <span x-text={`$store.app.cloudConnecting['${card.type}'] ? 'Starting…' : ${JSON.stringify(card.connectLabel || 'Sign in')}`}></span>
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}
