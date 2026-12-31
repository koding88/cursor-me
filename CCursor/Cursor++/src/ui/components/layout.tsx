/**
 * Sidebar panel — the provider / quota / utility / web tools controls moved to
 * Settings → Quota & Usage (renderer enhancer); this panel only points there.
 */
import { Icon } from './icons'
import { styles } from './styles'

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
            <Icon name="sliders" size={16} tone="teal" />
            Cursor++ Settings
          </span>
        </h3>
        <div class="utility-summary">
          <div class="utility-summary-text">
            <span class="utility-model-name">Moved to Settings</span>
            <span class="utility-model-sub">
              Cloud Subscriptions, Providers, Utility Model and Web Tools are now in Settings → Quota &amp; Usage. Model refresh is in Settings → Models.
            </span>
          </div>
        </div>
        <script dangerouslySetInnerHTML={{ __html: webviewJs }} />
      </body>
    </html>
  )
}

/** 生成完整 HTML 字符串 (extension host 侧调用) */
export function renderHtml(webviewJs: string, codiconUri?: string): string {
  const html = (<Layout webviewJs={webviewJs} codiconUri={codiconUri} />).toString()
  return `<!DOCTYPE html>${html}`
}
