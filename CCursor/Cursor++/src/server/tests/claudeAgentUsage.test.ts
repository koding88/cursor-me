import { describe, expect, it } from 'vitest'
import { createUsageTracker } from '../handlers/llm/claude-agent'

describe('claude-agent usage tracker', () => {
  it('uses message_start prompt size instead of inflated final usage', () => {
    const tracker = createUsageTracker()
    tracker.update('msg-1', {
      input_tokens: 12,
      cache_read_input_tokens: 230_000,
      cache_creation_input_tokens: 23_000,
      output_tokens: 1,
    }, 'start')
    tracker.markPrimary('msg-1')
    // CLI final usage observed at 1.45M prompt tokens on a ~253K context; must not override message_start.
    tracker.update('msg-1', {
      input_tokens: 12,
      cache_read_input_tokens: 1_210_000,
      cache_creation_input_tokens: 238_000,
      output_tokens: 6_488,
    }, 'final')
    const usage = tracker.snapshot()
    expect(usage.inputTokens).toBe(12)
    expect(usage.promptTokens).toBe(253_012)
    expect(usage.cacheReadTokens).toBe(230_000)
    expect(usage.cacheWriteTokens).toBe(23_000)
    expect(usage.outputTokens).toBe(6_488)
  })

  it('ignores auxiliary messages that arrive after the visible assistant reply', () => {
    const tracker = createUsageTracker()
    tracker.update('main', { input_tokens: 10, cache_read_input_tokens: 100_000, cache_creation_input_tokens: 5_000, output_tokens: 3 }, 'start')
    tracker.markPrimary('main')
    tracker.update('aux', { input_tokens: 10, cache_read_input_tokens: 900_000, cache_creation_input_tokens: 0, output_tokens: 1 }, 'start')
    const usage = tracker.snapshot()
    expect(usage.promptTokens).toBe(105_010)
    expect(usage.outputTokens).toBe(4)
  })

  it('falls back to final usage when no message_start was streamed', () => {
    const tracker = createUsageTracker()
    tracker.update('msg-2', {
      input_tokens: 20,
      cache_read_input_tokens: 1000,
      cache_creation_input_tokens: 500,
      output_tokens: 40,
    }, 'final')
    tracker.markPrimary('msg-2')
    expect(tracker.snapshot()).toEqual({
      inputTokens: 20,
      outputTokens: 40,
      promptTokens: 1520,
      cacheReadTokens: 1000,
      cacheWriteTokens: 500,
    })
  })
})
