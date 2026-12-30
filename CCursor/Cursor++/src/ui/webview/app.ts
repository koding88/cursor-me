/**
 * Alpine.js store — webview 客户端全部逻辑
 *
 * 替代原先 panel-provider.ts 内的 640 行内联 JS。
 * Alpine 响应式代理自动追踪 mutation → DOM 更新, 无需手动 render() / rebind。
 */
import type { Alpine as AlpineType } from 'alpinejs'
import type { SearchTestResult } from '../../server/handlers/agent/web'

declare function acquireVsCodeApi(): { postMessage: (msg: any) => void, getState: () => any, setState: (s: any) => void }

// acquireVsCodeApi 只能调用一次
const vscode = acquireVsCodeApi()

// debounce timer for catalog search
let acTimer: ReturnType<typeof setTimeout> | null = null

function uid(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v))
}

function sortedRecord(value: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(value).sort()) {
    const v = value[key]
    if (v !== undefined)
      out[key] = canonicalValue(v)
  }
  return out
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value))
    return value.map(canonicalValue)
  if (value && typeof value === 'object')
    return sortedRecord(value as Record<string, unknown>)
  return value
}

function canonicalProvider(provider: any): any {
  if (!provider)
    return {}
  const headers = provider.headers && typeof provider.headers === 'object' && !Array.isArray(provider.headers)
    ? sortedRecord(provider.headers)
    : undefined
  return {
    id: provider.id,
    name: provider.name ?? provider.id,
    type: provider.type,
    baseUrl: provider.baseUrl ?? '',
    auth: canonicalValue(provider.auth ?? { kind: 'apiKey', value: '' }),
    models: canonicalValue(Array.isArray(provider.models) ? provider.models : []),
    ...(provider.proxyUrl ? { proxyUrl: provider.proxyUrl } : {}),
    ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
  }
}

function stableStringify(value: unknown): string {
  return JSON.stringify(canonicalValue(value))
}

function providersEqual(a: any, b: any): boolean {
  return stableStringify(canonicalProvider(a)) === stableStringify(canonicalProvider(b))
}

export function initApp(Alpine: AlpineType) {
  // Alpine store 内 this 指向 proxy 对象, TS 无法推断 — 用 any 绕过
  const store: any = {
    // ── 来自 extension 推送 ──
    state: null as any,

    // ── 本地 UI 状态 ──
    drafts: {} as Record<string, any>,
    expanded: {} as Record<string, boolean>,
    modelExpanded: {} as Record<string, Record<string, boolean>>,
    headersInvalid: {} as Record<string, boolean>,
    remoteModels: {} as Record<string, { loading: boolean, models?: any[], error?: string }>,
    saveSnapshots: {} as Record<string, { targetIds: string[], snapshots: Record<string, any> }>,
    savingProviders: {} as Record<string, boolean>,
    touchedFields: {} as Record<string, boolean>,
    attemptedSave: {} as Record<string, boolean>,

    // ── Confirm dialog ──
    confirmDialog: {
      open: false,
      title: '',
      message: '',
      detail: '',
      confirmLabel: 'Confirm',
      danger: false,
      kind: '',
      pid: '',
      mid: '',
      data: null as any,
    },
    requestConfirm(kind: string, title: string, message: string, opts: { confirmLabel?: string, detail?: string, danger?: boolean, pid?: string, mid?: string, data?: any } = {}) {
      this.confirmDialog = {
        open: true,
        title,
        message,
        detail: opts.detail || '',
        confirmLabel: opts.confirmLabel || 'Confirm',
        danger: opts.danger === true,
        kind,
        pid: opts.pid || '',
        mid: opts.mid || '',
        data: opts.data ?? null,
      }
    },
    cancelConfirm() {
      this.confirmDialog = { ...this.confirmDialog, open: false }
    },
    acceptConfirm() {
      const d = { ...this.confirmDialog }
      this.confirmDialog = { ...this.confirmDialog, open: false }
      if (d.kind === 'deleteProvider')
        this._doDeleteProvider(d.pid)
      else if (d.kind === 'deleteModel')
        this._doDeleteModel(d.pid, d.mid)
      else if (d.kind === 'resetProvider')
        this._doResetProvider(d.pid)
      else if (d.kind === 'saveProvider')
        this._doSaveProvider(d.pid)
      else if (d.kind === 'saveWebTools')
        this._doSaveWebTools()
      else if (d.kind === 'setByokMode')
        this.post('setByokMode', { mode: d.data?.mode === 1 ? 1 : 0 })
      else if (d.kind === 'cloudDisconnect')
        this.post('cloudDisconnect', { provider: d.data?.provider })
    },
    // ── Cloud subscriptions ──
    cloudConnecting: {} as Record<string, boolean>,
    cloudRefreshing: {} as Record<string, boolean>,
    cloudPending: {} as Record<string, { mode: string, url: string, instructions: string, userCode?: string }>,
    cloudOpenModels: {} as Record<string, boolean>,
    cloudKeyDraft: {} as Record<string, string>,

    isCloudType(type: string): boolean {
      return type === 'claude-agent' || type === 'chatgpt' || type === 'ollama-cloud'
        || type === 'google-ai-plan' || type === 'github-copilot'
    },
    get customProviders(): any[] {
      return this.providers.filter((p: any) => !this.isCloudType(p.type))
    },
    cloudProviderEntry(provider: string): any {
      return (this.state?.providers || []).find((p: any) => p.type === provider)
        || this.providers.find((p: any) => p.type === provider)
    },
    cloudStatus(provider: string): any {
      return this.state?.cloud?.[provider] || { connected: false }
    },
    cloudAccountLabel(provider: string): string {
      const account = this.cloudStatus(provider)?.account
      if (!account)
        return ''
      return account.email || account.login || account.name || ''
    },
    connectCloud(provider: string) {
      if (this.cloudConnecting[provider])
        return
      this.cloudConnecting = { ...this.cloudConnecting, [provider]: true }
      const previous = this.cloudPending[provider]
      if (!previous) {
        const nextPending = { ...this.cloudPending }
        delete nextPending[provider]
        this.cloudPending = nextPending
      }
      this.post('cloudConnect', { provider })
    },
    setCloudKeyDraft(provider: string, value: string) {
      this.cloudKeyDraft = { ...this.cloudKeyDraft, [provider]: value }
    },
    connectCloudWithKey(provider: string) {
      const apiKey = (this.cloudKeyDraft[provider] || '').trim()
      if (!apiKey || this.cloudConnecting[provider])
        return
      this.cloudConnecting = { ...this.cloudConnecting, [provider]: true }
      const nextPending = { ...this.cloudPending }
      delete nextPending[provider]
      this.cloudPending = nextPending
      this.post('cloudConnect', { provider, apiKey })
    },
    cancelCloud(provider: string) {
      this.post('cloudCancel', { provider })
      const nextConnecting = { ...this.cloudConnecting }
      delete nextConnecting[provider]
      this.cloudConnecting = nextConnecting
      const nextPending = { ...this.cloudPending }
      delete nextPending[provider]
      this.cloudPending = nextPending
    },
    refreshCloudModels(provider: string) {
      if (this.cloudRefreshing[provider])
        return
      this.cloudRefreshing = { ...this.cloudRefreshing, [provider]: true }
      this.post('cloudRefreshModels', { provider })
    },
    requestCloudDisconnect(provider: string) {
      const names: Record<string, string> = {
        'claude-agent': 'Claude Agent',
        'chatgpt': 'ChatGPT',
        'ollama-cloud': 'Ollama Cloud',
      }
      this.requestConfirm(
        'cloudDisconnect',
        `Disconnect ${names[provider] || provider}?`,
        'This removes the saved sign-in and its models from Cursor until you connect again.',
        { confirmLabel: 'Disconnect', danger: true, data: { provider } },
      )
    },
    openCloudUrl(url: string) {
      this.post('cloudOpenUrl', { url })
    },
    toggleCloudModels(provider: string) {
      this.cloudOpenModels = { ...this.cloudOpenModels, [provider]: !this.cloudOpenModels[provider] }
    },

    // ── Quota (cloud cards) ──
    quota: null as any,
    quotaLoading: false,
    quotaLoadingProvider: '',
    quotaError: '',
    requestQuota(force = false, provider = '') {
      if (this.quotaLoading)
        return
      this.quotaLoading = true
      this.quotaLoadingProvider = provider
      this.post('getQuota', { force: !!force, provider })
    },
    quotaFor(provider: string): any {
      return this.quota?.providers?.[provider] || null
    },
    quotaWindowLabel(provider: string, w: any): string {
      if (w?.key === 'weekly_fable')
        return 'Fable'
      if (provider === 'claude-agent' && w?.key === 'seven_day')
        return 'All models'
      if (w?.key === 'five_hour')
        return 'Session'
      if (w?.key === 'seven_day')
        return 'Weekly'
      return w?.label || w?.key || ''
    },
    quotaUsedPercent(w: any): number {
      const remaining = Number(w?.percentRemaining)
      if (!Number.isFinite(remaining))
        return 0
      return Math.max(0, Math.min(100, Math.round(100 - remaining)))
    },
    quotaPlan(provider: string): string {
      const plan = this.quotaFor(provider)?.plan
      if (typeof plan !== 'string' || !plan)
        return ''
      return plan.charAt(0).toUpperCase() + plan.slice(1)
    },
    fmtQuotaReset(iso: string): string {
      if (!iso)
        return ''
      const d = new Date(iso)
      if (Number.isNaN(d.getTime()))
        return ''
      const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
      const h = d.getHours()
      const ampm = h >= 12 ? 'PM' : 'AM'
      const hh = h % 12 === 0 ? 12 : h % 12
      const mm = d.getMinutes() < 10 ? `0${d.getMinutes()}` : String(d.getMinutes())
      return `Resets ${days[d.getDay()]} ${hh}:${mm} ${ampm}`
    },

    // ── Utility Model config ──
    utilityModelOpen: false,
    utilityModelEdit: '',
    utilitySaving: false,
    utilityTests: {} as Record<string, { status: 'queued' | 'running' | 'passed' | 'failed', result?: any, error?: string }>,
    utilityBatchId: '',
    utilityBatchTotal: 0,
    utilityBatchCompleted: 0,
    resetUtilityTests() {
      this.utilityTests = {}
      this.utilityBatchId = ''
      this.utilityBatchTotal = 0
      this.utilityBatchCompleted = 0
    },
    openUtilityModel() {
      const current = this.state?.utilityModel
      this.utilityModelEdit = current?.source === 'configured' && current?.modelId ? current.modelId : ''
      this.resetUtilityTests()
      this.utilityModelOpen = true
    },
    onUtilityModelChange() {
      this.resetUtilityTests()
    },
    utilityCurrentModelLabel(): string {
      const u = this.state?.utilityModel
      if (!u?.modelId)
        return 'No model configured'
      const name = u.displayName || u.modelId
      return u.providerName ? `${name} (${u.providerName})` : name
    },
    utilityCurrentSourceLabel(): string {
      const u = this.state?.utilityModel
      if (!u?.modelId)
        return 'None'
      if (u.source === 'configured')
        return 'Custom'
      return 'Automatic'
    },
    utilityCandidateLabel(c: any): string {
      return `${c.displayName || c.modelId} (${c.providerName})${c.enabled ? '' : ' (disabled)'}`
    },
    utilityCaseStatus(caseId: string): string {
      return this.utilityTests[caseId]?.status || 'idle'
    },
    utilityCaseDetail(caseId: string): string {
      const entry = this.utilityTests[caseId]
      if (!entry?.result)
        return ''
      const r = entry.result
      if (entry.status === 'passed') {
        const output = String(r.output || '').replace(/\s+/g, ' ').trim()
        const preview = output.length > 120 ? `${output.slice(0, 120)}…` : output
        return `Passed · ${r.durationMs ?? 0} ms${preview ? ` · ${preview}` : ''}`
      }
      return `Failed · ${r.durationMs ?? 0} ms · ${r.error || 'Unknown error'}`
    },
    utilityPassedCount(): number {
      const cases = this.state?.utilityTestCases || []
      return cases.filter((c: any) => this.utilityTests[c.id]?.status === 'passed').length
    },
    utilityTestTotal(): number {
      return (this.state?.utilityTestCases || []).length
    },
    utilityProgressPercent(): number {
      const cases = this.state?.utilityTestCases || []
      const total = cases.length
      if (!total)
        return 0
      let done = 0
      let active = 0
      for (const c of cases) {
        const st = this.utilityTests[c.id]?.status
        if (st === 'passed' || st === 'failed')
          done++
        else if (st === 'running' || st === 'queued')
          active++
      }
      const inFlight = this.utilityBatchId && active > 0 ? 1 : 0
      return Math.min(100, Math.round(((done + inFlight) / total) * 100))
    },
    utilityTestStatusText(): string {
      if (this.utilityBatchId) {
        const total = this.utilityBatchTotal || this.utilityTestTotal()
        return `Testing ${Math.min(this.utilityBatchCompleted + 1, total)} of ${total}…`
      }
      return `${this.utilityPassedCount()}/${this.utilityTestTotal()} passed`
    },
    utilityAllTestsPassed(): boolean {
      if (this.utilityBatchId)
        return false
      const cases = this.state?.utilityTestCases || []
      return cases.length > 0 && cases.every((c: any) => this.utilityTests[c.id]?.status === 'passed')
    },
    utilitySaveHint(): string {
      if (this.utilityBatchId)
        return this.utilityTestStatusText()
      if (this.utilityAllTestsPassed())
        return 'All scenarios passed.'
      return 'Run every scenario test to green before saving.'
    },
    utilityAnyTestRunning(): boolean {
      return !!this.utilityBatchId
    },
    runUtilityModelTests(caseIds?: string[]) {
      if (this.utilityBatchId)
        return
      const all: string[] = (this.state?.utilityTestCases || []).map((c: any) => c.id)
      const ids = caseIds && caseIds.length > 0 ? caseIds : all
      if (!ids.length)
        return
      const requestId = uid('utility')
      this.utilityBatchId = requestId
      this.utilityBatchTotal = ids.length
      this.utilityBatchCompleted = 0
      if (!caseIds || caseIds.length === 0) {
        const fresh: Record<string, any> = {}
        for (const id of all)
          fresh[id] = { status: 'queued' }
        this.utilityTests = fresh
      }
      else {
        const next = { ...this.utilityTests }
        for (const id of ids)
          next[id] = { status: 'queued' }
        this.utilityTests = next
      }
      this.post('runUtilityModelTests', { requestId, modelId: this.utilityModelEdit || '', caseIds: ids })
    },
    runUtilityCase(caseId: string) {
      this.runUtilityModelTests([caseId])
    },
    saveUtilityModel() {
      if (this.utilitySaving || !this.utilityAllTestsPassed())
        return
      this.utilitySaving = true
      this.post('saveUtilityModel', { modelId: this.utilityModelEdit || '' })
    },
    clearUtilityModel() {
      if (this.utilitySaving)
        return
      this.utilitySaving = true
      this.post('saveUtilityModel', { modelId: '' })
    },

    // ── Web Tools Config ──
    webToolsOpen: false,
    webToolsTab: 'search' as 'search' | 'fetch',
    webTools: null as any,
    searchTestQuery: 'Cursor IDE',
    searchTest: {} as { requestId?: string, result?: SearchTestResult, error?: string },

    testWebSearch() {
      const query = this.searchTestQuery.trim()
      if (!query || !this.webTools?.search || this.searchTest.requestId)
        return
      const requestId = uid('search')
      this.searchTest = { requestId }
      this.post('testWebSearch', { requestId, query, search: clone(this.webTools.search) })
    },
    isSearchProviderEnabled(type: string): boolean {
      return this.webTools?.search?.providers?.find((p: any) => p.type === type)?.enabled ?? false
    },
    hasEnabledSearchProvider(): boolean {
      return !!this.webTools?.search?.providers?.some((p: any) => p.enabled === true)
    },
    getSearchProviderKey(type: string): string {
      return this.webTools?.search?.providers?.find((p: any) => p.type === type)?.apiKey ?? ''
    },
    toggleSearchProvider(type: string, enabled: boolean) {
      if (!this.webTools?.search)
        return
      const p = this.webTools.search.providers.find((x: any) => x.type === type)
      if (p)
        p.enabled = enabled
    },
    setSearchProviderKey(type: string, key: string) {
      if (!this.webTools?.search)
        return
      const p = this.webTools.search.providers.find((x: any) => x.type === type)
      if (p)
        p.apiKey = key
    },
    getSearchProviderBaseUrl(type: string): string {
      return this.webTools?.search?.providers?.find((p: any) => p.type === type)?.baseUrl ?? ''
    },
    setSearchProviderBaseUrl(type: string, baseUrl: string) {
      if (!this.webTools?.search)
        return
      const p = this.webTools.search.providers.find((x: any) => x.type === type)
      if (p)
        p.baseUrl = baseUrl
    },
    setSearchOption(key: string, value: any) {
      if (this.webTools?.search)
        (this.webTools.search as any)[key] = value
    },
    setFetchProvider(provider: string) {
      if (this.webTools)
        this.webTools.fetch.provider = provider
    },
    setFetchKey(provider: string, key: string, value: string) {
      if (!this.webTools)
        return
      if (!this.webTools.fetch[provider])
        this.webTools.fetch[provider] = {}
      this.webTools.fetch[provider][key] = value
    },
    saveWebTools() {
      if (!this.webTools)
        return
      this.requestConfirm(
        'saveWebTools',
        'Save Web Tools?',
        'Save the search and fetch provider configuration?',
        { confirmLabel: 'Save' },
      )
    },
    _doSaveWebTools() {
      if (!this.webTools)
        return
      this.post('saveWebTools', { config: JSON.parse(JSON.stringify(this.webTools)) })
      this.webToolsOpen = false
      this.toast('Web tools config saved', 'info')
    },

    // ── Toast ──
    toasts: [] as Array<{ id: number, text: string, level: string }>,
    _toastId: 0,

    toast(text: string, level: 'error' | 'warn' | 'info' = 'info', durationMs = 4000) {
      const id = ++this._toastId
      this.toasts = [...this.toasts, { id, text, level }]
      if (durationMs > 0)
        setTimeout(() => this.dismissToast(id), durationMs)
    },

    dismissToast(id: number) {
      this.toasts = this.toasts.filter((t: any) => t.id !== id)
    },

    // ── Autocomplete ──
    ac: null as { pid: string, mid: string, results: any[], selected: number, reqId: number } | null,
    acReqId: 0,

    // ── 派生 ──
    get providers(): any[] {
      if (!this.state)
        return []
      const base: any[] = this.state.providers || []
      const seen = new Set<string>()
      const out: any[] = []
      for (const p of base) {
        seen.add(p.id)
        out.push(this.drafts[p.id] ?? p)
      }
      // 新建但尚未保存的
      for (const [id, draft] of Object.entries(this.drafts)) {
        if (!seen.has(id))
          out.push(draft)
      }
      return out
    },

    // ── Draft 管理 ──
    baseProvider(pid: string): any {
      return (this.state?.providers || []).find((p: any) => p.id === pid)
    },

    getProviderView(pid: string): any {
      return this.drafts[pid] || this.baseProvider(pid) || {}
    },

    getModel(pid: string, mid: string): any {
      const d = this.getProviderView(pid)
      return (d.models || []).find((x: any) => x.id === mid)
    },

    /** 兼容模板旧命名：只读，不创建 draft。写操作必须调用 ensureDraft。 */
    getDraft(pid: string): any {
      return this.getProviderView(pid)
    },

    ensureDraft(pid: string): any {
      if (!this.drafts[pid]) {
        const base = this.baseProvider(pid)
        if (base)
          this.drafts[pid] = clone(base)
        else
          return {}
      }
      return this.drafts[pid]
    },

    getDraftOrOriginal(pid: string): any {
      return this.getProviderView(pid)
    },

    isDirty(pid: string): boolean {
      const draft = this.drafts[pid]
      if (!draft)
        return false
      const base = this.baseProvider(pid)
      if (!base)
        return true // new, not saved
      return !providersEqual(base, draft)
    },

    isNewProvider(pid: string): boolean {
      return !this.baseProvider(pid)
    },

    get hasNewProvider(): boolean {
      return Object.keys(this.drafts).some((id: string) => !this.baseProvider(id))
    },

    get newProviderId(): string {
      return Object.keys(this.drafts).find((id: string) => !this.baseProvider(id)) || ''
    },

    touchField(pid: string, field: string) {
      this.touchedFields = { ...this.touchedFields, [`${pid}:${field}`]: true }
    },

    fieldError(pid: string, field: string): string {
      if (!this.attemptedSave[pid] && !this.touchedFields[`${pid}:${field}`])
        return ''
      return this.validate(pid).errors[field] || ''
    },

    // ── 校验 ──
    validate(pid: string) {
      const p = this.getDraft(pid)
      const all = this.providers
      const errors: Record<string, string> = {}

      if (!p.name?.trim())
        errors.name = 'Name is required'
      if (!['anthropic', 'openai-chat', 'openai-responses', 'gemini'].includes(p.type))
        errors.type = 'Invalid type'
      if (p.baseUrl?.trim()) {
        try {
          void new URL(p.baseUrl.trim())
        }
        catch {
          errors.baseUrl = 'Invalid URL'
        }
      }
      if (!p.auth?.value?.trim())
        errors.authValue = 'Auth value is required'
      // Anthropic 允许 apiKey / token 两种; 其他 provider 只允许 apiKey
      if (p.type === 'anthropic') {
        if (!['apiKey', 'token'].includes(p.auth?.kind))
          errors.authKind = 'Invalid auth kind'
      }
      else if (p.auth?.kind !== 'apiKey') {
        errors.authKind = `${p.type} only supports apiKey`
      }

      // name 唯一
      const dupName = all.filter((x: any) => (x.name || '').trim().toLowerCase() === (p.name || '').trim().toLowerCase()).length > 1
      if (dupName)
        errors.name = 'Duplicate provider name'

      // model 校验
      const modelErrors: Record<string, Record<string, string>> = {}
      const modelIds = new Set<string>()
      const OPTIONAL_NUM_FIELDS = ['thinkingBudgetTokens']
      for (const m of p.models || []) {
        const me: Record<string, string> = {}
        if (!m.apiModel?.trim())
          me.apiModel = 'API model is required'
        if (!m.displayName?.trim())
          me.displayName = 'Display name is required'
        if (modelIds.has(m.id))
          me.id = 'Duplicate model id'
        modelIds.add(m.id)
        // contextTokenLimit 必填 — 影响 Cursor UI 上下文进度条
        if (m.contextTokenLimit === undefined || m.contextTokenLimit === null || m.contextTokenLimit === '') {
          me.contextTokenLimit = 'Context token limit is required'
        }
        else if (!Number.isFinite(Number(m.contextTokenLimit)) || Number(m.contextTokenLimit) <= 0 || !Number.isInteger(Number(m.contextTokenLimit))) {
          me.contextTokenLimit = 'Must be a positive integer'
        }
        // maxOutputTokens — noMaxTokens 开启时跳过必填校验
        if (!m.noMaxTokens) {
          if (m.maxOutputTokens === undefined || m.maxOutputTokens === null || m.maxOutputTokens === '') {
            me.maxOutputTokens = 'Max output tokens is required'
          }
          else if (!Number.isFinite(Number(m.maxOutputTokens)) || Number(m.maxOutputTokens) <= 0 || !Number.isInteger(Number(m.maxOutputTokens))) {
            me.maxOutputTokens = 'Must be a positive integer'
          }
        }
        for (const f of OPTIONAL_NUM_FIELDS) {
          const v = m[f]
          if (v === undefined || v === null || v === '')
            continue
          if (!Number.isFinite(Number(v)) || Number(v) < 0 || !Number.isInteger(Number(v))) {
            me[f] = 'Must be a non-negative integer'
          }
        }
        // Budget 模式校验: thinking=true + 无 level → budget 必填, ≥1024, < maxOutputTokens
        if (m.thinking && !m.thinkingLevel) {
          const b = m.thinkingBudgetTokens
          const maxOut = Number(m.maxOutputTokens) || 0
          if (b === undefined || b === null || b === '')
            me.thinkingBudgetTokens = 'Required — enter budget tokens'
          else if (Number(b) < 1024)
            me.thinkingBudgetTokens = 'Min 1024'
          else if (maxOut > 0 && Number(b) >= maxOut)
            me.thinkingBudgetTokens = `Must be < Max Output Tokens (${maxOut})`
          else if (maxOut === 0)
            me.thinkingBudgetTokens = 'Set Max Output Tokens first'
        }
        if (Object.keys(me).length > 0)
          modelErrors[m.id] = me
      }

      return { errors, modelErrors, ok: Object.keys(errors).length === 0 && Object.keys(modelErrors).length === 0 }
    },

    // ── UI 操作 ──
    toggleExpand(pid: string) {
      this.expanded[pid] = !this.expanded[pid]
    },

    toggleModelExpand(pid: string, mid: string) {
      if (!this.modelExpanded[pid])
        this.modelExpanded[pid] = {}
      this.modelExpanded[pid][mid] = !this.modelExpanded[pid][mid]
    },

    // ── 字段更新 ──
    updateField(pid: string, field: string, value: any) {
      const d = this.ensureDraft(pid)
      if (field === 'auth.kind') {
        d.auth = { ...(d.auth || {}), kind: value }
      }
      else if (field === 'auth.value') {
        d.auth = { ...(d.auth || {}), value }
      }
      else if (field === 'headers') {
        // JSON textarea → parse to object, ignore invalid
        if (typeof value === 'string') {
          const trimmed = value.trim()
          if (!trimmed) {
            delete d.headers
          }
          else {
            try {
              const parsed = JSON.parse(trimmed)
              if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed))
                d.headers = parsed
            }
            catch { /* 输入中途不合法 — 不更新 */ }
          }
        }
      }
      else {
        d[field] = value
      }
    },

    formatHeaders(pid: string): string {
      const h = this.getDraft(pid).headers
      if (!h || typeof h !== 'object' || Object.keys(h).length === 0)
        return ''
      return JSON.stringify(h, null, 2)
    },

    updateHeaders(pid: string, raw: string) {
      const trimmed = raw.trim()
      if (!trimmed) {
        this.headersInvalid[pid] = false
        this.updateField(pid, 'headers', '')
        return
      }
      try {
        JSON.parse(trimmed)
        this.headersInvalid[pid] = false
      }
      catch {
        this.headersInvalid[pid] = true
      }
      this.updateField(pid, 'headers', raw)
    },

    /**
     * 切换 provider type 后规范化 auth.kind:
     *   - anthropic 同时支持 apiKey / bearer token, 保留用户选择
     *   - 其他 provider (openai-chat / openai-responses / gemini) 只支持 apiKey,
     *     强制重置为 apiKey 避免旧的 "token" 残留污染
     */
    normalizeAuthKind(pid: string) {
      const d = this.ensureDraft(pid)
      if (d.type !== 'anthropic') {
        d.auth = { ...(d.auth || { value: '' }), kind: 'apiKey' }
      }
    },

    customTypeLabel(pid: string): string {
      const t = this.getDraft(pid).type
      if (t === 'anthropic')
        return 'anthropic'
      if (t === 'gemini')
        return 'gemini'
      return 'openai-compatible'
    },

    customTypeOptions(pid: string): string[] {
      const t = this.getDraft(pid).type
      return t === 'gemini' ? ['anthropic', 'openai-compatible', 'gemini'] : ['anthropic', 'openai-compatible']
    },

    setCustomProviderType(pid: string, value: string) {
      const d = this.ensureDraft(pid)
      if (value === 'anthropic') {
        d.type = 'anthropic'
      }
      else if (value === 'gemini') {
        if (d.type !== 'gemini')
          return
      }
      else if (d.type !== 'openai-chat' && d.type !== 'openai-responses') {
        d.type = 'openai-chat'
      }
      this.normalizeAuthKind(pid)
    },

    updateModelField(pid: string, mid: string, field: string, value: any) {
      const d = this.ensureDraft(pid)
      const m = (d.models || []).find((x: any) => x.id === mid)
      if (!m)
        return

      if (field === 'thinkingLevel') {
        if (!value)
          delete m.thinkingLevel
        else m.thinkingLevel = value
      }
      else if (field === 'thinking') {
        m.thinking = !!value
        if (!value) {
          delete m.thinkingLevel
          delete m.thinkingBudgetTokens
        }
        else {
          const pType = d.type
          if (!m.thinkingLevel && !m.thinkingBudgetTokens)
            m.thinkingLevel = this.defaultThinkingLevel(pType, m)
        }
      }
      else {
        m[field] = value
      }

      // QS 联动: thinking/thinkingLevel 变更时自动开启对应 QS 开关
      if (field === 'thinking' || field === 'thinkingLevel') {
        this._syncQsFromDefaults(pid, mid)
      }
    },

    setThinkingMode(pid: string, mid: string, mode: 'level' | 'budget') {
      const d = this.ensureDraft(pid)
      const m = (d.models || []).find((x: any) => x.id === mid)
      if (!m)
        return
      if (mode === 'level') {
        delete m.thinkingBudgetTokens
        if (!m.thinkingLevel)
          m.thinkingLevel = this.defaultThinkingLevel(d.type, m)
      }
      else {
        delete m.thinkingLevel
      }
    },

    updateModelNumber(pid: string, mid: string, field: string, raw: string) {
      const d = this.ensureDraft(pid)
      const m = (d.models || []).find((x: any) => x.id === mid)
      if (!m)
        return

      if (raw.trim() === '') {
        delete m[field]
        if (field === 'contextTokenLimit')
          delete m.contextTokenLimitForMaxMode
      }
      else {
        const n = Number(raw)
        m[field] = n
        if (field === 'contextTokenLimit')
          m.contextTokenLimitForMaxMode = n
      }

      // QS 联动: budget 模式 (thinkingBudgetTokens) 变更时同样自动开启 QS 开关
      if (field === 'thinkingBudgetTokens')
        this._syncQsFromDefaults(pid, mid)
    },

    // ── Provider / Model 增删 ──
    addProvider() {
      if (this.hasNewProvider) {
        const existing = this.newProviderId
        if (existing)
          this.expanded = { ...this.expanded, [existing]: true }
        this.toast('Save or discard the new provider before adding another.', 'warn', 5000)
        return
      }
      const p = {
        id: uid('provider'),
        name: '',
        type: 'anthropic',
        baseUrl: '',
        auth: { kind: 'apiKey', value: '' },
        models: [],
      }
      this.drafts[p.id] = p
      this.expanded[p.id] = true
    },

    addModel(pid: string) {
      const d = this.ensureDraft(pid)
      const m = {
        id: uid('model'),
        apiModel: '',
        displayName: '',
        thinking: false,
        defaultOn: true, // 新建模型默认启用, 避免用户忘记勾选导致客户端看不到
      }
      if (!d.models)
        d.models = []
      d.models.push(m)
      if (!this.modelExpanded[pid])
        this.modelExpanded[pid] = {}
      this.modelExpanded[pid][m.id] = true
    },

    deleteModel(pid: string, mid: string) {
      const m = this.getModel(pid, mid)
      const label = m?.displayName || m?.apiModel || m?.id || 'this model'
      this.requestConfirm(
        'deleteModel',
        'Remove model?',
        `Remove "${label}" from ${this.getProviderView(pid).name || 'this provider'}? Save the provider afterwards to persist the change.`,
        { confirmLabel: 'Remove Model', danger: true, pid, mid },
      )
    },
    _doDeleteModel(pid: string, mid: string) {
      const d = this.ensureDraft(pid)
      d.models = (d.models || []).filter((x: any) => x.id !== mid)
      if (this.modelExpanded[pid])
        delete this.modelExpanded[pid][mid]
    },

    // ── QuickSwitch auto-link ──

    _syncQsFromDefaults(pid: string, mid: string) {
      const d = this.ensureDraft(pid)
      const m = (d.models || []).find((x: any) => x.id === mid)
      if (!m)
        return
      const pType = d.type as string
      const isOpenAI = pType === 'openai-chat' || pType === 'openai-responses'

      if (m.thinking && m.thinkingLevel) {
        if (!m.parameters)
          m.parameters = {}
        const levels = this.levelOptions(pType, m)
        if (isOpenAI) {
          if (!Array.isArray(m.parameters.reasoning))
            m.parameters.reasoning = levels
        }
        else {
          if (m.parameters.thinking !== true)
            m.parameters.thinking = true
          if (!Array.isArray(m.parameters.effort))
            m.parameters.effort = levels
        }
      }
      // budget 模式 (Anthropic/Gemini): QS 没有 budget 轴, 只联动 Thinking Toggle,
      // 运行时由 resolved.thinkingBudgetTokens 兜底
      else if (m.thinking && m.thinkingBudgetTokens && !isOpenAI) {
        if (!m.parameters)
          m.parameters = {}
        if (m.parameters.thinking !== true)
          m.parameters.thinking = true
      }
    },

    _qsLevelsForType(pType: string): string[] {
      if (pType === 'anthropic')
        return ['low', 'medium', 'high', 'xhigh', 'max']
      if (pType === 'gemini')
        return ['minimal', 'low', 'medium', 'high']
      return ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']
    },

    _defaultBudget(minRaw: any, maxRaw: any, maxOutRaw: any): number {
      const min = Math.max(1024, Number(minRaw) || 1024)
      const maxOut = Number(maxOutRaw) || 0
      const hardMax = Number(maxRaw) || Number.MAX_SAFE_INTEGER
      const max = Math.min(hardMax, maxOut > min ? maxOut - 1 : Number.MAX_SAFE_INTEGER)
      if (max < min)
        return min
      return Math.max(min, Math.min(max, 8192))
    },

    levelOptions(pType: string, m?: any): string[] {
      const detected = Array.isArray(m?.reasoningLevels)
        ? m.reasoningLevels.filter((l: any) => typeof l === 'string' && l)
        : []
      return detected.length > 0 ? detected : this._qsLevelsForType(pType)
    },

    defaultThinkingLevel(pType: string, m: any): string {
      const levels = this.levelOptions(pType, m)
      const preferred = pType === 'anthropic' ? 'high' : 'medium'
      if (levels.includes(preferred))
        return preferred
      return levels[Math.min(levels.length - 1, Math.floor(levels.length / 2))] || preferred
    },

    qsLevelOptions(pType: string, m?: any): string[] {
      return this.levelOptions(pType, m)
    },

    // ── Edit Panel parameters helpers ──

    setEditParam(pid: string, mid: string, key: string, value: any) {
      const d = this.ensureDraft(pid)
      const m = (d.models || []).find((x: any) => x.id === mid)
      if (!m)
        return
      if (!m.parameters)
        m.parameters = {}
      if (value === undefined || value === false)
        delete (m.parameters as any)[key]
      else
        (m.parameters as any)[key] = value
      if (Object.keys(m.parameters).length === 0)
        delete m.parameters
    },

    toggleEditParamArrayItem(pid: string, mid: string, key: string, item: string, checked: boolean) {
      const d = this.ensureDraft(pid)
      const m = (d.models || []).find((x: any) => x.id === mid)
      if (!m?.parameters)
        return
      const arr: string[] = (m.parameters as any)[key]
      if (!Array.isArray(arr))
        return
      if (checked && !arr.includes(item))
        arr.push(item)
      else if (!checked)
        (m.parameters as any)[key] = arr.filter((v: string) => v !== item)
    },

    removeEditParamArrayIndex(pid: string, mid: string, key: string, index: number) {
      const d = this.ensureDraft(pid)
      const m = (d.models || []).find((x: any) => x.id === mid)
      if (!m?.parameters)
        return
      const arr: any[] = (m.parameters as any)[key]
      if (!Array.isArray(arr))
        return
      arr.splice(index, 1)
    },

    addEditParamContextValue(pid: string, mid: string, value: number) {
      const d = this.ensureDraft(pid)
      const m = (d.models || []).find((x: any) => x.id === mid)
      if (!m?.parameters || !Array.isArray(m.parameters.context))
        return
      if (!value || value <= 0 || !Number.isFinite(value))
        return
      if (!m.parameters.context.includes(value)) {
        m.parameters.context.push(value)
        m.parameters.context.sort((a: number, b: number) => a - b)
      }
    },

    resetProvider(pid: string) {
      const p = this.getProviderView(pid)
      this.requestConfirm(
        'resetProvider',
        'Reset provider?',
        `Discard all unsaved changes to "${p.name || 'this provider'}"?`,
        { confirmLabel: 'Reset', danger: true, pid },
      )
    },
    _doResetProvider(pid: string) {
      delete this.drafts[pid]
      const base = (this.state?.providers || []).find((p: any) => p.id === pid)
      if (!base) {
        delete this.expanded[pid]
        delete this.modelExpanded[pid]
      }
    },

    _clearValidationState(pid: string) {
      const nextTouched: Record<string, boolean> = {}
      for (const key of Object.keys(this.touchedFields)) {
        if (!key.startsWith(`${pid}:`))
          nextTouched[key] = this.touchedFields[key]
      }
      this.touchedFields = nextTouched
      const { [pid]: _, ...restAttempted } = this.attemptedSave
      this.attemptedSave = restAttempted
    },

    moveProvider(pid: string, direction: number) {
      const list = [...(this.state?.providers || [])]
      const custom = list.filter((p: any) => !this.isCloudType(p.type))
      const idx = custom.findIndex((p: any) => p.id === pid)
      if (idx < 0)
        return
      const target = idx + direction
      if (target < 0 || target >= custom.length)
        return
      const tmp = custom[idx]
      custom[idx] = custom[target]
      custom[target] = tmp
      let customIdx = 0
      const reordered = list.map((p: any) => this.isCloudType(p.type) ? p : custom[customIdx++])
      // 只持久化已保存的状态: 其他 provider 的草稿未经 validate (如清空的 contextTokenLimit 会被 delete),
      // 不能借调序/删除顺带落盘; 草稿保留在 this.drafts 中, 仍作为未保存编辑显示
      this.post('saveProviders', { providers: JSON.parse(JSON.stringify(reordered)) })
    },

    deleteProvider(pid: string) {
      const p = this.getProviderView(pid)
      const isNew = !this.baseProvider(pid)
      const count = (p.models || []).length
      this.requestConfirm(
        'deleteProvider',
        isNew ? 'Discard new provider?' : 'Delete provider?',
        isNew
          ? `Discard the unsaved provider "${p.name || 'New Provider'}" and its ${count} model${count === 1 ? '' : 's'}?`
          : `Delete "${p.name || 'this provider'}" and its ${count} model${count === 1 ? '' : 's'}? This permanent change cannot be undone.`,
        { confirmLabel: isNew ? 'Discard' : 'Delete Provider', danger: true, pid },
      )
    },
    _doDeleteProvider(pid: string) {
      // 同 moveProvider: 只持久化已保存的状态, 不带出其他 provider 未经校验的草稿
      const remaining = (this.state?.providers || []).filter((p: any) => p.id !== pid)
      delete this.drafts[pid]
      delete this.expanded[pid]
      delete this.modelExpanded[pid]
      this._clearValidationState(pid)
      this.post('saveProviders', { providers: JSON.parse(JSON.stringify(remaining)) })
    },

    _showValidationErrors(pid: string): boolean {
      this.attemptedSave = { ...this.attemptedSave, [pid]: true }
      const p = this.getProviderView(pid)
      const v = this.validate(pid)
      if (v.ok)
        return true
      const providerName = p.name || 'Provider'
      for (const [, msg] of Object.entries(v.errors))
        this.toast(`${providerName}: ${msg}`, 'error', 6000)
      for (const [mid, errs] of Object.entries(v.modelErrors) as [string, Record<string, string>][]) {
        const m = (p.models || []).find((x: any) => x.id === mid)
        const modelLabel = m?.displayName || m?.apiModel || mid
        for (const [, msg] of Object.entries(errs))
          this.toast(`${providerName}: ${modelLabel} — ${msg}`, 'error', 6000)
        this.expanded[p.id] = true
        if (!this.modelExpanded[p.id])
          this.modelExpanded[p.id] = {}
        this.modelExpanded[p.id][mid] = true
      }
      return false
    },

    saveProvider(pid: string) {
      try {
        if (!this._showValidationErrors(pid))
          return
        const p = this.getProviderView(pid)
        const isNew = !this.baseProvider(pid)
        this.requestConfirm(
          'saveProvider',
          isNew ? 'Add provider?' : 'Save changes?',
          isNew
            ? `Save the new provider "${p.name || 'New Provider'}"?`
            : `Save your edits to "${p.name || 'this provider'}"?`,
          { confirmLabel: isNew ? 'Add Provider' : 'Save Changes', pid },
        )
      }
      catch (e) {
        this.toast(`Save error: ${e instanceof Error ? e.message : String(e)}`, 'error')
      }
    },
    _doSaveProvider(pid: string) {
      try {
        if (!this._showValidationErrors(pid))
          return
        const p = this.getProviderView(pid)
        const snapshot = clone(p)
        const baseProviders = [...(this.state?.providers || [])]
        const idx = baseProviders.findIndex((x: any) => x.id === pid)
        const nextProviders = idx >= 0
          ? baseProviders.map((x: any) => x.id === pid ? snapshot : x)
          : [...baseProviders, snapshot]
        const requestId = uid('save')
        this.saveSnapshots[requestId] = { targetIds: [pid], snapshots: { [pid]: snapshot } }
        this.savingProviders[pid] = true
        this.post('saveProviders', {
          requestId,
          targetIds: [pid],
          providers: JSON.parse(JSON.stringify(nextProviders)),
        })
      }
      catch (e) {
        this.toast(`Save error: ${e instanceof Error ? e.message : String(e)}`, 'error')
      }
    },

    // ── Capability auto-fill ──
    _applyCapabilities(pid: string, mid: string, caps: any, opts: { source?: string, displayFallback?: string } = {}) {
      const d = this.ensureDraft(pid)
      const m = (d.models || []).find((x: any) => x.id === mid)
      if (!m || !caps)
        return false
      let applied = false
      const pType = d.type as string
      if (Number.isFinite(caps.contextLimit) && caps.contextLimit > 0) {
        m.contextTokenLimit = caps.contextLimit
        m.contextTokenLimitForMaxMode = caps.contextLimit
        applied = true
      }
      if (Number.isFinite(caps.maxOutputTokens) && caps.maxOutputTokens > 0) {
        m.maxOutputTokens = caps.maxOutputTokens
        applied = true
      }
      if (typeof caps.supportsAgent === 'boolean') {
        m.supportsAgent = caps.supportsAgent
        applied = true
      }
      if (typeof caps.supportsImages === 'boolean') {
        m.supportsImages = caps.supportsImages
        applied = true
      }
      if (!m.displayName?.trim() && (opts.displayFallback || m.apiModel))
        m.displayName = opts.displayFallback || m.apiModel
      const levels = Array.isArray(caps.reasoningLevels)
        ? caps.reasoningLevels.filter((l: any) => typeof l === 'string' && l)
        : []
      if (levels.length > 0)
        m.reasoningLevels = levels
      else
        delete m.reasoningLevels

      if (typeof caps.thinking === 'boolean') {
        m.thinking = caps.thinking
        applied = true
        if (!caps.thinking) {
          delete m.thinkingLevel
          delete m.thinkingBudgetTokens
        }
        else if (!m.thinkingLevel && !m.thinkingBudgetTokens) {
          if (levels.length > 0) {
            m.thinkingLevel = this.defaultThinkingLevel(pType, m)
          }
          else if (caps.reasoningBudget) {
            m.thinkingBudgetTokens = this._defaultBudget(caps.reasoningBudget.min, caps.reasoningBudget.max, m.maxOutputTokens)
            delete m.thinkingLevel
          }
          else {
            m.thinkingLevel = this.defaultThinkingLevel(pType, m)
          }
        }
      }
      if (m.thinking && levels.length > 0 && m.thinkingLevel && !levels.includes(m.thinkingLevel))
        m.thinkingLevel = this.defaultThinkingLevel(pType, m)
      const source = opts.source || caps.source
      if (source)
        m.capabilitySource = source
      return applied
    },

    detecting: {} as Record<string, boolean>,
    detectModel(pid: string, mid: string) {
      const key = `${pid}:${mid}`
      if (this.detecting[key])
        return
      const d = this.ensureDraft(pid)
      const m = (d.models || []).find((x: any) => x.id === mid)
      if (!m?.apiModel?.trim()) {
        this.toast('Enter an API model first', 'warn')
        return
      }
      const requestId = uid('detect')
      this.detecting = { ...this.detecting, [key]: true }
      this.post('detectCapabilities', {
        requestId,
        pid,
        mid,
        modelId: m.apiModel,
        draft: JSON.parse(JSON.stringify(d)),
      })
    },

    // ── Autocomplete ──
    searchCatalog(pid: string, mid: string, query: string) {
      if (acTimer)
        clearTimeout(acTimer)
      const q = query.trim()
      if (q.length < 2 && !this.ac) {
        return
      }
      acTimer = setTimeout(() => {
        const reqId = ++this.acReqId
        this.ac = { pid, mid, results: [], selected: 0, reqId }
        vscode.postMessage({ type: 'searchCatalog', query: q.length >= 2 ? q : '', requestId: reqId })
      }, 120)
    },

    toggleCatalog(pid: string, mid: string, inputEl: HTMLInputElement | null) {
      if (this.ac?.pid === pid && this.ac?.mid === mid) {
        this.ac = null
        return
      }
      const q = (inputEl?.value ?? '').trim()
      const reqId = ++this.acReqId
      this.ac = { pid, mid, results: [], selected: 0, reqId }
      vscode.postMessage({ type: 'searchCatalog', query: q, requestId: reqId })
      inputEl?.focus()
    },

    applyCatalogEntry(pid: string, mid: string, entry: any) {
      const d = this.ensureDraft(pid)
      const m = (d.models || []).find((x: any) => x.id === mid)
      if (!m)
        return

      // id 保持 addModel 生成的随机值不变 — 作为跨 provider 全局唯一 key
      m.apiModel = entry.id
      if (!m.displayName?.trim())
        m.displayName = entry.name
      if (m.contextTokenLimit === undefined || m.contextTokenLimit === null) {
        m.contextTokenLimit = entry.contextLimit
        m.contextTokenLimitForMaxMode = entry.contextLimit
      }
      if (entry.reasoningLevels?.length)
        m.reasoningLevels = entry.reasoningLevels
      else
        delete m.reasoningLevels
      const hasBudgetOnly = entry.reasoning && !entry.reasoningLevels?.length && !!entry.reasoningBudget
      if (!m.thinking && entry.reasoning) {
        m.thinking = true
        if (!m.thinkingLevel && !m.thinkingBudgetTokens) {
          if (entry.reasoningLevels?.length) {
            m.thinkingLevel = this.defaultThinkingLevel(d.type, m)
          }
          else if (hasBudgetOnly) {
            m.thinkingBudgetTokens = this._defaultBudget(entry.reasoningBudget.min, entry.reasoningBudget.max, entry.outputLimit || m.maxOutputTokens)
            delete m.thinkingLevel
          }
          else {
            m.thinkingLevel = this.defaultThinkingLevel(d.type, m)
          }
        }
      }
      if ((m.maxOutputTokens === undefined || m.maxOutputTokens === null) && entry.outputLimit)
        m.maxOutputTokens = entry.outputLimit
      if (m.supportsAgent === undefined)
        m.supportsAgent = entry.toolCall
      if (m.supportsImages === undefined)
        m.supportsImages = entry.hasImages
      if (entry.contextLimit || entry.outputLimit || entry.reasoning || entry.toolCall || entry.hasImages)
        m.capabilitySource = 'catalog'

      this.ac = null
      // x-effect 在 input 聚焦时不回写 DOM，blur 后又不重跑（m.apiModel 无二次变化）。
      // 因此手动将选中的 entry.id 写入 DOM 再 blur，确保完整 model ID 上屏。
      queueMicrotask(() => {
        if (document.activeElement instanceof HTMLInputElement) {
          document.activeElement.value = m.apiModel || ''
          document.activeElement.blur()
        }
      })
    },

    acNavigate(dir: number) {
      if (!this.ac || !this.ac.results.length)
        return
      this.ac.selected = Math.max(0, Math.min(this.ac.selected + dir, this.ac.results.length - 1))
    },

    acSelect(pid: string, mid: string) {
      if (!this.ac || !this.ac.results.length)
        return
      const entry = this.ac.results[this.ac.selected]
      if (entry)
        this.applyCatalogEntry(pid, mid, entry)
    },

    acClose() {
      this.ac = null
    },

    // ── Remote Models (GET /v1/models) ──
    fetchRemoteModels(pid: string) {
      if (this.remoteModels[pid]?.loading)
        return
      const draft = this.getDraft(pid)
      if (!draft.baseUrl?.trim()) {
        this.toast('Please set Base URL first', 'warn')
        return
      }
      if (!draft.auth?.value?.trim()) {
        this.toast('Please set Auth value first', 'warn')
        return
      }
      this.remoteModels = { ...this.remoteModels, [pid]: { loading: true } }
      this.post('fetchRemoteModels', { pid, draft: JSON.parse(JSON.stringify(draft)) })
    },

    dismissRemoteModels(pid: string) {
      const { [pid]: _, ...rest } = this.remoteModels
      this.remoteModels = rest
    },

    filteredRemoteModels(pid: string): any[] {
      const entry = this.remoteModels[pid]
      const models = entry?.models || []
      const q = (entry?.filterText || '').trim().toLowerCase()
      if (!q)
        return models
      return models.filter((m: any) => String(m.id || '').toLowerCase().includes(q))
    },

    setRemoteModelFilter(pid: string, value: string) {
      const entry = this.remoteModels[pid]
      if (!entry)
        return
      this.remoteModels = { ...this.remoteModels, [pid]: { ...entry, filterText: value } }
    },

    applyRemoteModel(pid: string, modelOrId: any) {
      const rm = typeof modelOrId === 'string' ? { id: modelOrId } : (modelOrId || {})
      const modelId = typeof rm.id === 'string' ? rm.id : ''
      if (!modelId)
        return
      this.addModel(pid)
      const d = this.ensureDraft(pid)
      const models = d.models || []
      const lastModel = models[models.length - 1]
      if (!lastModel)
        return
      // Keep the provider's exact id (prefix + tag) untouched.
      lastModel.apiModel = modelId
      if (!lastModel.displayName?.trim())
        lastModel.displayName = rm.displayName || modelId
      this._applyCapabilities(pid, lastModel.id, rm, { displayFallback: modelId })
      if (!this.modelExpanded[pid])
        this.modelExpanded[pid] = {}
      this.modelExpanded[pid][lastModel.id] = true
    },

    /** apiModel blur — id 保持不变,不再同步覆盖 */
    syncModelId(_pid: string, _mid: string) {
      // id 是 addModel 生成的随机值,作为全局唯一 key,不随 apiModel 变化
    },

    /** 获取单个 model 的校验错误 (供模板使用, 避免长表达式) */
    getModelErrors(pid: string, mid: string): Record<string, string> {
      return this.validate(pid).modelErrors[mid] || {}
    },

    /**
     * 模型计数 "激活/总数" (供模板使用, 避免长表达式)。
     *
     * "激活" 的口径与 model-card 上的开关一致 (defaultOn === true),
     * 也就是真正会注册进 Cursor 模型选择器的那些。
     */
    modelCountLabel(pid: string): string {
      const models = this.getProviderView(pid).models || []
      const on = models.filter((m: any) => m.defaultOn === true).length
      return `${on}/${models.length}`
    },

    fmtCtx(n: number): string {
      if (n >= 1_000_000) {
        const v = n / 1_000_000
        return `${Number.isInteger(v) ? v : v.toFixed(1)}M`
      }
      if (n >= 1_000)
        return `${Math.round(n / 1_000)}k`
      return String(n)
    },

    // ── 通信 ──
    post(type: string, payload?: any) {
      vscode.postMessage({ type, ...payload })
    },
  }

  Alpine.store('app', store)

  // ── 消息接收 ──
  window.addEventListener('message', (ev: MessageEvent) => {
    const msg = ev.data
    const s = Alpine.store('app') as any

    if (msg?.type === 'state') {
      s.state = msg.state
      if (msg.state?.webTools)
        s.webTools = clone(msg.state.webTools)
      for (const pid of Object.keys(s.drafts)) {
        const base = (s.state?.providers || []).find((p: any) => p.id === pid)
        if (base && providersEqual(base, s.drafts[pid]))
          delete s.drafts[pid]
      }
    }
    else if (msg?.type === 'saveProvidersResult') {
      if (msg.state) {
        s.state = msg.state
        if (msg.state?.webTools)
          s.webTools = clone(msg.state.webTools)
      }
      const requestId = msg.requestId as string
      const pending = requestId ? s.saveSnapshots[requestId] : null
      const targetIds = pending?.targetIds || msg.targetIds || []
      for (const pid of targetIds)
        delete s.savingProviders[pid]
      if (!msg.ok) {
        s.toast(`Save failed: ${msg.error || 'unknown error'}`, 'error', 6000)
      }
      else {
        for (const pid of targetIds) {
          const sent = pending?.snapshots?.[pid]
          const current = s.drafts[pid]
          const base = (s.state?.providers || []).find((p: any) => p.id === pid)
          if (sent && current && providersEqual(current, sent)) {
            delete s.drafts[pid]
            if (typeof s._clearValidationState === 'function')
              s._clearValidationState(pid)
          }
          else if (sent && !current && base && providersEqual(base, sent)) {
            delete s.drafts[pid]
            if (typeof s._clearValidationState === 'function')
              s._clearValidationState(pid)
          }
          else if (!sent && base && current && providersEqual(base, current)) {
            delete s.drafts[pid]
          }
        }
        s.toast('Providers saved.', 'info')
      }
      if (requestId)
        delete s.saveSnapshots[requestId]
    }
    else if (msg?.type === 'quota') {
      s.quota = msg.quota || null
      s.quotaError = msg.error || ''
      s.quotaLoading = false
      s.quotaLoadingProvider = ''
    }
    else if (msg?.type === 'utilityModelActionResult') {
      s.utilitySaving = false
      if (!msg.ok) {
        s.toast(`Utility model save failed: ${msg.error || 'unknown error'}`, 'error', 6000)
      }
      else {
        if (msg.state)
          s.state = msg.state
        const u = msg.utilityModel || msg.state?.utilityModel
        s.utilityModelEdit = u?.source === 'configured' && u?.modelId ? u.modelId : ''
        s.utilityModelOpen = false
        s.toast('Utility model saved.', 'info', 3000)
      }
    }
    else if (msg?.type === 'utilityTestCaseStarted') {
      if (s.utilityBatchId !== msg.requestId)
        return
      s.utilityTests = { ...s.utilityTests, [msg.caseId]: { status: 'running' } }
    }
    else if (msg?.type === 'utilityTestCaseResult') {
      if (s.utilityBatchId !== msg.requestId)
        return
      const result = msg.result || {}
      s.utilityTests = {
        ...s.utilityTests,
        [msg.caseId]: {
          status: result.ok ? 'passed' : 'failed',
          result,
          ...(result.error ? { error: result.error } : {}),
        },
      }
      s.utilityBatchCompleted = (s.utilityBatchCompleted || 0) + 1
    }
    else if (msg?.type === 'utilityTestCaseDone') {
      if (s.utilityBatchId !== msg.requestId)
        return
      s.utilityBatchId = ''
      if (s.utilityAllTestsPassed())
        s.toast('All scenario tests passed. Save is enabled.', 'info', 3000)
    }
    else if (msg?.type === 'testWebSearchResult') {
      if (!s.searchTest.requestId || msg.requestId !== s.searchTest.requestId)
        return
      s.searchTest = { result: msg.result, error: msg.error }
    }
    else if (msg?.type === 'remoteModelsResult') {
      const pid = msg.pid as string
      if (msg.error) {
        s.remoteModels = { ...s.remoteModels, [pid]: { loading: false, error: msg.error } }
        s.toast(`Fetch models failed: ${msg.error}`, 'error', 6000)
      }
      else {
        s.remoteModels = { ...s.remoteModels, [pid]: { loading: false, models: msg.models || [], filterText: '' } }
      }
    }
    else if (msg?.type === 'cloudLoginStarted') {
      const provider = msg.provider as string
      s.cloudConnecting = { ...s.cloudConnecting, [provider]: true }
      s.cloudPending = {
        ...s.cloudPending,
        [provider]: {
          mode: msg.mode || 'browser',
          url: msg.url || '',
          instructions: msg.instructions || '',
          ...(msg.userCode ? { userCode: msg.userCode } : {}),
        },
      }
    }
    else if (msg?.type === 'cloudLoginResult') {
      const provider = msg.provider as string
      const nextConnecting = { ...s.cloudConnecting }
      delete nextConnecting[provider]
      s.cloudConnecting = nextConnecting
      const nextPending = { ...s.cloudPending }
      delete nextPending[provider]
      s.cloudPending = nextPending
      if (!msg.ok) {
        const text = String(msg.error || 'Sign-in failed')
        if (/cancel/i.test(text))
          s.toast(text, 'info', 4000)
        else
          s.toast(text, 'error', 7000)
      }
    }
    else if (msg?.type === 'cloudActionResult') {
      const provider = msg.provider as string
      if (msg.action === 'refreshModels') {
        const next = { ...s.cloudRefreshing }
        delete next[provider]
        s.cloudRefreshing = next
      }
      if (msg.action === 'connect' && msg.ok) {
        const nextConnecting = { ...s.cloudConnecting }
        delete nextConnecting[provider]
        s.cloudConnecting = nextConnecting
        const nextPending = { ...s.cloudPending }
        delete nextPending[provider]
        s.cloudPending = nextPending
        const nextKeys = { ...s.cloudKeyDraft }
        delete nextKeys[provider]
        s.cloudKeyDraft = nextKeys
        s.toast(`Connected. ${msg.models ?? 0} models available.`, 'info', 4000)
      }
      else if (msg.action === 'disconnect' && msg.ok) {
        s.toast('Disconnected.', 'info', 3000)
      }
      else if (msg.action === 'refreshModels' && msg.ok) {
        s.toast(`Models refreshed (${msg.models ?? 0}).`, 'info', 3000)
      }
      if (!msg.ok)
        s.toast(msg.error || 'Cloud action failed', 'error', 7000)
    }
    else if (msg?.type === 'detectCapabilitiesResult') {
      const key = `${msg.pid}:${msg.mid}`
      const next = { ...s.detecting }
      delete next[key]
      s.detecting = next
      if (msg.error) {
        s.toast(`Capability detection failed: ${msg.error}`, 'error', 6000)
      }
      else if (msg.result) {
        const r = msg.result
        const ok = s._applyCapabilities(msg.pid, msg.mid, r)
        const bits = []
        if (r.contextLimit)
          bits.push(`ctx ${s.fmtCtx(r.contextLimit)}`)
        if (r.maxOutputTokens)
          bits.push(`out ${s.fmtCtx(r.maxOutputTokens)}`)
        if (r.thinking)
          bits.push(`thinking${r.reasoningLevels?.length ? ` (${r.reasoningLevels.join('/')})` : ''}`)
        if (r.supportsImages)
          bits.push('vision')
        if (r.supportsAgent)
          bits.push('tools')
        if (ok || bits.length > 0)
          s.toast(`Auto-detected (${r.source || 'provider'}): ${bits.join(' · ') || 'capabilities updated'}`, 'info', 5000)
        else
          s.toast('No capability metadata found — fill the fields manually', 'warn', 5000)
      }
    }
    else if (msg?.type === 'catalogResults') {
      if (!s.ac || msg.requestId !== s.ac.reqId)
        return
      s.ac.results = msg.results || []
      s.ac.selected = 0
    }
    else if (msg?.type === 'toast') {
      s.toast(msg.text, msg.level || 'info', msg.duration ?? 4000)
    }
  })

  // 通知 extension 就绪
  vscode.postMessage({ type: 'ready' })
}
