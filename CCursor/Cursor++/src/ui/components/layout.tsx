/**
 * Root layout — Hono JSX 生成完整 HTML, 内嵌 Alpine 指令 + webview JS
 *
 * renderHtml(webviewJs) 在 extension host 侧调用一次,
 * 产出的 HTML 字符串赋给 webview.html, 之后 Alpine.js 接管所有交互。
 */
import { CloudProviders } from './cloud-providers'
import { ConfirmDialog } from './confirm-dialog'
import { Icon } from './icons'
import { Providers } from './providers'
import { WebToolsDialog, WebToolsSummary } from './search-section'
import { styles } from './styles'
import { ToastContainer } from './toast'
import { UtilityModel, UtilityModelDialog } from './utility-model'

function Layout({ webviewJs, codiconUri }: { webviewJs: string, codiconUri?: string }) {
  const codiconCss = codiconUri
    ? `@font-face { font-family: 'codicon'; font-display: block; src: url('${codiconUri}') format('truetype'); }
       .codicon { font-family: 'codicon'; font-size: 14px; line-height: 1; display: inline-block; -webkit-font-smoothing: antialiased; }
       .codicon::before { display: inline-block; }
       .codicon-eye::before { content: "\\ea70"; }
       .codicon-eye-closed::before { content: "\\eae7"; }`
    : ''

  return (
    <html>
      <head>
        <meta charset="UTF-8" />
        {/* Raw HTML: JSX text would escape > and quotes, which breaks CSS selectors */}
        <style dangerouslySetInnerHTML={{ __html: codiconCss + styles }} />
      </head>
      <body x-data>
        <h3>
          <span class="h3-title">
            <Icon name="cloud" size={16} tone="blue" />
            Cloud Subscriptions
          </span>
        </h3>
        <CloudProviders />

        <h3>
          <span class="h3-title">
            <Icon name="sliders" size={16} tone="teal" />
            Utility Model
          </span>
        </h3>
        <UtilityModel />

        <h3>
          <span class="h3-title">
            <Icon name="globe-search" size={16} tone="blue" />
            Web Tools
          </span>
        </h3>
        <WebToolsSummary />

        <h3>
          <span class="h3-title">
            <Icon name="plug" size={16} tone="orange" />
            Custom Providers
          </span>
          <span class="h3-actions">
            <button
              class="tiny"
              x-on:click="$store.app.addProvider()"
              x-bind:disabled="$store.app.hasNewProvider"
              x-bind:title="$store.app.hasNewProvider ? 'Save or discard the new provider first' : 'Add a custom provider'"
            >
              <Icon name="plus" size={12} />
              Add
            </button>
          </span>
        </h3>
        <Providers />

        <WebToolsDialog />
        <UtilityModelDialog />
        <ConfirmDialog />

        <ToastContainer />

        <script dangerouslySetInnerHTML={{ __html: webviewJs }} />
      </body>
    </html>
  )
}

/** 生成完整 HTML 字符串 (extension host 侧调用) */
/** 生成完整 HTML 字符串 (extension host 侧调用) */
export function renderHtml(webviewJs: string, codiconUri?: string): string {
  const html = (<Layout webviewJs={webviewJs} codiconUri={codiconUri} />).toString()
  return `<!DOCTYPE html>${html}`
}
