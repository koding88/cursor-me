/**
 * Static Statsig bootstrap config for Route B.
 *
 * The Cursor host picks managed-local for a turn only when the feature gate agent_host_local_loop
 * is ON (default false; normally served by Cursor's remote Statsig). For Route B we can serve a
 * static bootstrap locally with that gate enabled, and a few other safe gates, without contacting
 * Cursor. Unsafe transport/lifecycle gates are deliberately kept OFF (docs §8.5).
 *
 * This builds the config JSON only; wiring it into the AnalyticsService/BootstrapStatsig handler and
 * the routing whitelist is an opt-in (it changes gate sourcing app-wide), kept separate from the
 * default redirect so Route A / the current remote-gate behavior is unaffected.
 */
import type { HarnessMode } from '../../data/defaults'
import { BYOK_AUTH_ID } from '../../services/account/DashboardService'

interface StatsigGate {
  name: string
  value: boolean
  rule_id: string
  id_type: string
  secondary_exposures: unknown[]
}

function gate(name: string, value: boolean): StatsigGate {
  return { name, value, rule_id: 'byok', id_type: 'userID', secondary_exposures: [] }
}

export interface StatsigBootstrap {
  config: string
  generatedAtMs: number
}

export function buildStatsigBootstrap(mode: HarnessMode): StatsigBootstrap {
  const localLoop = mode === 'cursor'
  const feature_gates: Record<string, StatsigGate> = {
    // Route B gate: lets the host run the official managed-local harness loop. Only 'cursor' wants it;
    // 'ccursor' and the external CLI harnesses take the connect route to the local server.
    agent_host_local_loop: gate('agent_host_local_loop', localLoop),
    // Safe UX gate kept on so small helper features behave.
    'chat-auto-title': gate('chat-auto-title', true),
    // Unsafe transport/lifecycle gates kept explicitly OFF.
    agent_host_daemon_lifecycle: gate('agent_host_daemon_lifecycle', false),
    cursor_agent_host_move_exec: gate('cursor_agent_host_move_exec', false),
    nal_websocket_client: gate('nal_websocket_client', false),
    mcp_control_service_client_cutover: gate('mcp_control_service_client_cutover', false),
    hosted_mcp_routing_enabled: gate('hosted_mcp_routing_enabled', false),
  }
  const config = {
    has_updates: true,
    user: { userID: BYOK_AUTH_ID, customIDs: {} },
    feature_gates,
    dynamic_configs: {},
    layer_configs: {},
  }
  return { config: JSON.stringify(config), generatedAtMs: Date.now() }
}
