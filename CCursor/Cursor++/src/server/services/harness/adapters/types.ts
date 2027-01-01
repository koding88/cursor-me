import type { HarnessStream } from '../harnessStream'
import type { HarnessTransport } from '../transport'

export type JsonObject = Record<string, unknown>

export interface HarnessRunContext {
  /** Unique per run; names every file the run creates. */
  runId: string
  /** <runtimeRoot>/<mode>: persistent, so sessions can be resumed. */
  root: string
  home: string
  cwd: string
  prompt: string
  /** Attached images, already on disk. */
  imagePaths: string[]
  resumeId: string | undefined
  /** Gateway URL of this run, without a protocol suffix. */
  gatewayUrl: string
  token: string
}

export interface HarnessLaunch {
  args: string[]
  /** Added to the isolated base environment. */
  env: Record<string, string>
  /** Written (0600) before launch and deleted afterwards: they contain the run's token. */
  configFile?: { path: string, content: string }
}

export interface HarnessAdapter {
  name: string
  /** A zero exit without a reported result is a failure. */
  requiresResult: boolean
  launch: (context: HarnessRunContext) => HarnessLaunch
  /** Translate one stdout event into calls on `stream`. */
  createParser: (stream: HarnessStream, runId: string) => (event: JsonObject) => void
  /** Rich transport (streaming, questions, permissions). Used instead of launch/createParser when present. */
  run?: HarnessTransport
}
