/**
 * Inline SVG icon set — 20x20 grid, 1.75 stroke, round caps, currentColor.
 *
 * Every icon is one path string, so it stays cheap inside Alpine x-for templates.
 * Color comes from a tone class (see --tone-* in styles.ts), never from the icon itself.
 */
import type { BrandName } from './brand-icons'
import { BRAND_ICON_PATHS } from './brand-icons'

/** Circle as a path segment */
function circle(cx: number, cy: number, r: number): string {
  return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`
}

/** Rounded rectangle as a path segment */
function rect(x: number, y: number, w: number, h: number, r: number): string {
  return `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}z`
}

const PAGE = 'M11.5 2.5H6A1.5 1.5 0 0 0 4.5 4v12A1.5 1.5 0 0 0 6 17.5h8a1.5 1.5 0 0 0 1.5-1.5V6.5zM11.5 2.5v4h4'

const ICONS = {
  // Sections and server
  'server': `${rect(3, 3.25, 14, 5.75, 1.5)}${rect(3, 11, 14, 5.75, 1.5)}M6 6.1h.01M6 13.9h.01M10 6.1h4M10 13.9h4`,
  'pulse': 'M2 10h3.5l2-5.5 4 11 2.2-5.5H18',
  'plug': 'M7 2.5v4M13 2.5v4M4.5 6.5h11v3a5.5 5.5 0 0 1-11 0zM10 15v3',
  'commit': `${circle(10, 10, 3)}M2 10h5M13 10h5`,

  // Actions
  'plus': 'M10 4v12M4 10h12',
  'check': 'M4 10.5 8.2 15 16 5.5',
  'close': 'M5 5l10 10M15 5 5 15',
  'undo': 'M3.5 3.5v5H8.5M3.9 8.5a6.6 6.6 0 1 1-.3 3.8',
  'trash': 'M3.5 5.5h13M7.5 5.5V3h5v2.5M5 5.5l.8 11.5h8.4L15 5.5M8.4 9v4.5M11.6 9v4.5',
  'play': 'M6 4v12l10-6z',
  'stop': rect(5, 5, 10, 10, 1.5),
  'swap': 'M3.5 6.5h12M12.5 3.5l3 3-3 3M16.5 13.5h-12M7.5 10.5l-3 3 3 3',
  'cloud-down': 'M5.6 14.2a3.4 3.4 0 0 1-.5-6.7 5.2 5.2 0 0 1 9.9-.3 3.6 3.6 0 0 1-.4 7M10 9v8.5M7.2 14.7l2.8 2.8 2.8-2.8',
  'cloud': 'M5.6 15.2a3.5 3.5 0 0 1-.5-7 5.4 5.4 0 0 1 10.3-.3 3.8 3.8 0 0 1-.4 7.3z',
  'chevron-right': 'M7.5 4.5 13 10l-5.5 5.5',
  'chevron-up': 'M4.5 12.5 10 7l5.5 5.5',
  'chevron-down': 'M4.5 7.5 10 13l5.5-5.5',

  // Fields
  'tag': 'M3 3.8a.8.8 0 0 1 .8-.8h5.7l7.4 7.4a1.6 1.6 0 0 1 0 2.2l-4.3 4.3a1.6 1.6 0 0 1-2.2 0L3 9.5zM6.7 6.7h.01',
  'chip': `${rect(5, 5, 10, 10, 2)}M8.5 8.5h3v3h-3zM8 2.5V5M12 2.5V5M8 15v2.5M12 15v2.5M2.5 8H5M2.5 12H5M15 8h2.5M15 12h2.5`,
  'lock': `${rect(4, 9, 12, 8, 2)}M6.8 9V6.2a3.2 3.2 0 0 1 6.4 0V9M10 12.2v1.6`,
  'link': 'M8.2 11.8a3.4 3.4 0 0 0 4.9 0l3-3a3.5 3.5 0 0 0-4.9-4.9l-1 1M11.8 8.2a3.4 3.4 0 0 0-4.9 0l-3 3a3.5 3.5 0 0 0 4.9 4.9l1-1',
  'key': `${circle(6.8, 13.2, 3.8)}M9.6 10.4 17 3M13.2 6.8l2.6 2.6`,
  'globe': `${circle(10, 10, 7.5)}M2.5 10h15M10 2.5c2.2 2.1 3.3 4.6 3.3 7.5s-1.1 5.4-3.3 7.5c-2.2-2.1-3.3-4.6-3.3-7.5s1.1-5.4 3.3-7.5z`,
  'braces': 'M7.5 3h-.9a1.9 1.9 0 0 0-1.9 1.9v2.6c0 1.4-.8 2.5-2.2 2.5 1.4 0 2.2 1.1 2.2 2.5v2.6A1.9 1.9 0 0 0 6.6 17h.9M12.5 3h.9a1.9 1.9 0 0 1 1.9 1.9v2.6c0 1.4.8 2.5 2.2 2.5-1.4 0-2.2 1.1-2.2 2.5v2.6a1.9 1.9 0 0 1-1.9 1.9h-.9M8.4 10h.01M11.6 10h.01',
  'ruler': `${rect(2.5, 6.5, 15, 7, 1.5)}M6.2 6.5V9M10 6.5v3.4M13.8 6.5V9`,
  'hash': 'M7.6 3 6.2 17M13.8 3l-1.4 14M3.5 7.4h13.3M3.2 12.6h13.3',
  'note': 'M4.5 4h11A1.5 1.5 0 0 1 17 5.5v6a1.5 1.5 0 0 1-1.5 1.5H9.5l-3.3 3.3V13H4.5A1.5 1.5 0 0 1 3 11.5v-6A1.5 1.5 0 0 1 4.5 4zM6.5 8.5h7',

  'eye': `M2 10c1.9-3.6 4.6-5.4 8-5.4s6.1 1.8 8 5.4c-1.9 3.6-4.6 5.4-8 5.4S3.9 13.6 2 10z${circle(10, 10, 2.3)}`,
  'eye-off': 'M2 8c1.9 3.6 4.6 5.4 8 5.4s6.1-1.8 8-5.4M10 13.4v2.8M5.4 12.2l-1.6 2.3M14.6 12.2l1.6 2.3',
  'copy': 'M7.5 7.5h8A1.5 1.5 0 0 1 17 9v8a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 6 17V9a1.5 1.5 0 0 1 1.5-1.5zM4 13V4.5A1.5 1.5 0 0 1 5.5 3H14',

  // Models and capabilities
  'cube': 'M10 2.5 16.5 6v8L10 17.5 3.5 14V6zM3.7 6.1 10 9.6l6.3-3.5M10 9.6v7.7',
  'cube-plus': 'M16.5 9V6L10 2.5 3.5 6v8l6 3.3M3.7 6.1 10 9.6l6.3-3.5M10 9.6v2.6M15 12v6M12 15h6',
  'terminal': `${rect(2.5, 4, 15, 12, 2.5)}M6 7.8 8.4 10 6 12.2M10.8 12.4h3.4`,
  'image': `${rect(2.5, 3.5, 15, 13, 2.5)}${circle(7, 7.8, 1.4)}M3 14.5l4.2-3.7 3 2.6 3.2-3.4 4.1 4`,
  'command': 'M7.5 7.5h5v5h-5zM7.5 7.5H5.4a2.1 2.1 0 1 1 2.1-2.1zM12.5 7.5V5.4a2.1 2.1 0 1 1 2.1 2.1zM12.5 12.5h2.1a2.1 2.1 0 1 1-2.1 2.1zM7.5 12.5v2.1a2.1 2.1 0 1 1-2.1-2.1z',
  'bolt': 'M11.8 2.5 4.5 11.5h4.8L8.2 17.5l7.3-9h-4.8z',
  'brain': 'M10 4.2a2.7 2.7 0 0 0-5 1.4A2.9 2.9 0 0 0 3.2 10a3 3 0 0 0 1.9 4.6 2.6 2.6 0 0 0 4.9.8zM10 4.2a2.7 2.7 0 0 1 5 1.4 2.9 2.9 0 0 1 1.8 4.4 3 3 0 0 1-1.9 4.6 2.6 2.6 0 0 1-4.9.8M6.4 9c1.1 0 1.8.6 2 1.6M13.6 9c-1.1 0-1.8.6-2 1.6',
  'sliders': `M3 6h6M13 6h4M3 14h3M10 14h7${circle(11, 6, 2)}${circle(8, 14, 2)}`,
  'gauge': 'M3.8 15a7.5 7.5 0 1 1 12.4 0M10 11.5l3.2-4M10 11.5h.01',
  'sparkles': 'M10 2.5l1.6 4.8 4.9 1.7-4.9 1.7L10 15.5l-1.6-4.8L3.5 9l4.9-1.7zM15.8 13l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z',

  // Web tools
  'globe-search': `M17 8.6A7.2 7.2 0 1 0 8.6 17M9.8 2.6c-2.2 2-3.2 4.5-3.2 7.2s.7 5 2 7.2M9.8 2.6c1.5 1.4 2.4 3 2.8 4.8M2.7 9.8h5.6${circle(13, 13, 3)}M15.2 15.2 18 18`,
  'search': `${circle(8.8, 8.8, 5.8)}M13.2 13.2l4.3 4.3`,
  'page-down': `${PAGE}M10 9v5.2M7.8 12l2.2 2.2 2.2-2.2`,
  'flask': 'M7.8 2.8h4.4M8.7 2.8v5L4.3 15a1.6 1.6 0 0 0 1.4 2.4h8.6a1.6 1.6 0 0 0 1.4-2.4l-4.4-7.2v-5M6.2 12.5h7.6',
  'compass': `${circle(10, 10, 7.5)}M13.4 6.6l-2.1 4.7-4.7 2.1 2.1-4.7z`,
  'constellation': `${circle(4.5, 13.3, 1.7)}${circle(9.8, 4.6, 1.7)}${circle(15.7, 9, 1.7)}${circle(12, 15.6, 1.7)}M5.4 11.8l3.5-5.7M11.2 5.6l3.1 2.3M14.9 10.5l-2.1 3.6M6.1 13.8l4.2 1.2`,
  'telescope': 'M2.6 11.2 12.4 5l2.7 4.4-9.9 6zM12.4 5l2.4-1.5 3.1 5-2.8.9M9.6 12.8 7.4 17.5M10.6 12.2l3 5.3',
  'shield': 'M10 2.5 16.2 4.8v4.7c0 3.7-2.6 6.5-6.2 8-3.6-1.5-6.2-4.3-6.2-8V4.8zM7.2 9.8l2 2 3.6-3.8',
  'flame': 'M10.8 2.5c.4 3 4.7 4.8 4.7 9.4a5.5 5.5 0 0 1-11 0c0-2 .9-3.5 2.2-4.7.2 1.4.8 2.1 1.7 2.4.1-2.7.6-5 2.4-7.1zM10 17.3c-1.4-.5-2.1-1.4-2.1-2.6 0-1.1.8-1.8 2.1-2.9 1.3 1.1 2.1 1.8 2.1 2.9 0 1.2-.7 2.1-2.1 2.6z',
  'rank': `M3 4.5h11M3 9h4M3 13.5h3.5${circle(12.2, 11.2, 3.5)}M14.8 13.8l2.9 2.9`,
  'waves': 'M2.5 5.5c2.5-2.2 5-2.2 7.5 0s5 2.2 7.5 0M2.5 10c2.5-2.2 5-2.2 7.5 0s5 2.2 7.5 0M2.5 14.5c2.5-2.2 5-2.2 7.5 0s5 2.2 7.5 0',
  'hub': `${circle(10, 10, 2.4)}${circle(4, 4.5, 1.6)}${circle(16, 4.5, 1.6)}${circle(10, 16.8, 1.4)}M5.2 5.6l3 2.7M14.8 5.6l-3 2.7M10 12.4v3`,
  'package': `${rect(3, 7.5, 14, 9.5, 1.5)}M3.3 8 5.4 3.5h9.2L16.7 8M10 3.5v4M8 11h4`,

  // Provider types
  'dawn': 'M5.5 13a4.5 4.5 0 0 1 9 0M2 16.5h16M10 2.8v2.7M4 6l1.8 1.8M16 6l-1.8 1.8',
  'chat': 'M10 3.2c4.3 0 7.5 2.7 7.5 6.2s-3.2 6.2-7.5 6.2c-.9 0-1.8-.1-2.6-.4L3.6 17l.9-3.3a5.8 5.8 0 0 1-2-4.3c0-3.5 3.2-6.2 7.5-6.2zM6.8 9.4h.01M10 9.4h.01M13.2 9.4h.01',
  'reply': 'M3 4h14M3 8.5h7M17 8.5v2.7a3 3 0 0 1-3 3H6.5M9.7 11l-3.2 3.2 3.2 3.3',
  'twins': `${circle(7.3, 8.4, 4.8)}${circle(12.7, 11.6, 4.8)}`,

  // Files and status
  'route': `${circle(5, 4.5, 2)}${circle(5, 15.5, 2)}${circle(15, 6, 2)}M5 6.5v7M15 8c0 3.8-10 1.4-10 5.5`,
  'file-code': `${PAGE}M8.4 9.8l-1.7 2 1.7 2M11.6 9.8l1.7 2-1.7 2`,
  'info': `${circle(10, 10, 7.5)}M10 9.2v4.3M10 6.5h.01`,
  'warning': 'M10 3l7.8 13.5H2.2zM10 8v3.8M10 14h.01',
  'error': 'M7 2.8h6L17.2 7v6L13 17.2H7L2.8 13V7zM10 6.5v4.2M10 13.5h.01',
  'help': `${circle(10, 10, 7.5)}M7.9 7.9a2.2 2.2 0 1 1 3.1 2.1c-.7.3-1 .7-1 1.4M10 13.9h.01`,
} as const

export type IconName = keyof typeof ICONS

/** Meaning → color. Values live in styles.ts with light-theme overrides. */
export type IconTone = 'orange' | 'green' | 'teal' | 'blue' | 'cyan' | 'violet' | 'pink' | 'amber' | 'red'

export interface IconProps {
  name: IconName
  /** Rendered size in px */
  size?: number
  tone?: IconTone
  class?: string
}

/** Decorative by design: the control or the text next to it carries the accessible name. */
export function Icon({ name, size = 14, tone, class: extra }: IconProps) {
  const className = ['icon', tone && `tone-${tone}`, extra].filter(Boolean).join(' ')
  return (
    <svg class={className} width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  )
}

/** Cursor++ mark: a prompt caret and a plus. The plus gains its diagonal rays when BYOK is on. */
export function BrandMark() {
  return (
    <svg class="brand-mark" width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
      <path d="M3 7.5l7 7.5-7 7.5" />
      <path class="brand-mark-plus" d="M21 7.5v15M13.5 15h15" />
      <path class="brand-mark-rays" d="M16.6 10.6l8.8 8.8M25.4 10.6l-8.8 8.8" />
    </svg>
  )
}

export interface BrandIconProps {
  name: BrandName
  /** Rendered size in px */
  size?: number
  tone?: IconTone
  class?: string
}

/** Filled 24x24 brand mark; color follows currentColor so tone classes still apply. */
export function BrandIcon({ name, size = 14, tone, class: extra }: BrandIconProps) {
  const className = ['brand-icon', tone && `tone-${tone}`, extra].filter(Boolean).join(' ')
  return (
    <svg class={className} width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={BRAND_ICON_PATHS[name]} />
    </svg>
  )
}

/** Brand mark per provider type; fall back to a generic glyph when no brand exists. */
export const PROVIDER_TYPE_ICONS: Record<string, { brand?: BrandName, icon?: IconName, tone: IconTone }> = {
  'anthropic': { brand: 'claude', tone: 'orange' },
  'openai-chat': { brand: 'openai', tone: 'green' },
  'openai-responses': { brand: 'openai', tone: 'teal' },
  'gemini': { brand: 'gemini', tone: 'violet' },
}

/** Renders every type glyph; CSS shows the one that matches the bound `is-<type>` class. */
export function ProviderTypeIcon({ typeExpr }: { typeExpr: string }) {
  return (
    <span class="ptype" aria-hidden="true" x-bind:class={`'is-' + ${typeExpr}`}>
      {Object.entries(PROVIDER_TYPE_ICONS).map(([type, cfg]) => cfg.brand
        ? <BrandIcon name={cfg.brand} tone={cfg.tone} size={20} class={`ptype-item ptype-${type}`} />
        : <Icon name={cfg.icon!} tone={cfg.tone} size={20} class={`ptype-item ptype-${type}`} />)}
    </span>
  )
}
