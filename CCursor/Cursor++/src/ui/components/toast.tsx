import { Icon } from './icons'

export function ToastContainer() {
  return (
    <div
      class="toast-container"
      {...{ 'x-show': '($store.app.toasts || []).length > 0' }}
      x-cloak
    >
      <template {...{ 'x-for': 't in ($store.app.toasts || [])', 'x-bind:key': 't.id' }}>
        <div
          class="toast"
          {...{
            'x-bind:class': '\'toast-\' + t.level',
            'x-on:click': '$store.app.dismissToast(t.id)',
          }}
        >
          <Icon name="info" size={16} tone="blue" class="on-info" />
          <Icon name="warning" size={16} tone="amber" class="on-warn" />
          <Icon name="error" size={16} class="on-error" />
          <span {...{ 'x-text': 't.text' }}></span>
        </div>
      </template>
    </div>
  )
}
