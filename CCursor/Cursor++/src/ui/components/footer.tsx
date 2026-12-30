import { Icon } from './icons'

/** 底部操作栏 */
export function Footer() {
  return (
    <div class="footer">
      <button class="secondary" x-on:click="$store.app.post('editRoutes')">
        <Icon name="route" tone="pink" />
        Edit Routes
      </button>
      <button class="secondary" x-on:click="$store.app.post('editProvidersJson')">
        <Icon name="file-code" tone="teal" />
        Edit providers.json
      </button>
    </div>
  )
}
