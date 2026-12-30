import { CustomSelect } from './custom-select'
import { Icon } from './icons'

const OPENAI_COMPAT_MODES = [
  { value: 'openai-chat', label: 'Chat Completions' },
  { value: 'openai-responses', label: 'Responses API' },
]

const AUTH_KINDS = [
  { value: 'apiKey', label: 'API Key' },
  { value: 'token', label: 'Bearer Token' },
]

/** Provider 表单字段 — 在 provider accordion body 内, x-for p 作用域 */
export function ProviderFields() {
  return (
    <>
      <div class="field">
        <label>
          <Icon name="tag" size={12} tone="orange" />
          Name
        </label>
        <input
          type="text"
          aria-label="Provider name"
          x-effect="if(document.activeElement !== $el) $el.value = $store.app.getDraft(p.id).name || ''"
          x-on:input="$store.app.updateField(p.id, 'name', $event.target.value)"
          x-bind:class="{ 'invalid': $store.app.validate(p.id).errors.name }"
        />
        <div class="err" x-show="$store.app.validate(p.id).errors.name" x-text="$store.app.validate(p.id).errors.name"></div>
      </div>
      {/*
        Type + Auth Kind 行:
          - Anthropic 同时支持 x-api-key 和 Bearer token, 显示下拉
          - openai-chat / openai-responses / gemini 只有 apiKey, Auth Kind 字段隐藏,
            Type 下拉占满整行
      */}
      <div class="field-row" x-show="$store.app.getDraft(p.id).type === 'anthropic'">
        <div class="field">
          <label>
            <Icon name="chip" size={12} tone="violet" />
            Type
          </label>
          <CustomSelect
            valueExpr="$store.app.customTypeLabel(p.id)"
            changeExpr="$store.app.setCustomProviderType(p.id, $value)"
            options={[]}
            optionsExpr="$store.app.customTypeOptions(p.id)"
          />
        </div>
        <div class="field">
          <label>
            <Icon name="lock" size={12} tone="amber" />
            Auth Kind
          </label>
          <CustomSelect
            valueExpr="$store.app.getDraft(p.id).auth?.kind"
            changeExpr="$store.app.updateField(p.id, 'auth.kind', $value)"
            options={AUTH_KINDS}
          />
        </div>
      </div>
      <div class="field" x-show="$store.app.getDraft(p.id).type !== 'anthropic'" x-cloak>
        <label>
          <Icon name="chip" size={12} tone="violet" />
          Type
        </label>
        <CustomSelect
          valueExpr="$store.app.customTypeLabel(p.id)"
          changeExpr="$store.app.setCustomProviderType(p.id, $value)"
          options={[]}
          optionsExpr="$store.app.customTypeOptions(p.id)"
        />
      </div>
      <div class="field" x-show="$store.app.customTypeLabel(p.id) === 'openai-compatible'" x-cloak>
        <label>
          <Icon name="braces" size={12} tone="teal" />
          API Mode
        </label>
        <CustomSelect
          valueExpr="$store.app.getDraft(p.id).type === 'openai-responses' ? 'openai-responses' : 'openai-chat'"
          changeExpr="$store.app.updateField(p.id, 'type', $value)"
          options={OPENAI_COMPAT_MODES}
        />
      </div>
      <div class="field">
        <label>
          <Icon name="link" size={12} tone="cyan" />
          Base URL (leave empty for SDK default)
        </label>
        <input
          type="text"
          aria-label="Base URL"
          x-effect="if(document.activeElement !== $el) $el.value = $store.app.getDraft(p.id).baseUrl || ''"
          x-on:input="$store.app.updateField(p.id, 'baseUrl', $event.target.value)"
          placeholder="https://api.example.com"
          x-bind:class="{ 'invalid': $store.app.validate(p.id).errors.baseUrl }"
        />
        <div class="err" x-show="$store.app.validate(p.id).errors.baseUrl" x-text="$store.app.validate(p.id).errors.baseUrl"></div>
      </div>
      <div class="field" x-data="{ showKey: false, copied: false, copyKey() { const el = this.$refs.keyInput; const v = el?.value || ''; if (!v) return; const done = () => { this.copied = true; clearTimeout(this.copiedTimer); this.copiedTimer = setTimeout(() => { this.copied = false }, 1200) }; if (navigator.clipboard?.writeText) { navigator.clipboard.writeText(v).then(done, () => { el.select(); document.execCommand('copy'); done() }) } else { el.select(); document.execCommand('copy'); done() } } }">
        <label>
          <Icon name="key" size={12} tone="amber" />
          Auth Value
        </label>
        <div class="input-reveal has-copy">
          <input
            aria-label="Auth value"
            x-ref="keyInput"
            x-bind:type="showKey ? 'text' : 'password'"
            x-effect="if(document.activeElement !== $el) $el.value = $store.app.getDraft(p.id).auth?.value || ''"
            x-on:input="$store.app.updateField(p.id, 'auth.value', $event.target.value)"
            placeholder="sk-..."
            x-bind:class="{ 'invalid': $store.app.validate(p.id).errors.authValue }"
          />
          <button
            type="button"
            class="reveal-btn copy-btn"
            x-bind:class="{ copied }"
            x-on:click="copyKey()"
            title="Copy value"
            aria-label="Copy value"
          >
            <span class="copy-idle"><Icon name="copy" /></span>
            <span class="copy-done"><Icon name="check" /></span>
          </button>
          <button
            type="button"
            class="reveal-btn"
            x-on:click="showKey = !showKey"
            title="Toggle visibility"
            aria-label="Toggle visibility"
            x-bind:aria-pressed="showKey"
          >
            <Icon name="eye" class="when-hidden" />
            <Icon name="eye-off" class="when-shown" />
          </button>
        </div>
        <div class="err" x-show="$store.app.validate(p.id).errors.authValue" x-text="$store.app.validate(p.id).errors.authValue"></div>
      </div>
      <div class="field" x-show="$store.app.getDraft(p.id).type !== 'gemini'">
        <label>
          <Icon name="globe" size={12} tone="blue" />
          Proxy URL (optional)
        </label>
        <input
          type="text"
          aria-label="Proxy URL"
          x-effect="if(document.activeElement !== $el) $el.value = $store.app.getDraft(p.id).proxyUrl || ''"
          x-on:input="$store.app.updateField(p.id, 'proxyUrl', $event.target.value)"
          placeholder="http://127.0.0.1:8080"
        />
      </div>
      <div class="field">
        <label class="label-split">
          <Icon name="braces" size={12} tone="teal" />
          <span>
            {'Custom Headers (optional, JSON) '}
            <span class="label-hint">e.g. anthropic-beta</span>
          </span>
        </label>
        <textarea
          rows={2}
          class="mono"
          aria-label="Custom headers JSON"
          {...{ 'x-effect': 'if(document.activeElement !== $el) $el.value = $store.app.formatHeaders(p.id)' }}
          {...{ 'x-on:input': '$store.app.updateHeaders(p.id, $event.target.value)' }}
          {...{ 'x-bind:class': '{ \'invalid\': $store.app.headersInvalid[p.id] }' }}
          placeholder={'{"anthropic-beta": "interleaved-thinking-2025-05-14"}'}
        >
        </textarea>
        <div class="err" {...{ 'x-show': '$store.app.headersInvalid[p.id]' }}>Invalid JSON</div>
      </div>
    </>
  )
}
