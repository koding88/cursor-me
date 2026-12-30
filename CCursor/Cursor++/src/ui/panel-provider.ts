import type { CloudLoginStart } from '../server/cloud/auth'
/**
 * Cursor++ 侧边栏面板 — Server 控制 + Provider 配置
 *
 * 渲染策略:
 *   - Hono JSX 生成带 Alpine 指令的静态 HTML (extension host 侧, 一次性)
 *   - dist/webview.js (Alpine.js + store) 内联注入, 接管所有交互
 *   - 通过 postMessage 与 extension host 双向通信
 *
 * Provider 机制:
 *   - 数据源: ~/.ccursor/providers.json (通过 providersStore)
 *   - Alpine store 管理 drafts / expanded / autocomplete 等 UI 状态
 *   - 所有表单交互由 Alpine 响应式处理, 无 innerHTML 重写
 */
import type { QuotaProviderKey } from '../server/cloud/quota'
import type { ProviderEntry } from '../server/data/defaults'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as vscode from 'vscode'
import { bumpRefreshSignal } from '../server'
import { connectOllamaCloud, revokeCloudCredential, startCloudLogin } from '../server/cloud/auth'
import { clearClaudeAgentStatusCache, getClaudeAgentStatus } from '../server/cloud/claudeAgent'
import { CLOUD_PROVIDERS, isCloudProviderType } from '../server/cloud/constants'
import { removeCloudProviderEntry, syncCloudProvider } from '../server/cloud/models'
import { getQuotaSnapshot, invalidateQuotaCache, isQuotaProviderKey } from '../server/cloud/quota'
import { searchCatalog } from '../server/config/catalogStore'
import { updateProviders } from '../server/config/providersStore'
import { setUtilityModel } from '../server/config/utilityModelStore'
import { isUtilityTestCaseId, UTILITY_TEST_CASES } from '../server/config/utilityTestCases'
import { resetProviderInstanceCache } from '../server/handlers/llm/providerRuntime'
import { testUtilityCase } from '../server/handlers/llm/unary'
import { detectModelCapabilities, fetchRemoteModels } from '../server/handlers/models/remoteModels'
import { renderHtml } from './components/layout'
import { getState, onStateChange, refreshState } from './state'

let webviewJsCache: string | null = null

function getWebviewJs(extensionPath: string): string {
  if (!webviewJsCache) {
    const raw = readFileSync(join(extensionPath, 'dist', 'webview.js'), 'utf-8')
    // 内联 <script> 安全转义: </script> 和 <!-- 会被 HTML 解析器截断
    webviewJsCache = raw.replaceAll('</script>', '<\\/script>').replaceAll('<!--', '<\\!--')
  }
  return webviewJsCache
}

export class PanelProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'cursor2plus.panel'

  private view?: vscode.WebviewView
  private context: vscode.ExtensionContext
  private disposeStateListener?: vscode.Disposable
  private cloudLogins = new Map<string, CloudLoginStart>()
  private cloudAutoRefreshed = new Set<string>()

  private async afterCloudChange(changedProvider?: string): Promise<void> {
    const quotaProvider = isQuotaProviderKey(changedProvider) ? changedProvider : undefined
    if (quotaProvider)
      invalidateQuotaCache(quotaProvider)
    resetProviderInstanceCache()
    bumpRefreshSignal()
    await refreshState()
    this.postState()
    void this.pushQuota(Boolean(quotaProvider), quotaProvider)
  }

  private async pushQuota(force: boolean, provider?: QuotaProviderKey): Promise<void> {
    if (!this.view)
      return
    try {
      const quota = await getQuotaSnapshot(force, provider)
      this.view?.webview.postMessage({ type: 'quota', quota })
    }
    catch (error) {
      this.view?.webview.postMessage({ type: 'quota', error: error instanceof Error ? error.message : String(error) })
    }
  }

  private async autoRefreshCloudModels(): Promise<void> {
    const statuses = getState().cloud
    let changed = false
    for (const provider of CLOUD_PROVIDERS) {
      if (!statuses[provider]?.connected || this.cloudAutoRefreshed.has(provider) || this.cloudLogins.has(provider))
        continue
      this.cloudAutoRefreshed.add(provider)
      try {
        await syncCloudProvider(provider)
        changed = true
      }
      catch {
        // Keep the saved model list; the user can refresh manually from the card.
      }
    }
    if (changed)
      await this.afterCloudChange()
  }

  constructor(context: vscode.ExtensionContext) {
    this.context = context
  }

  resolveWebviewView(webviewView: vscode.WebviewView) {
    this.view = webviewView
    webviewView.webview.options = { enableScripts: true }

    const webviewJs = getWebviewJs(this.context.extensionPath)

    // codicon 字体 — 引用 Cursor.app 内置的 codicon.ttf
    const cursorAppPath = vscode.Uri.file(join(this.context.extensionPath, '..', '..', 'out', 'media', 'codicon.ttf'))
    const codiconUri = webviewView.webview.asWebviewUri(cursorAppPath).toString()

    webviewView.webview.html = renderHtml(webviewJs, codiconUri)

    webviewView.webview.onDidReceiveMessage(async (msg) => {
      switch (msg.type) {
        case 'ready':
          await refreshState()
          this.postState()
          void this.pushQuota(false)
          void this.autoRefreshCloudModels()
          break
        // 幂等: 按钮按当前显示状态给出目标值, 重复触发结果不变
        case 'setByokMode':
          await vscode.commands.executeCommand('cursor2plus.setByokMode', msg.mode === 1 ? 1 : 0, 'panel')
          break
        // 兼容旧 webview 消息 (翻转语义, 有防抖)
        case 'toggleByok':
          await vscode.commands.executeCommand('cursor2plus.toggleByok')
          break
        case 'toggleServer':
          await vscode.commands.executeCommand('cursor2plus.serverToggle')
          break
        case 'editRoutes':
          await vscode.commands.executeCommand('cursor2plus.editRoutes')
          break
        case 'editProvidersJson':
          await vscode.commands.executeCommand('cursor2plus.editProviders')
          break
        case 'toggleFileLog':
          await vscode.commands.executeCommand('cursor2plus.toggleFileLog')
          break
        case 'openLogFile':
          await vscode.commands.executeCommand('cursor2plus.openLogFile')
          break
        case 'searchCatalog': {
          const query = typeof msg.query === 'string' ? msg.query : ''
          const results = searchCatalog(query, 30)
          this.view?.webview.postMessage({
            type: 'catalogResults',
            requestId: msg.requestId,
            results,
          })
          break
        }
        case 'fetchRemoteModels': {
          const pid = msg.pid as string
          const providers = getState().providers || []
          const draft = msg.draft as any
          const p = draft || providers.find((x: any) => x.id === pid)
          if (!p?.auth?.value) {
            this.view?.webview.postMessage({ type: 'remoteModelsResult', pid, error: 'Auth value not set' })
            break
          }
          const baseUrl = (p.baseUrl || '').trim()
          if (!baseUrl) {
            this.view?.webview.postMessage({ type: 'remoteModelsResult', pid, error: 'Base URL not set' })
            break
          }
          try {
            const models = await fetchRemoteModels(p)
            this.view?.webview.postMessage({ type: 'remoteModelsResult', pid, models })
          }
          catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err)
            this.view?.webview.postMessage({ type: 'remoteModelsResult', pid, error: errMsg })
          }
          break
        }
        case 'cloudConnect': {
          const provider = msg.provider
          if (!isCloudProviderType(provider)) {
            this.view?.webview.postMessage({ type: 'cloudLoginResult', provider, ok: false, error: 'Unknown cloud provider' })
            break
          }
          const previous = this.cloudLogins.get(provider)
          previous?.cancel()
          if (provider === 'claude-agent') {
            clearClaudeAgentStatusCache()
            const status = getClaudeAgentStatus(true)
            if (!status.connected) {
              this.view?.webview.postMessage({ type: 'cloudLoginResult', provider, ok: false, error: status.error || 'Claude Code is not logged in. Run `claude auth login` in a terminal.' })
              break
            }
            try {
              const entry = await syncCloudProvider(provider)
              await this.afterCloudChange(provider)
              this.view?.webview.postMessage({ type: 'cloudActionResult', provider, action: 'connect', ok: true, models: entry.models.length })
            }
            catch (error) {
              const errMsg = error instanceof Error ? error.message : String(error)
              this.view?.webview.postMessage({ type: 'cloudLoginResult', provider, ok: false, error: errMsg })
            }
            break
          }
          if (provider === 'ollama-cloud') {
            try {
              await connectOllamaCloud(typeof msg.apiKey === 'string' ? msg.apiKey : '')
              const entry = await syncCloudProvider(provider)
              await this.afterCloudChange(provider)
              this.view?.webview.postMessage({ type: 'cloudActionResult', provider, action: 'connect', ok: true, models: entry.models.length })
            }
            catch (error) {
              const errMsg = error instanceof Error ? error.message : String(error)
              this.view?.webview.postMessage({ type: 'cloudLoginResult', provider, ok: false, error: errMsg })
            }
            break
          }
          try {
            const login = await startCloudLogin(provider)
            this.cloudLogins.set(provider, login)
            this.view?.webview.postMessage({
              type: 'cloudLoginStarted',
              provider,
              mode: login.mode,
              url: login.url,
              instructions: login.instructions,
              userCode: login.userCode,
            })
            void vscode.env.openExternal(vscode.Uri.parse(login.url)).then((opened) => {
              if (!opened)
                this.view?.webview.postMessage({ type: 'cloudLoginResult', provider, ok: false, error: `Could not open browser. Open: ${login.url}` })
            }, () => {})
            void login.completion.then(async () => {
              try {
                const entry = await syncCloudProvider(provider)
                await this.afterCloudChange(provider)
                this.view?.webview.postMessage({ type: 'cloudActionResult', provider, action: 'connect', ok: true, models: entry.models.length })
              }
              catch (error) {
                const errMsg = error instanceof Error ? error.message : String(error)
                this.view?.webview.postMessage({ type: 'cloudLoginResult', provider, ok: false, error: `Connected, but model sync failed: ${errMsg}` })
              }
            }, (error) => {
              const errMsg = error instanceof Error ? error.message : String(error)
              this.view?.webview.postMessage({ type: 'cloudLoginResult', provider, ok: false, error: errMsg })
            }).finally(() => {
              if (this.cloudLogins.get(provider) === login)
                this.cloudLogins.delete(provider)
            })
          }
          catch (error) {
            const errMsg = error instanceof Error ? error.message : String(error)
            this.view?.webview.postMessage({ type: 'cloudLoginResult', provider, ok: false, error: errMsg })
          }
          break
        }
        case 'cloudCancel': {
          const provider = msg.provider
          const login = typeof provider === 'string' ? this.cloudLogins.get(provider) : undefined
          if (login) {
            login.cancel()
            this.cloudLogins.delete(provider)
          }
          break
        }
        case 'cloudDisconnect': {
          const provider = msg.provider
          if (!isCloudProviderType(provider))
            break
          const pending = this.cloudLogins.get(provider)
          if (pending) {
            pending.cancel()
            this.cloudLogins.delete(provider)
          }
          try {
            if (provider !== 'claude-agent')
              await revokeCloudCredential(provider)
            await removeCloudProviderEntry(provider)
            await this.afterCloudChange(provider)
            this.view?.webview.postMessage({ type: 'cloudActionResult', provider, action: 'disconnect', ok: true })
          }
          catch (error) {
            const errMsg = error instanceof Error ? error.message : String(error)
            this.view?.webview.postMessage({ type: 'cloudActionResult', provider, action: 'disconnect', ok: false, error: errMsg })
          }
          break
        }
        case 'cloudRefreshModels': {
          const provider = msg.provider
          if (!isCloudProviderType(provider))
            break
          try {
            const entry = await syncCloudProvider(provider)
            await this.afterCloudChange(provider)
            this.view?.webview.postMessage({ type: 'cloudActionResult', provider, action: 'refreshModels', ok: true, models: entry.models.length })
          }
          catch (error) {
            const errMsg = error instanceof Error ? error.message : String(error)
            this.view?.webview.postMessage({ type: 'cloudActionResult', provider, action: 'refreshModels', ok: false, error: errMsg })
          }
          break
        }
        case 'cloudOpenUrl': {
          if (typeof msg.url === 'string' && /^https:\/\//.test(msg.url))
            void vscode.env.openExternal(vscode.Uri.parse(msg.url))
          break
        }
        case 'detectCapabilities': {
          const pid = msg.pid as string
          const mid = msg.mid as string
          const requestId = msg.requestId as string
          const providers = getState().providers || []
          const p = msg.draft || providers.find((x: any) => x.id === pid)
          try {
            if (!p)
              throw new Error('Provider not found')
            const modelId = typeof msg.modelId === 'string' ? msg.modelId.trim() : ''
            if (!modelId)
              throw new Error('API model is empty')
            const result = await detectModelCapabilities({ provider: p, modelId })
            this.view?.webview.postMessage({ type: 'detectCapabilitiesResult', requestId, pid, mid, result })
          }
          catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err)
            this.view?.webview.postMessage({ type: 'detectCapabilitiesResult', requestId, pid, mid, error: errMsg })
          }
          break
        }
        case 'testWebSearch': {
          const reply = { type: 'testWebSearchResult', requestId: msg.requestId }
          try {
            const { testWebSearchProviders } = await import('../server/handlers/agent/web')
            const result = await testWebSearchProviders(msg.query, msg.config?.search ?? msg.search)
            webviewView.webview.postMessage({ ...reply, result })
          }
          catch (err) {
            webviewView.webview.postMessage({ ...reply, error: err instanceof Error ? err.message : String(err) })
          }
          break
        }
        case 'saveWebTools': {
          try {
            const { updateWebTools } = await import('../server/config/searchConfigStore')
            await updateWebTools((draft) => {
              Object.assign(draft, msg.config)
            })
            await refreshState()
            this.postState()
          }
          catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err)
            this.view?.webview.postMessage({ type: 'toast', text: `Save search config failed: ${errMsg}`, level: 'error', duration: 6000 })
          }
          break
        }
        case 'getQuota':
          await this.pushQuota(msg.force === true, isQuotaProviderKey(msg.provider) ? msg.provider : undefined)
          break
        case 'saveUtilityModel': {
          try {
            await setUtilityModel(typeof msg.modelId === 'string' ? msg.modelId : '')
            const state = await refreshState()
            this.postState()
            this.view?.webview.postMessage({
              type: 'utilityModelActionResult',
              action: 'save',
              ok: true,
              state,
              utilityModel: state.utilityModel,
            })
          }
          catch (error) {
            this.view?.webview.postMessage({
              type: 'utilityModelActionResult',
              action: 'save',
              ok: false,
              error: error instanceof Error ? error.message : String(error),
            })
          }
          break
        }
        case 'runUtilityModelTests': {
          const requestId = msg.requestId
          const modelId = typeof msg.modelId === 'string' && msg.modelId.trim() ? msg.modelId : undefined
          const requested = Array.isArray(msg.caseIds) ? msg.caseIds.filter(isUtilityTestCaseId) : []
          const caseIds = requested.length > 0 ? requested : UTILITY_TEST_CASES.map(item => item.id)
          for (const caseId of caseIds) {
            if (!this.view)
              break
            this.view.webview.postMessage({ type: 'utilityTestCaseStarted', requestId, caseId })
            const result = await testUtilityCase({ caseId, ...(modelId ? { modelId } : {}) })
            this.view?.webview.postMessage({ type: 'utilityTestCaseResult', requestId, caseId, result })
          }
          this.view?.webview.postMessage({ type: 'utilityTestCaseDone', requestId })
          break
        }
        case 'saveProviders': {
          const next = msg.providers as ProviderEntry[]
          const requestId = typeof msg.requestId === 'string' ? msg.requestId : undefined
          const targetIds = Array.isArray(msg.targetIds) ? msg.targetIds : undefined
          try {
            await updateProviders((draft) => {
              draft.providers = next
            })
            resetProviderInstanceCache()
            bumpRefreshSignal()
            const state = await refreshState()
            this.postState()
            if (requestId) {
              this.view?.webview.postMessage({
                type: 'saveProvidersResult',
                requestId,
                targetIds,
                ok: true,
                state,
              })
            }
            else {
              this.view?.webview.postMessage({ type: 'toast', text: 'Providers saved.', level: 'info' })
            }
          }
          catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err)
            if (requestId) {
              this.view?.webview.postMessage({
                type: 'saveProvidersResult',
                requestId,
                targetIds,
                ok: false,
                error: errMsg,
              })
            }
            else {
              this.view?.webview.postMessage({ type: 'toast', text: `Save failed: ${errMsg}`, level: 'error', duration: 6000 })
            }
          }
          break
        }
      }
    })

    this.disposeStateListener?.dispose()
    this.disposeStateListener = onStateChange(() => this.postState())
    webviewView.onDidDispose(() => {
      this.disposeStateListener?.dispose()
      this.disposeStateListener = undefined
      this.view = undefined
      for (const login of this.cloudLogins.values())
        login.cancel()
      this.cloudLogins.clear()
    })
  }

  private postState() {
    if (!this.view)
      return
    const s = getState()
    this.view.webview.postMessage({ type: 'state', state: s })
  }
}
