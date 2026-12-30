import type { BrandName } from './brand-icons'
import type { IconName, IconTone } from './icons'
import { CustomSelect } from './custom-select'
import { BrandIcon, Icon } from './icons'
import { Modal } from './modal'

interface SearchProvider {
  type: string
  brand?: BrandName
  icon?: IconName
  tone: IconTone
  name: string
  needsKey: boolean
  hint: string
}

interface FetchProvider {
  type: string
  brand?: BrandName
  icon?: IconName
  tone: IconTone
  name: string
  hint: string
}

const SEARCH_PROVIDERS: readonly SearchProvider[] = [
  { type: 'duckduckgo', brand: 'duckduckgo', tone: 'orange', name: 'DuckDuckGo', needsKey: false, hint: 'Free, no API key needed' },
  { type: 'exa', icon: 'constellation', tone: 'violet', name: 'Exa', needsKey: true, hint: 'Semantic search — 1,000 free/month' },
  { type: 'tavily', icon: 'telescope', tone: 'cyan', name: 'Tavily', needsKey: true, hint: 'LLM-optimized — 1,000 free/month' },
  { type: 'brave', brand: 'brave', tone: 'red', name: 'Brave Search', needsKey: true, hint: 'Independent index — ~1,000 free/month' },
  { type: 'jina', icon: 'link', tone: 'teal', name: 'Jina', needsKey: true, hint: 'Full content extraction — 10M free tokens' },
  { type: 'firecrawl', icon: 'flame', tone: 'amber', name: 'Firecrawl', needsKey: true, hint: 'Scrape + search — self-hostable' },
  { type: 'serper', icon: 'rank', tone: 'green', name: 'Serper', needsKey: true, hint: 'Google Search API' },
  { type: 'bocha', icon: 'waves', tone: 'blue', name: 'Bocha', needsKey: true, hint: 'Web search with summaries' },
  { type: 'searxng', brand: 'searxng', tone: 'pink', name: 'SearXNG', needsKey: false, hint: 'Self-hosted metasearch — Base URL required' },
]

const FETCH_PROVIDERS: readonly FetchProvider[] = [
  { type: 'builtin', icon: 'package', tone: 'green', name: 'Built-in (supermarkdown)', hint: 'Local HTML→Markdown, zero config' },
  { type: 'jina', icon: 'link', tone: 'teal', name: 'Jina Reader', hint: 'r.jina.ai — handles JS-rendered pages' },
  { type: 'firecrawl', icon: 'flame', tone: 'amber', name: 'Firecrawl', hint: 'Scrape API — self-hostable' },
]

const KEY_REVEAL_DATA = `{ showKey: false, copied: false, copyKey() { const el = this.$refs.keyInput; const v = el?.value || ''; if (!v) return; const done = () => { this.copied = true; clearTimeout(this.copiedTimer); this.copiedTimer = setTimeout(() => { this.copied = false }, 1200) }; if (navigator.clipboard?.writeText) { navigator.clipboard.writeText(v).then(done, () => { el.select(); document.execCommand('copy'); done() }) } else { el.select(); document.execCommand('copy'); done() } } }`

/** API-key input with show/hide and copy buttons. */
function KeyRevealInput(props: { ariaLabel: string, placeholder: string, valueExpr: string, inputExpr: string }) {
  return (
    <div class="input-reveal has-copy" x-data={KEY_REVEAL_DATA}>
      <input
        type="password"
        x-ref="keyInput"
        aria-label={props.ariaLabel}
        placeholder={props.placeholder}
        x-bind:type="showKey ? 'text' : 'password'"
        x-bind:value={props.valueExpr}
        x-on:input={props.inputExpr}
        autocomplete="off"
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
  )
}

/** Panel summary of connected search/fetch providers, with the Configure action. */
export function WebToolsSummary() {
  return (
    <div class="utility-summary web-tools-summary">
      <div class="utility-summary-text wt-summary-lines">
        <div class="wt-summary-line">
          <span class="wt-summary-label">Search</span>
          <span class="wt-summary-none" x-show="!$store.app.hasEnabledSearchProvider()">None enabled</span>
          {SEARCH_PROVIDERS.map(sp => (
            <span class="wt-summary-chip" key={sp.type} x-show={`$store.app.isSearchProviderEnabled('${sp.type}')`}>
              {sp.brand ? <BrandIcon name={sp.brand} size={13} tone={sp.tone} /> : sp.icon && <Icon name={sp.icon} size={13} tone={sp.tone} />}
              <span class="truncate">{sp.name}</span>
            </span>
          ))}
        </div>
        <div class="wt-summary-line">
          <span class="wt-summary-label">Fetch</span>
          {FETCH_PROVIDERS.map(fp => (
            <span class="wt-summary-chip" key={fp.type} x-show={`$store.app.webTools?.fetch?.provider === '${fp.type}'`}>
              {fp.brand ? <BrandIcon name={fp.brand} size={13} tone={fp.tone} /> : fp.icon && <Icon name={fp.icon} size={13} tone={fp.tone} />}
              <span class="truncate">{fp.name}</span>
            </span>
          ))}
        </div>
      </div>
      <button
        type="button"
        class="tiny secondary"
        x-on:click="$store.app.webToolsOpen = true"
        title="Configure search and fetch providers"
      >
        <Icon name="globe-search" size={12} tone="blue" />
        Configure
      </button>
    </div>
  )
}

function SearchTest() {
  const names = Object.fromEntries(SEARCH_PROVIDERS.map(p => [p.type, p.name]))
  return (
    <div
      x-data={JSON.stringify({ names })}
      x-init="$watch('[$store.app.webToolsOpen, $store.app.webTools, $store.app.searchTestQuery]', () => $store.app.searchTest = {})"
    >
      <div class="row search-test-bar">
        <label for="search-test-query">
          <Icon name="flask" size={13} tone="green" />
          Test Search
        </label>
        <input
          id="search-test-query"
          type="text"
          x-model="$store.app.searchTestQuery"
          {...{ 'x-on:keydown.enter.prevent': '$store.app.testWebSearch()' }}
        />
        <button
          type="button"
          title="Test every enabled provider without saving"
          x-bind:disabled="!!$store.app.searchTest.requestId || !$store.app.searchTestQuery.trim() || !$store.app.webTools?.search"
          x-on:click="$store.app.testWebSearch()"
          x-bind:aria-busy="!!$store.app.searchTest.requestId"
        >
          <Icon name="play" size={12} class="when-idle" />
          <span class="ac-spinner when-busy"></span>
          <span x-text="$store.app.searchTest.requestId ? 'Testing…' : 'Test'">Test</span>
        </button>
      </div>
      <div class="search-test-report" role="status">
        <div class="err" x-show="$store.app.searchTest.error" x-text="$store.app.searchTest.error"></div>
        <template x-for="(d, i) in ($store.app.searchTest.result?.diagnostics || [])" x-bind:key="i">
          <div x-bind:class="{ err: !d.ok }">
            <strong x-text="(names[d.provider] || d.provider) + (d.ok ? ' · OK' : ' · Failed')"></strong>
            <span x-text="' · ' + d.elapsedMs + ' ms · '"></span>
            <span x-text="d.ok ? d.count + (d.count === 1 ? ' result' : ' results') + (d.topDomain ? ' · ' + d.topDomain : '') : d.error"></span>
          </div>
        </template>
        <strong x-show="$store.app.searchTest.result" x-text="'Merged results: ' + ($store.app.searchTest.result?.total ?? 0)"></strong>
      </div>
    </div>
  )
}

export function WebToolsDialog() {
  return (
    <Modal showExpr="$store.app.webToolsOpen" title="Web Tools" icon="globe-search" tone="blue">
      <div class="wt-tabs">
        <button
          class="wt-tab"
          x-bind:class="{ active: $store.app.webToolsTab === 'search' }"
          x-on:click="$store.app.webToolsTab = 'search'"
        >
          <Icon name="search" tone="blue" />
          Search
        </button>
        <button
          class="wt-tab"
          x-bind:class="{ active: $store.app.webToolsTab === 'fetch' }"
          x-on:click="$store.app.webToolsTab = 'fetch'"
        >
          <Icon name="page-down" tone="teal" />
          Fetch
        </button>
      </div>

      {/* ── Search Tab ── */}
      <div x-show="$store.app.webToolsTab === 'search'">
        <SearchTest />
        <div class="search-providers">
          {SEARCH_PROVIDERS.map(sp => (
            <div class={`search-provider-card${(sp.needsKey || sp.type === 'searxng') ? ' has-key' : ''}`} key={sp.type} title={sp.hint}>
              <div class="search-provider-row">
                {sp.brand ? <BrandIcon name={sp.brand} size={16} tone={sp.tone} /> : sp.icon && <Icon name={sp.icon} size={16} tone={sp.tone} />}
                <div class="search-provider-info">
                  <span class="search-provider-name">{sp.name}</span>
                  <span class="search-provider-hint">{sp.hint}</span>
                </div>
                <label class="qs-switch">
                  <input
                    type="checkbox"
                    x-bind:checked={`$store.app.isSearchProviderEnabled('${sp.type}')`}
                    x-on:change={`$store.app.toggleSearchProvider('${sp.type}', $event.target.checked)`}
                  />
                  <span class="qs-switch-track"></span>
                  <span class="qs-switch-knob"></span>
                </label>
              </div>
              {(sp.needsKey || sp.type === 'searxng') && (
                <div class="search-provider-key" x-show={`$store.app.isSearchProviderEnabled('${sp.type}')`}>
                  <KeyRevealInput
                    ariaLabel={`${sp.name} API key`}
                    placeholder={sp.needsKey ? 'API Key' : 'API Key (optional)'}
                    valueExpr={`$store.app.getSearchProviderKey('${sp.type}')`}
                    inputExpr={`$store.app.setSearchProviderKey('${sp.type}', $event.target.value)`}
                  />
                  {(sp.type === 'firecrawl' || sp.type === 'searxng') && (
                    <input
                      type="text"
                      aria-label={`${sp.name} base URL`}
                      placeholder={sp.type === 'searxng' ? 'Base URL (required, https://...)' : 'Base URL (optional, default: api.firecrawl.dev)'}
                      x-bind:value={`$store.app.getSearchProviderBaseUrl('${sp.type}')`}
                      x-on:input={`$store.app.setSearchProviderBaseUrl('${sp.type}', $event.target.value)`}
                      style="margin-top:4px"
                    />
                  )}
                </div>
              )}
            </div>
          ))}
          <div class="search-options">
            <label class="check" title="Search all enabled providers in parallel and merge results">
              <input
                type="checkbox"
                x-bind:checked="$store.app.webTools?.search?.parallel === true"
                x-on:change="$store.app.setSearchOption('parallel', $event.target.checked)"
              />
              {' Parallel Search'}
            </label>
            <div class="search-max-results">
              <label>Max Results</label>
              <CustomSelect
                valueExpr="String($store.app.webTools?.search?.maxResults || 5)"
                changeExpr="$store.app.setSearchOption('maxResults', Number($value))"
                options={[
                  { value: '5', label: '5' },
                  { value: '10', label: '10' },
                  { value: '15', label: '15' },
                  { value: '20', label: '20' },
                  { value: '25', label: '25' },
                ]}
              />
            </div>
          </div>
        </div>
      </div>

      {/* ── Fetch Tab ── */}
      <div x-show="$store.app.webToolsTab === 'fetch'">
        <div class="fetch-providers">
          {FETCH_PROVIDERS.map(fp => (
            <div class="fetch-provider-card" key={fp.type} title={fp.hint}>
              <label class="fetch-provider-row">
                <input
                  type="radio"
                  name="fetch-provider"
                  value={fp.type}
                  x-bind:checked={`$store.app.webTools?.fetch?.provider === '${fp.type}'`}
                  x-on:change={`$store.app.setFetchProvider('${fp.type}')`}
                />
                {fp.brand ? <BrandIcon name={fp.brand} size={16} tone={fp.tone} /> : fp.icon && <Icon name={fp.icon} size={16} tone={fp.tone} />}
                <span class="search-provider-name">{fp.name}</span>
              </label>
              <div class="fetch-provider-hint">{fp.hint}</div>
              {fp.type === 'jina' && (
                <div class="search-provider-key" x-show="$store.app.webTools?.fetch?.provider === 'jina'">
                  <KeyRevealInput
                    ariaLabel="Jina API key"
                    placeholder="API Key (optional)"
                    valueExpr="$store.app.webTools?.fetch?.jina?.apiKey || ''"
                    inputExpr="$store.app.setFetchKey('jina', 'apiKey', $event.target.value)"
                  />
                </div>
              )}
              {fp.type === 'firecrawl' && (
                <div class="search-provider-key" x-show="$store.app.webTools?.fetch?.provider === 'firecrawl'">
                  <KeyRevealInput
                    ariaLabel="Firecrawl API key"
                    placeholder="API Key"
                    valueExpr="$store.app.webTools?.fetch?.firecrawl?.apiKey || ''"
                    inputExpr="$store.app.setFetchKey('firecrawl', 'apiKey', $event.target.value)"
                  />
                  <input
                    type="text"
                    aria-label="Firecrawl base URL"
                    placeholder="Base URL (optional, default: api.firecrawl.dev)"
                    x-bind:value="$store.app.webTools?.fetch?.firecrawl?.baseUrl || ''"
                    x-on:input="$store.app.setFetchKey('firecrawl', 'baseUrl', $event.target.value)"
                    style="margin-top:4px"
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div class="search-dialog-actions">
        <button x-on:click="$store.app.saveWebTools()">
          <Icon name="check" size={13} />
          Save
        </button>
        <button class="ghost" x-on:click="$store.app.webToolsOpen = false">
          <Icon name="close" size={13} />
          Cancel
        </button>
      </div>
    </Modal>
  )
}
