import type { HarnessMode } from '../data/defaults'
import { describe, expect, it } from 'vitest'
import { HARNESS_MODES } from '../data/defaults'
import { buildStatsigBootstrap } from '../services/harness/statsigBootstrap'

/**
 * Static Statsig bootstrap for Route B: agent_host_local_loop must be ON when harnessMode='cursor'
 * so the host chooses the managed-local loop; OFF otherwise. No unsafe transport gates.
 */
function parse(mode: HarnessMode) {
  return JSON.parse(buildStatsigBootstrap(mode).config)
}

describe('buildStatsigBootstrap', () => {
  it('produces a valid Statsig bootstrap envelope', () => {
    const cfg = parse('cursor')
    expect(cfg.has_updates).toBe(true)
    expect(cfg).toHaveProperty('feature_gates')
    expect(cfg).toHaveProperty('dynamic_configs')
    expect(cfg).toHaveProperty('layer_configs')
    expect(cfg).toHaveProperty('user')
    expect(buildStatsigBootstrap('cursor')).toHaveProperty('generatedAtMs')
  })

  it('enables agent_host_local_loop only on Route B', () => {
    for (const mode of HARNESS_MODES)
      expect(parse(mode).feature_gates.agent_host_local_loop.value, mode).toBe(mode === 'cursor')
  })

  it('does not enable unsafe transport gates', () => {
    const gates = parse('cursor').feature_gates
    for (const unsafe of ['agent_host_daemon_lifecycle', 'nal_websocket_client', 'cursor_agent_host_move_exec', 'mcp_control_service_client_cutover', 'hosted_mcp_routing_enabled']) {
      if (gates[unsafe])
        expect(gates[unsafe].value).toBe(false)
    }
  })

  it('shapes each gate like a Statsig feature gate entry', () => {
    const gate = parse('cursor').feature_gates.agent_host_local_loop
    expect(gate).toMatchObject({ name: 'agent_host_local_loop', id_type: 'userID' })
    expect(Array.isArray(gate.secondary_exposures)).toBe(true)
    expect(typeof gate.rule_id).toBe('string')
  })
})
