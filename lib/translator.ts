import type { Settings, TranslationProvider } from './storage'
import { applyRequestInterceptors, type OpenAIRequest } from './interceptors'

const SHORT_TEXT_LIMIT = 20
export const EXPANSION_RATIO = 3

function looksLikeExplanation(source: string, translated: string): boolean {
  return source.length < SHORT_TEXT_LIMIT && translated.length > source.length * EXPANSION_RATIO
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
}

export function decodeHTML(input: string): string {
  return input.replace(
    /&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g,
    (match, body: string) => {
      if (body[0] === '#') {
        const code =
          body[1] === 'x' || body[1] === 'X'
            ? parseInt(body.slice(2), 16)
            : parseInt(body.slice(1), 10)
        if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match
        try {
          return String.fromCodePoint(code)
        } catch {
          return match
        }
      }
      return NAMED_ENTITIES[body] ?? match
    },
  )
}

export interface TranslationResult {
  texts: string[]
  detectedLang?: string
}

export type TranslatePriority = 'realtime' | 'batch'

export interface TranslateOptions {
  /**
   * Each text is a segment-encoded string (see lib/segments.ts): send the
   * markup as-is and return the raw (still encoded) translation.
   */
  segments?: boolean
  /**
   * Optional latency/cost routing hint for Imp Credits (`POST /api/v1/translate`).
   * Omit (or `'realtime'`) for interactive translation; pass `'batch'` for
   * latency-tolerant background workloads such as file translation.
   */
  priority?: TranslatePriority
}

export interface ProviderCapabilities {
  /**
   * Whether the provider keeps segment tags in its output. Bing's
   * ttranslatev3 keeps the tags but refills them in source order regardless
   * of word order (e.g. "The red car of my friend" → id 0 "我朋友的"), so
   * ids don't match meaning — but segments are written back in output
   * order, not by id, and Bing's linear output is the translation.
   */
  supportsSegments: boolean
}

export const PROVIDER_CAPABILITIES: Record<TranslationProvider, ProviderCapabilities> = {
  microsoft: { supportsSegments: true },
  google: { supportsSegments: true },
  openai: { supportsSegments: true },
  imp: { supportsSegments: true },
}

// Microsoft retired the legacy Edge translation pipeline
// (edge.microsoft.com/translate/auth) on 2026-07-30, so this now goes through
// the Bing web translator: scrape a session from the translator page, then
// call ttranslatev3. The token is valid for one hour; each request accepts at
// most 1000 characters of text.
interface BingSession {
  ig: string
  iid: string
  key: number
  token: string
  expires: number
}

let bingSession: BingSession | null = null
let bingSessionInflight: Promise<BingSession> | null = null

async function getBingSession(): Promise<BingSession> {
  if (bingSession && Date.now() < bingSession.expires) {
    return bingSession
  }
  if (bingSessionInflight) return bingSessionInflight
  bingSessionInflight = (async () => {
    try {
      const resp = await fetch('https://www.bing.com/translator')
      if (!resp.ok) throw new Error(`Bing session failed: ${resp.status}`)
      const html = await resp.text()
      const ig = /IG:"([^"]+)"/.exec(html)?.[1]
      const iid = /data-iid="([^"]+)"/.exec(html)?.[1] ?? 'translator.5023'
      const helper = /params_AbusePreventionHelper\s*=\s*(\[[^\]]+\])/.exec(html)?.[1]
      if (!ig || !helper) {
        throw new Error('Bing session failed: page layout changed')
      }
      const [key, token, duration] = JSON.parse(helper) as [number, string, number]
      bingSession = {
        ig,
        iid,
        key,
        token,
        expires: Date.now() + Math.min(duration || 3600000, 3600000) - 60000,
      }
      return bingSession
    } finally {
      bingSessionInflight = null
    }
  })()
  return bingSessionInflight
}

// Map Google-style/bare codes to the codes Bing expects.
const BING_LANG_MAP: Record<string, string> = {
  zh: 'zh-Hans',
  'zh-cn': 'zh-Hans',
  'zh-CN': 'zh-Hans',
  'zh-tw': 'zh-Hant',
  'zh-TW': 'zh-Hant',
  tl: 'fil',
  iw: 'he',
  no: 'nb',
  sr: 'sr-Cyrl',
  mn: 'mn-Cyrl',
  hmn: 'mww',
  ku: 'kmr',
}

const BING_TEXT_LIMIT = 950

async function bingTranslateOne(text: string, to: string, retried = false): Promise<string> {
  const s = await getBingSession()
  const resp = await fetch(
    `https://www.bing.com/ttranslatev3?isVertical=1&IG=${s.ig}&IID=${s.iid}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        fromLang: 'auto-detect',
        to,
        text,
        token: s.token,
        key: String(s.key),
      }),
    },
  )
  if (!resp.ok) {
    bingSession = null
    if (!retried) return bingTranslateOne(text, to, true)
    throw new Error(`Microsoft translate failed: ${resp.status}`)
  }
  const data = await resp.json()
  const first = Array.isArray(data) ? data[0] : null
  if (!first?.translations?.[0]?.text) {
    // An expired token or a captcha challenge comes back as an object
    // (e.g. {"statusCode":400}) instead of the translations array.
    bingSession = null
    if (!retried) return bingTranslateOne(text, to, true)
    throw new Error(`Microsoft translate failed: ${JSON.stringify(data).slice(0, 200)}`)
  }
  return first.translations[0].text
}

// Translate a single text longer than the request limit by splitting it on
// newline or sentence boundaries and rejoining the translated pieces while
// preserving original trailing whitespace/newlines between pieces.
async function bingTranslateLong(text: string, to: string): Promise<string> {
  const segments =
    text.match(/[^\n.!?。！？]*(?:[.!?。！？]+["')\]]*[^\S\n]*|\n+)|[^\n.!?。！？]+$/g) ?? [text]
  const parts: string[] = []
  let current = ''
  for (let seg of segments) {
    while (seg.length > BING_TEXT_LIMIT) {
      if (current) {
        parts.push(current)
        current = ''
      }
      parts.push(seg.slice(0, BING_TEXT_LIMIT))
      seg = seg.slice(BING_TEXT_LIMIT)
    }
    if (current.length + seg.length > BING_TEXT_LIMIT) {
      parts.push(current)
      current = seg
    } else {
      current += seg
    }
  }
  if (current) parts.push(current)
  const translated = await Promise.all(parts.map((p) => bingTranslateOne(p, to)))
  return translated
    .map((out, i) => {
      if (i === translated.length - 1) return out
      if (/\s$/.test(out)) return out
      return out + (/\s+$/.exec(parts[i])?.[0] ?? ' ')
    })
    .join('')
}

// Segment requests go out one per paragraph (no packing, see below), so a
// page full of mixed paragraphs would fire dozens at once; cap them.
const BING_SEGMENT_CONCURRENCY = 4
let bingSegmentActive = 0
const bingSegmentQueue: (() => void)[] = []

async function bingSegmentSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (bingSegmentActive >= BING_SEGMENT_CONCURRENCY) {
    await new Promise<void>((resolve) => bingSegmentQueue.push(resolve))
  } else {
    bingSegmentActive++
  }
  try {
    return await fn()
  } finally {
    // Hand the slot straight to the next waiter, or free it.
    const next = bingSegmentQueue.shift()
    if (next) next()
    else bingSegmentActive--
  }
}

// Segment-encoded texts (see lib/segments.ts) are sent one per request: the
// newline packing below flattens newlines, which can sit inside the tags.
// Over the request limit, the text is split between whole tags (each chunk
// is still well-formed); a single tag over the limit can't be split, so the
// input comes back unchanged (= declined, see guardSegmentTranslator).
async function bingTranslateSegments(text: string, to: string): Promise<string> {
  if (text.length <= BING_TEXT_LIMIT) return bingSegmentSlot(() => bingTranslateOne(text, to))
  const tags = text.match(/<i id=(?:"\d+"|\d+)>[\s\S]*?<\/i>/g) ?? []
  if (tags.join('') !== text || tags.some((t) => t.length > BING_TEXT_LIMIT)) return text
  const chunks: string[] = []
  let current = ''
  for (const tag of tags) {
    if (current && current.length + tag.length > BING_TEXT_LIMIT) {
      chunks.push(current)
      current = ''
    }
    current += tag
  }
  if (current) chunks.push(current)
  const translated = await Promise.all(
    chunks.map((c) => bingSegmentSlot(() => bingTranslateOne(c, to))),
  )
  return translated.join('')
}

async function translateMicrosoft(
  texts: string[],
  targetLang: string,
  options: TranslateOptions = {},
): Promise<TranslationResult> {
  const to = BING_LANG_MAP[targetLang] ?? targetLang
  if (options.segments) {
    return { texts: await Promise.all(texts.map((t) => bingTranslateSegments(t, to))) }
  }
  // ttranslatev3 takes one text per request, so pack single-line texts into
  // newline-joined groups within the request limit (Bing preserves newlines)
  // and split each result back. Multi-line texts are sent individually so
  // their internal line breaks survive intact instead of colliding with the
  // batch delimiter.
  const cleaned = texts.map((t) => t.replace(/\r\n?/g, '\n').trim())
  const groups: number[][] = []
  let group: number[] = []
  let groupChars = 0
  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i].includes('\n')) {
      if (group.length > 0) {
        groups.push(group)
        group = []
        groupChars = 0
      }
      groups.push([i])
      continue
    }
    const len = cleaned[i].length + 1
    if (group.length > 0 && groupChars + len > BING_TEXT_LIMIT) {
      groups.push(group)
      group = []
      groupChars = 0
    }
    group.push(i)
    groupChars += len
  }
  if (group.length > 0) groups.push(group)

  const results = new Array<string>(cleaned.length)
  await Promise.all(
    groups.map(async (indices) => {
      const groupTexts = indices.map((i) => cleaned[i])
      if (indices.length === 1) {
        const text = groupTexts[0]
        if (text === '') {
          results[indices[0]] = text
        } else if (text.length > BING_TEXT_LIMIT) {
          results[indices[0]] = await bingTranslateLong(text, to)
        } else {
          results[indices[0]] = await bingTranslateOne(text, to)
        }
        return
      }
      if (groupTexts.every((t) => t !== '')) {
        const lines = (await bingTranslateOne(groupTexts.join('\n'), to)).split('\n')
        if (lines.length === groupTexts.length) {
          indices.forEach((idx, j) => {
            results[idx] = lines[j].trim()
          })
          return
        }
        // The translator merged or split lines — redo this group per text.
      }
      await Promise.all(
        indices.map(async (idx) => {
          const text = cleaned[idx]
          results[idx] = text === '' ? text : await bingTranslateOne(text, to)
        }),
      )
    }),
  )
  return { texts: results }
}

const GOOGLE_TRANSLATE_HTML_KEY = 'AIzaSyATBXajvzQLTDHEQbcpq0Ihe0vWDHmO520'

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const GOOGLE_LINE_TAG_RE =
  /<i\s+id\s*=\s*["'“”‘’]?(\d+)["'“”‘’]?\s*>((?:(?!<\/?i\b)[\s\S])*?)<\/i\s*>/gi

interface GoogleLinePlan {
  prefix: string
  suffix: string
  separators: string[]
  tagged: boolean
}

function stripHtmlTags(text: string): string {
  return text.replace(/<\/?[a-zA-Z][^>]*>/g, '')
}

// Google's translateHtml endpoint parses input as HTML, so raw `\n` collapses
// to a single space. Wrapping each non-blank line in `<i id=N>…</i>` (joined by
// a space so words across a soft break don't glue together) keeps Google on its
// full-context inline-HTML path — unlike `<pre>` or `<br>`, which drop leading
// `>` quotes and collapse short bullet lines — and lets us restore the exact
// original newline separators after translation.
function encodeGoogleText(text: string): { html: string; plan: GoogleLinePlan | null } {
  if (!text.includes('\n') && !text.includes('\r')) {
    return { html: escapeHtml(text), plan: null }
  }
  const normalized = text.replace(/\r\n?/g, '\n')
  const rawParts = normalized.split(/(\n(?:[^\S\n]*\n)*)/)
  let prefix = ''
  const lines: string[] = []
  const separators: string[] = []
  let pendingSep = ''
  for (const part of rawParts) {
    if (!part) continue
    if (!part.trim() || part.includes('\n')) {
      pendingSep += part
      continue
    }
    if (lines.length === 0) {
      prefix = pendingSep
    } else {
      separators.push(pendingSep)
    }
    pendingSep = ''
    lines.push(part)
  }
  const suffix = pendingSep

  if (lines.length === 0) {
    return { html: escapeHtml(text), plan: null }
  }
  if (lines.length === 1) {
    return {
      html: escapeHtml(lines[0]),
      plan: { prefix, suffix, separators: [], tagged: false },
    }
  }
  const html = lines.map((line, i) => `<i id=${i}>${escapeHtml(line)}</i>`).join(' ')
  return {
    html,
    plan: { prefix, suffix, separators, tagged: true },
  }
}

function decodeGoogleText(translated: string, plan: GoogleLinePlan | null): string {
  if (!plan) return decodeHTML(translated)
  if (!plan.tagged) return plan.prefix + decodeHTML(translated) + plan.suffix

  // Extract <i id=N> tags in output (reading) order. Consecutive tags sharing
  // the same id were split from one source line and stay on the same line.
  // Non-whitespace text pushed outside tags (e.g. trailing "。" or leading "「")
  // attaches to the adjacent line, while whitespace-only gaps (the space we
  // placed between tags) are ignored so lines don't gain trailing spaces.
  const outLines: string[] = []
  const outIds: number[] = []
  let leading = ''
  let last = 0

  for (const m of translated.matchAll(GOOGLE_LINE_TAG_RE)) {
    const outside = decodeHTML(stripHtmlTags(translated.slice(last, m.index)))
    last = m.index + m[0].length
    const id = Number(m[1])
    const body = decodeHTML(stripHtmlTags(m[2]))

    if (outLines.length === 0) {
      if (outside.trim()) leading += outside.trimStart()
      outLines.push(leading + body)
      outIds.push(id)
      leading = ''
    } else if (outIds[outIds.length - 1] === id) {
      outLines[outLines.length - 1] += outside + body
    } else {
      if (outside.trim()) outLines[outLines.length - 1] += outside.trimEnd()
      outLines.push(body)
      outIds.push(id)
    }
  }

  const trailing = decodeHTML(stripHtmlTags(translated.slice(last)))
  if (outLines.length === 0) {
    return plan.prefix + trailing + plan.suffix
  }
  if (trailing.trim()) {
    outLines[outLines.length - 1] += trailing.trimEnd()
  }

  const nonEmpty = outLines.filter((l) => l.length > 0)
  if (nonEmpty.length === 0) {
    return plan.prefix + plan.suffix
  }

  let joined = nonEmpty[0]
  for (let i = 1; i < nonEmpty.length; i++) {
    joined += (plan.separators[i - 1] ?? '\n') + nonEmpty[i]
  }
  return plan.prefix + joined + plan.suffix
}

async function translateGoogle(
  texts: string[],
  targetLang: string,
  options: TranslateOptions = {},
): Promise<TranslationResult> {
  // Segment-encoded texts are already HTML (escaped text inside real tags).
  const encoded = options.segments ? null : texts.map(encodeGoogleText)
  const payload = options.segments ? texts : encoded!.map((e) => e.html)
  const resp = await fetch(
    'https://translate-pa.googleapis.com/v1/translateHtml',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json+protobuf',
        'X-Goog-API-Key': GOOGLE_TRANSLATE_HTML_KEY,
      },
      body: JSON.stringify([[payload, 'auto', targetLang], 'te_lib']),
    },
  )

  if (!resp.ok) throw new Error(`Google translate failed: ${resp.status}`)

  const data = await resp.json()
  const translated = data[0] as string[]
  const detectedLangs = data[1] as string[] | undefined

  return {
    texts: options.segments
      ? translated
      : translated.map((t, i) => decodeGoogleText(t, encoded![i].plan)),
    detectedLang: detectedLangs?.[0],
  }
}

export function chatCompletionsUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '') + '/chat/completions'
}

const SEGMENTS_PROMPT =
  '\nThe input contains inline <i id=N> tags marking pieces of the text. Keep every <i> tag with its id in the translation and wrap each tag around the translation of the text it originally wrapped. Tags may be reordered to follow natural word order in the target language, but never drop, merge, or add tags, and put no text outside them.'

async function translateOpenAI(
  texts: string[],
  targetLang: string,
  settings: Settings,
  options: TranslateOptions = {},
): Promise<TranslationResult> {
  const { apiKey, baseUrl, model, systemPrompt } = settings.openai
  if (!apiKey) throw new Error('OpenAI API key is not configured')
  if (!baseUrl) throw new Error('Base URL is not configured')

  const prompt = systemPrompt.replace('{{targetLang}}', targetLang)
  const single = texts.length === 1
  const userContent = single
    ? texts[0]
    : texts.map((t, i) => `<t id="${i}">${t}</t>`).join('\n')
  const sysContent =
    (single
      ? prompt
      : prompt + '\nThe input contains multiple texts wrapped in <t id="N"> tags. Return translations in the same format with matching ids. Keep the XML tags intact.') +
    (options.segments ? SEGMENTS_PROMPT : '')

  const req: OpenAIRequest = {
    endpoint: chatCompletionsUrl(baseUrl),
    model,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: {
      model,
      messages: [
        { role: 'system', content: sysContent },
        { role: 'user', content: userContent },
      ],
    },
  }
  applyRequestInterceptors(req)

  const resp = await fetch(req.endpoint, {
    method: 'POST',
    headers: req.headers,
    body: JSON.stringify(req.body),
  })

  if (!resp.ok) {
    const err = await resp.text()
    throw new Error(`OpenAI API failed: ${resp.status} ${err}`)
  }

  const data = await resp.json()
  const content: string = data.choices[0]?.message?.content || ''

  if (single) {
    const trimmed = content.trim()
    return { texts: [looksLikeExplanation(texts[0], trimmed) ? texts[0] : trimmed] }
  }

  const results = new Array<string>(texts.length).fill('')
  const regex = /<t id="(\d+)">([\s\S]*?)<\/t>/g
  let match
  while ((match = regex.exec(content)) !== null) {
    const idx = parseInt(match[1])
    if (idx >= 0 && idx < texts.length) {
      results[idx] = match[2].trim()
    }
  }

  // Capture trailing <t> without closing </t> (LLMs often drop the last tag)
  const unclosed = /[\s\S]*<t id="(\d+)">([\s\S]+)$/.exec(content)
  if (unclosed) {
    const idx = parseInt(unclosed[1])
    if (idx >= 0 && idx < texts.length && !results[idx]) {
      results[idx] = unclosed[2].trim()
    }
  }

  for (let i = 0; i < results.length; i++) {
    if (!results[i] || looksLikeExplanation(texts[i], results[i])) results[i] = texts[i]
  }

  return { texts: results }
}

/**
 * Client-side timeouts for Imp Credits translate requests, covering both
 * `fetch()` and response body reading (`resp.json()`):
 * - Interactive (`priority !== 'batch'`): 45s gives enough headroom for the
 *   server's 20s primary upstream timeout + Gemini fallback without cutting
 *   off a recovering request.
 * - Batch (`priority === 'batch'`, e.g. file translation): 90s.
 */
export const IMP_INTERACTIVE_TIMEOUT_MS = 45_000
export const IMP_BATCH_TIMEOUT_MS = 90_000

const IMP_TIMEOUT_ERROR = 'Imp Credits request timed out — try again later'

/**
 * Calls the Imp Credits metered translate endpoint (`POST {baseUrl}/translate`,
 * where `baseUrl` ends in `/api/v1`). The server owns the prompt, model
 * selection, chunking, and 1:1 cardinality — the client never sends a model.
 *
 * Error mapping mirrors the imp-write convention and, critically, must NOT
 * surface the server's raw error text: imp-credits returns a 402 body that
 * contains an external top-up URL (`... top up at ${DASHBOARD_URL}/buy`),
 * which would violate App Store guideline 3.1.1 anti-steering. We map each
 * status to a plain, link-free message instead.
 */
async function translateImp(
  texts: string[],
  targetLang: string,
  settings: Settings,
  options: TranslateOptions = {},
): Promise<TranslationResult> {
  const imp = settings.imp
  if (!imp?.apiKey) throw new Error('Connect your Imp account in the extension settings')
  if (!imp.baseUrl) throw new Error('Imp base URL is not configured')

  const timeoutMs =
    options.priority === 'batch' ? IMP_BATCH_TIMEOUT_MS : IMP_INTERACTIVE_TIMEOUT_MS
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  let data: { texts?: unknown; from?: unknown } | null
  try {
    const resp = await fetch(`${imp.baseUrl.replace(/\/+$/, '')}/translate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${imp.apiKey}`,
      },
      body: JSON.stringify({
        to: targetLang,
        from: 'auto',
        texts,
        ...(options.priority ? { priority: options.priority } : {}),
      }),
      signal: controller.signal,
    })

    if (!resp.ok) {
      throw new Error(impError(resp.status))
    }

    data = (await resp.json().catch((err) => {
      if (timedOut) throw err
      return null
    })) as {
      texts?: unknown
      from?: unknown
    } | null
  } catch (err) {
    if (timedOut) {
      throw new Error(IMP_TIMEOUT_ERROR)
    }
    throw err
  } finally {
    clearTimeout(timer)
  }

  const result = data?.texts
  if (!Array.isArray(result) || result.length !== texts.length) {
    throw new Error('Imp Credits returned a mismatched number of translations')
  }
  const strings = result.map((t) => (typeof t === 'string' ? t : String(t ?? '')))
  return {
    texts: strings,
    detectedLang: typeof data?.from === 'string' ? data.from : undefined,
  }
}

/** Maps an Imp Credits HTTP status to a user-facing, link-free message. */
function impError(status: number): string {
  if (status === 401) {
    return 'Your Imp connection has expired — reconnect from the extension settings'
  }
  if (status === 402) {
    // No external top-up link here (App Store 3.1.1 anti-steering) — keep it
    // plain text only; the purchase flow lives off-app.
    return 'Insufficient credits — top up on the Imp website'
  }
  if (status === 429) return 'Rate limited — try again in a moment'
  // 413 is the character cap (20,000 chars across `texts`), not a segment
  // count — see MAX_CHARS_PER_TEXT in lib/translate-service.ts.
  if (status === 413) return 'Text too long for one request (max 20,000 characters) — retry with less text'
  if (status >= 500) return 'Imp Credits service error — try again later'
  return `Imp Credits error (${status})`
}

export async function translate(
  texts: string[],
  targetLang: string,
  settings: Settings,
  options: TranslateOptions = {},
): Promise<TranslationResult> {
  if (texts.length === 0) return { texts: [] }
  if (options.segments && !PROVIDER_CAPABILITIES[settings.provider]?.supportsSegments) {
    throw new Error(`Provider ${settings.provider} does not support segment translation`)
  }

  switch (settings.provider) {
    case 'microsoft':
      return translateMicrosoft(texts, targetLang, options)
    case 'google':
      return translateGoogle(texts, targetLang, options)
    case 'openai':
      return translateOpenAI(texts, targetLang, settings, options)
    case 'imp':
      return translateImp(texts, targetLang, settings, options)
    default:
      throw new Error(`Unknown provider: ${settings.provider}`)
  }
}
