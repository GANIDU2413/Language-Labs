/**
 * Shared email header helper safe for both server and client email builders.
 * Builds the favicon image URL exclusively from NEXT_PUBLIC_SITE_URL and
 * rejects localhost origins so emails never embed unreachable local URLs.
 */

const FAVICON_PATH = '/images/favicon.png'

function parseProductionOrigin(raw: string | undefined): string | null {
  const trimmed = raw?.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }
    const host = parsed.hostname.toLowerCase()
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host.endsWith('.localhost')
    ) {
      return null
    }
    return parsed.origin
  } catch {
    return null
  }
}

/** Return the full production URL for `/images/favicon.png`, or null if unavailable. */
export function getEmailFaviconUrl(): string | null {
  const origin = parseProductionOrigin(process.env.NEXT_PUBLIC_SITE_URL)
  return origin ? `${origin}${FAVICON_PATH}` : null
}

export interface EmailHeaderOptions {
  /** 'table-row' for table-based email shells, 'div' for div-based shells */
  variant?: 'div' | 'table-row'
  /** Font size in px for the "Language Labs" wordmark (default: 20) */
  fontSize?: number
  /** Padding CSS value for the dark header container */
  padding?: string
}

/** Build the shared dark-blue Language Labs email header without emoji. */
export function emailHeaderHtml(options: EmailHeaderOptions = {}): string {
  const variant = options.variant ?? 'div'
  const fontSize = options.fontSize ?? 20
  const padding =
    options.padding ?? (variant === 'table-row' ? '24px 32px' : '24px')
  const iconUrl = getEmailFaviconUrl()
  const iconHtml = iconUrl
    ? `<img src="${iconUrl}" width="32" height="32" alt="Language Labs" style="vertical-align:middle;margin-right:8px;border:0;display:inline-block;" />`
    : ''
  const lockup = `${iconHtml}<span style="font-size:${fontSize}px;font-weight:bold;color:#FFFFFF;vertical-align:middle;">Language <span style="color:#1E90FF;">Labs</span></span>`

  if (variant === 'table-row') {
    return `<tr>
              <td style="background-color:#0A1628;padding:${padding};text-align:center;">
                ${lockup}
              </td>
            </tr>`
  }

  return `<div style="background:#0A1628;padding:${padding};text-align:center;">
      ${lockup}
    </div>`
}
