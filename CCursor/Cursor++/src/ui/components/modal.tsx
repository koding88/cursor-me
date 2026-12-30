import type { IconName, IconTone } from './icons'
import { Icon } from './icons'

/**
 * 通用 Modal 组件 — 浮动顶层对话框，可复用。
 *
 * showExpr: Alpine 表达式控制显隐 (如 "$store.app.searchDialogOpen")
 * title: 标题文字
 * icon / tone: 标题前的图标及语义色
 */
export interface ModalProps {
  showExpr: string
  title: string
  icon: IconName
  tone: IconTone
  children: any
}

export function Modal({ showExpr, title, icon, tone, children }: ModalProps) {
  return (
    <div class="modal-backdrop" x-show={showExpr} x-cloak {...{ 'x-on:click.self': `${showExpr} = false` }}>
      <div class="modal-dialog" role="dialog" aria-modal="true" aria-label={title}>
        <div class="modal-header">
          <span class="modal-title">
            <Icon name={icon} size={18} tone={tone} />
            {title}
          </span>
          <button class="icon-btn modal-close" title="Close" aria-label="Close" x-on:click={`${showExpr} = false`}><Icon name="close" /></button>
        </div>
        <div class="modal-body">
          {children}
        </div>
      </div>
    </div>
  )
}
