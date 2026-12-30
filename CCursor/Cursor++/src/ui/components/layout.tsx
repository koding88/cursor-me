/**
 * Root layout — Hono JSX 生成完整 HTML, 内嵌 Alpine 指令 + webview JS
 *
 * renderHtml(webviewJs) 在 extension host 侧调用一次,
 * 产出的 HTML 字符串赋给 webview.html, 之后 Alpine.js 接管所有交互。
 */
import { Banner } from './banner'
import { CloudProviders } from './cloud-providers'
import { ConfirmDialog } from './confirm-dialog'
import { Footer } from './footer'
import { Icon } from './icons'
import { Providers } from './providers'
import { WebToolsButton, WebToolsDialog } from './search-section'
import { Server } from './server'
import { styles } from './styles'
import { ToastContainer } from './toast'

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
        <Banner />

        <h3>
          <span class="h3-title">
            <Icon name="server" size={16} tone="blue" />
            Server
          </span>
          <span class="section-version">
            <Icon name="commit" size={12} />
            <span {...{ 'x-effect': '$el.textContent = \'v\' + ($store.app.state?.version || \'\')' }}></span>
          </span>
        </h3>
        <Server />

        <h3>
          <span class="h3-title">
            <Icon name="cloud" size={16} tone="blue" />
            Cloud Subscriptions
          </span>
        </h3>
        <CloudProviders />

        <h3>
          <span class="h3-title">
            <Icon name="plug" size={16} tone="orange" />
            Custom Providers
          </span>
          <span class="h3-actions">
            <WebToolsButton />
            <button class="tiny" x-on:click="$store.app.addProvider()">
              <Icon name="plus" size={12} />
              Add
            </button>
          </span>
        </h3>
        <Providers />

        <WebToolsDialog />
        <ConfirmDialog />

        <Footer />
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
