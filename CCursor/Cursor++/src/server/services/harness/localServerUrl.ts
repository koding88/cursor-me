/** Base URL of this Cursor++ server, as reachable by the harness CLIs it launches. Set by startServer. */
const DEFAULT_BASE_URL = 'http://127.0.0.1:39831'

let base = DEFAULT_BASE_URL

export function setLocalServerBaseUrl(url: string): void {
  base = url.replace(/\/+$/, '')
}

export function getLocalServerBaseUrl(): string {
  return base
}

export function resetLocalServerBaseUrlForTests(): void {
  base = DEFAULT_BASE_URL
}
