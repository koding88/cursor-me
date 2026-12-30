import { Icon } from './icons'

/** Server 状态行 */
export function Server() {
  return (
    <div x-show="$store.app.state" class="server-row">
      <span>
        <span class="status-dot" {...{ 'x-bind:class': '$store.app.state?.server === "offline" ? "offline" : "online"' }}></span>
        <Icon name="pulse" class="server-pulse" />
        <span class="server-label" x-text="$store.app.serverLabel"></span>
      </span>
      <button
        class="secondary"
        x-show="$store.app.state?.server === 'local' || $store.app.state?.server === 'offline'"
        x-bind:disabled="$store.app.state?.serverIssue === 'port_occupied'"
        x-bind:title="$store.app.state?.serverIssue === 'port_occupied' ? 'Port is occupied by another process' : ''"
        x-on:click="$store.app.post('toggleServer')"
        {...{ 'x-bind:class': '{ \'is-running\': $store.app.state?.server === \'local\' }' }}
      >
        <Icon name="stop" size={12} tone="red" class="when-running" />
        <Icon name="play" size={12} tone="green" class="when-stopped" />
        <span x-text="$store.app.state?.server === 'local' ? 'Stop Server' : 'Start Server'"></span>
      </button>
    </div>
  )
}
