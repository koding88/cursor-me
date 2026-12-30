import { Icon } from './icons'

/** Confirmation dialog for delete/edit/reset/save actions. */
export function ConfirmDialog() {
  return (
    <div
      class="modal-backdrop confirm-backdrop"
      x-show="$store.app.confirmDialog.open"
      x-cloak
      {...{ 'x-on:click.self': '$store.app.cancelConfirm()' }}
      {...{ 'x-on:keydown.escape.window': '$store.app.confirmDialog.open && $store.app.cancelConfirm()' }}
    >
      <div
        class="modal-dialog confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        {...{ 'x-bind:aria-label': '$store.app.confirmDialog.title' }}
      >
        <div class="modal-header">
          <span class="modal-title">
            <span class="confirm-icon" x-bind:class="{ 'is-danger': $store.app.confirmDialog.danger }">
              <Icon name="warning" size={17} tone="amber" />
            </span>
            <span x-text="$store.app.confirmDialog.title"></span>
          </span>
          <button class="icon-btn modal-close" title="Close" aria-label="Close" x-on:click="$store.app.cancelConfirm()">
            <Icon name="close" />
          </button>
        </div>
        <div class="modal-body confirm-body">
          <p class="confirm-message" x-text="$store.app.confirmDialog.message"></p>
          <p class="confirm-detail" x-show="$store.app.confirmDialog.detail" x-text="$store.app.confirmDialog.detail"></p>
        </div>
        <div class="confirm-actions">
          <button type="button" class="secondary" x-on:click="$store.app.cancelConfirm()">
            <Icon name="close" size={13} />
            Cancel
          </button>
          <button
            type="button"
            class="confirm-accept"
            x-bind:class="{ 'is-danger': $store.app.confirmDialog.danger }"
            x-on:click="$store.app.acceptConfirm()"
          >
            <Icon name="check" size={13} />
            <span x-text="$store.app.confirmDialog.confirmLabel"></span>
          </button>
        </div>
      </div>
    </div>
  )
}
