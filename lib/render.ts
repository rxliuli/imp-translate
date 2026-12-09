import {
  RESULT_CLASS,
  PROCESSED_ATTR,
  UNCLAMP_ATTR,
  UNCLIP_ATTR,
  UNMAXHEIGHT_ATTR,
  isNoTranslate,
  preservesNewlines,
  hasPreservedNewlines,
  normalizeTextForTranslation,
  type TranslatableBlock,
} from './dom'
import { LANGUAGES_SORTED } from './languages'

function hasVisibleText(node: Node): boolean {
  if (node.nodeType === Node.TEXT_NODE) return !!node.textContent?.trim()
  if (node.nodeType === Node.ELEMENT_NODE) {
    const el = node as HTMLElement
    if (el.offsetWidth <= 1 || el.offsetHeight <= 1) return false
    for (const child of node.childNodes) {
      if (hasVisibleText(child)) return true
    }
  }
  return false
}

function findInjectionPoint(element: HTMLElement): HTMLElement {
  let current = element
  while (true) {
    const children = Array.from(current.childNodes).filter((n) => {
      if (n.nodeType === Node.TEXT_NODE) return n.textContent?.trim()
      if (n.nodeType === Node.ELEMENT_NODE) {
        const el = n as Element
        if (el.classList.contains(RESULT_CLASS) || el.classList.contains(BR_CLASS)) return false
        if (isNoTranslate(el)) return false
        return hasVisibleText(el)
      }
      return false
    })
    if (children.length === 1 && children[0].nodeType === Node.ELEMENT_NODE) {
      current = children[0] as HTMLElement
      continue
    }
    break
  }
  return current
}

const STYLE_ID = 'imp-translate-style'
const BR_CLASS = 'imp-translate-br'
const LOADING_CLASS = 'imp-translate-loading'
const ERROR_CLASS = 'imp-translate-error'
const RETRY_CLASS = 'imp-translate-retry'
const SHORT_TEXT_THRESHOLD = 40

const STYLES_TEXT = `
    .${RESULT_CLASS} {
      font-style: normal;
      font-weight: inherit;
    }
    *:has(.${RESULT_CLASS}) {
      -webkit-line-clamp: unset !important;
    }
    [${UNCLAMP_ATTR}]:has(.${RESULT_CLASS}) {
      -webkit-line-clamp: unset !important;
      overflow: visible !important;
    }
    [${UNCLIP_ATTR}]:has(.${RESULT_CLASS}) {
      overflow: visible !important;
    }
    [${UNMAXHEIGHT_ATTR}]:has(.${RESULT_CLASS}) {
      max-height: none !important;
    }
    .${LOADING_CLASS} {
      display: inline-block;
      font-size: 0.75em;
      opacity: 0.5;
      vertical-align: middle;
    }
    @keyframes imp-translate-spin {
      to { transform: rotate(360deg); }
    }
    .${LOADING_CLASS}::before {
      content: '';
      display: inline-block;
      width: 0.8em;
      height: 0.8em;
      border: 1.5px solid currentColor;
      border-top-color: transparent;
      border-radius: 50%;
      animation: imp-translate-spin 0.6s linear infinite;
      vertical-align: middle;
    }
    .${ERROR_CLASS} {
      font-size: 0.75em;
      opacity: 0.7;
    }
    .${RETRY_CLASS} {
      cursor: pointer;
      text-decoration: underline;
      color: inherit;
      background: none;
      border: none;
      font: inherit;
      font-size: inherit;
      padding: 0;
      opacity: 0.7;
    }
    .${RETRY_CLASS}:hover {
      opacity: 1;
    }
    [data-imp-loading] {
      opacity: 0.6;
      transition: opacity 0.2s;
    }
  `

let sharedSheet: CSSStyleSheet | null = null

function getSharedSheet(): CSSStyleSheet | null {
  if (typeof CSSStyleSheet === 'undefined') return null
  if (sharedSheet) return sharedSheet
  try {
    sharedSheet = new CSSStyleSheet()
    sharedSheet.replaceSync(STYLES_TEXT)
    return sharedSheet
  } catch {
    return null
  }
}

function ensureStyles() {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = STYLES_TEXT
  document.head.appendChild(style)
}

export function ensureShadowStyles(root: ShadowRoot) {
  const sheet = getSharedSheet()
  if (sheet) {
    if (root.adoptedStyleSheets.includes(sheet)) return
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]
    return
  }
  // Fallback for environments without constructable stylesheets
  if (root.querySelector(`#${STYLE_ID}`)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = STYLES_TEXT
  root.appendChild(style)
}

// Make our stylesheet available where `el` renders (document or its shadow
// root). Used by the replace display mode, which never goes through
// injectLoading but still styles [data-imp-loading].
export function ensureStylesFor(el: Element) {
  ensureStyles()
  const root = el.getRootNode()
  if (root instanceof ShadowRoot) ensureShadowStyles(root)
}

interface ClipOverride {
  clamp: boolean
  clip: boolean
  maxHeight: boolean
}

function readClipOverride(el: HTMLElement): ClipOverride {
  const s = getComputedStyle(el)
  const clamp = !!(s.webkitLineClamp && s.webkitLineClamp !== 'none')
  const clip = !clamp && (s.overflow === 'hidden' || s.overflowY === 'hidden')
  const maxHeight = (clamp || clip) && s.maxHeight !== 'none'
  return { clamp, clip, maxHeight }
}

function applyClipOverride(el: HTMLElement, override: ClipOverride) {
  if (override.clamp) el.setAttribute(UNCLAMP_ATTR, '')
  else if (override.clip) el.setAttribute(UNCLIP_ATTR, '')
  if (override.maxHeight) el.setAttribute(UNMAXHEIGHT_ATTR, '')
}

// If the last visible child of the target already creates a visual line break
// — its computed display is non-inline — then injecting a <br> before the
// translation produces a redundant blank line. This catches:
//   - flex-column / grid parents (children get blockified to computed `block`)
//   - block parents whose last meaningful child is itself a block element (p,
//     div, etc.)
// Inline last children (text nodes, <a>, <span> with default display) still
// need the <br> to push the translation onto its own line.
function lastVisibleChildIsBlockLike(target: HTMLElement, beforeRef?: Node | null): boolean {
  const children = target.childNodes
  let startIdx = children.length - 1
  if (beforeRef) {
    for (let i = 0; i < children.length; i++) {
      if (children[i] === beforeRef) { startIdx = i - 1; break }
    }
  }
  for (let i = startIdx; i >= 0; i--) {
    const n = children[i]
    if (n.nodeType === Node.TEXT_NODE) {
      if (!n.textContent?.trim()) continue
      return false
    }
    if (n.nodeType !== Node.ELEMENT_NODE) continue
    const el = n as HTMLElement
    // Skip our own injections so a re-injection doesn't read its previous br.
    if (el.classList.contains(BR_CLASS) || el.classList.contains(RESULT_CLASS)) continue
    const display = getComputedStyle(el).display
    if (display === 'none' || display === 'contents') continue
    return !display.startsWith('inline')
  }
  return false
}

function findTrailingNonTextRef(target: HTMLElement): Node | null {
  let ref: Node | null = null
  for (let i = target.childNodes.length - 1; i >= 0; i--) {
    const n = target.childNodes[i]
    if (n.nodeType === Node.ELEMENT_NODE) {
      const el = n as Element
      if (el.classList.contains(RESULT_CLASS) || el.classList.contains(BR_CLASS)) continue
    }
    if (n.textContent?.trim()) break
    ref = n
  }
  return ref
}

export function injectLoading(blocks: TranslatableBlock[]) {
  ensureStyles()

  const plans: {
    target: HTMLElement
    element: HTMLElement
    isShort: boolean
    ref: Node | null
    needsBr: boolean
    elementOverride: ClipOverride
    targetOverride: ClipOverride | null
    clippingAncestors: { el: HTMLElement; hasMaxHeight: boolean }[]
  }[] = []

  const seen = new Set<HTMLElement>()
  for (const { element, text } of blocks) {
    if (seen.has(element)) continue
    seen.add(element)
    if (element.querySelector(`.${RESULT_CLASS}`)) continue
    if (element.parentElement?.closest(`[${PROCESSED_ATTR}]`)) continue

    const target = findInjectionPoint(element)
    const ref = findTrailingNonTextRef(target)
    const isMultiLine = text.includes('\n') && hasPreservedNewlines(element)
    const isShort = text.length <= SHORT_TEXT_THRESHOLD && !isMultiLine
    const elementOverride = readClipOverride(element)
    const targetOverride = target !== element ? readClipOverride(target) : null
    const needsBr = !isShort && !lastVisibleChildIsBlockLike(target, ref)

    const clippingAncestors: { el: HTMLElement; hasMaxHeight: boolean }[] = []
    if (
      elementOverride.clamp ||
      elementOverride.clip ||
      targetOverride?.clamp ||
      targetOverride?.clip
    ) {
      let anc = target.parentElement
      for (let i = 0; i < 3 && anc; i++, anc = anc.parentElement) {
        if (anc === element) continue
        const s = getComputedStyle(anc)
        if (s.overflow === 'hidden' || s.overflowY === 'hidden') {
          clippingAncestors.push({ el: anc, hasMaxHeight: s.maxHeight !== 'none' })
        }
      }
    }

    plans.push({
      target,
      element,
      isShort,
      ref,
      needsBr,
      elementOverride,
      targetOverride,
      clippingAncestors,
    })
  }

  for (const {
    target,
    element,
    isShort,
    ref,
    needsBr,
    elementOverride,
    targetOverride,
    clippingAncestors,
  } of plans) {
    // Adopt our stylesheet into a shadow root only when a translation actually
    // lands inside it (see attachShadowObserver in inject.ts for why eager
    // injection into every shadow root is harmful).
    const root = target.getRootNode()
    if (root instanceof ShadowRoot) ensureShadowStyles(root)
    // Use data-* attributes styled with `!important` in STYLES_TEXT rather than
    // inline `el.style.*`: frameworks like YouTube's yt-lockup-view-model
    // overwrite `el.style.cssText` on hover/leave, which would wipe inline
    // overrides and re-clip the translation.
    applyClipOverride(element, elementOverride)
    if (targetOverride) applyClipOverride(target, targetOverride)
    for (const { el, hasMaxHeight } of clippingAncestors) {
      el.setAttribute(UNCLIP_ATTR, '')
      if (hasMaxHeight) el.setAttribute(UNMAXHEIGHT_ATTR, '')
    }

    const wrapper = document.createElement('font')
    wrapper.className = `${RESULT_CLASS} ${LOADING_CLASS}`
    wrapper.setAttribute('translate', 'no')

    if (isShort) {
      target.insertBefore(document.createTextNode(' '), ref)
      target.insertBefore(wrapper, ref)
    } else if (needsBr) {
      const br = document.createElement('br')
      br.className = BR_CLASS
      target.insertBefore(br, ref)
      target.insertBefore(wrapper, ref)
    } else {
      target.insertBefore(wrapper, ref)
    }
  }
}

// Bilingual result for a virtual block (a run of nodes inside a mixed
// container, see TranslatableBlock.nodes) in replace mode, where nothing may
// be wrapped or moved: the result element — plus a <br> for long text, as in
// injectLoading — is only inserted right after the run's last node. Returns
// the inserted nodes (for removal) and the result element, in loading state.
export function injectRunLoading(
  parent: HTMLElement,
  lastNode: Node,
  text: string,
): { inserted: HTMLElement[]; wrapper: HTMLElement } {
  ensureStylesFor(parent)
  const wrapper = document.createElement('font')
  wrapper.className = `${RESULT_CLASS} ${LOADING_CLASS}`
  wrapper.setAttribute('translate', 'no')
  const inserted: HTMLElement[] = []
  const isMultiLine = text.includes('\n') && preservesNewlines(parent)
  if (text.length <= SHORT_TEXT_THRESHOLD && !isMultiLine) {
    // A separating space without a page-level Text node.
    wrapper.style.marginInlineStart = '0.25em'
  } else {
    const br = document.createElement('br')
    br.className = BR_CLASS
    inserted.push(br)
  }
  inserted.push(wrapper)
  const ref = lastNode.nextSibling
  for (const n of inserted) parent.insertBefore(n, ref)
  return { inserted, wrapper }
}

function hasContentAfter(node: Node): boolean {
  for (let n = node.nextSibling; n; n = n.nextSibling) {
    if (n.nodeType === Node.ELEMENT_NODE) {
      const el = n as Element
      if (el.classList.contains(RESULT_CLASS) || el.classList.contains(BR_CLASS)) continue
    }
    if (n.textContent?.trim()) return true
  }
  return false
}

export function repositionTranslation(element: HTMLElement, expectedText: string): boolean {
  const wrapper = element.querySelector(`.${RESULT_CLASS}`) as HTMLElement | null
  if (!wrapper) return false

  const correctTarget = findInjectionPoint(element)
  if (wrapper.parentElement === correctTarget && !hasContentAfter(wrapper)) return false

  const prev = wrapper.previousSibling
  wrapper.remove()
  if (prev?.nodeType === Node.ELEMENT_NODE && (prev as Element).classList.contains(BR_CLASS)) {
    prev.parentElement?.removeChild(prev)
  } else if (prev?.nodeType === Node.TEXT_NODE && prev.textContent === ' ') {
    prev.parentElement?.removeChild(prev)
  }

  const isMultiLine = expectedText.includes('\n') && hasPreservedNewlines(element)
  const isShort = expectedText.length <= SHORT_TEXT_THRESHOLD && !isMultiLine
  const ref = findTrailingNonTextRef(correctTarget)
  if (isShort) {
    correctTarget.insertBefore(document.createTextNode(' '), ref)
  } else if (!lastVisibleChildIsBlockLike(correctTarget, ref)) {
    const br = document.createElement('br')
    br.className = BR_CLASS
    correctTarget.insertBefore(br, ref)
  }
  correctTarget.insertBefore(wrapper, ref)
  return true
}

export function replaceWithTranslation(blocks: TranslatableBlock[], translations: string[]) {
  for (let i = 0; i < blocks.length; i++) {
    const { element } = blocks[i]
    const translated = translations[i]
    const wrapper = element.querySelector(`.${RESULT_CLASS}`)
    if (!wrapper) continue

    const sourceText = normalizeTextForTranslation(element, blocks[i].text)
    if (!translated || translated.toLowerCase() === sourceText.toLowerCase()) {
      const target = wrapper.parentElement
      const prev = wrapper.previousSibling
      if (prev?.nodeType === Node.ELEMENT_NODE && (prev as Element).classList.contains(BR_CLASS)) {
        prev.remove()
      } else if (prev?.nodeType === Node.TEXT_NODE && prev.textContent === ' ') {
        prev.remove()
      }
      wrapper.remove()
      element.removeAttribute(UNCLAMP_ATTR)
      element.removeAttribute(UNCLIP_ATTR)
      element.removeAttribute(UNMAXHEIGHT_ATTR)
      if (target && target !== element) {
        target.removeAttribute(UNCLAMP_ATTR)
        target.removeAttribute(UNCLIP_ATTR)
        target.removeAttribute(UNMAXHEIGHT_ATTR)
      }
      element.setAttribute('data-imp-noop', '')
      continue
    }

    wrapper.className = RESULT_CLASS
    if (translated.includes('\n') && hasPreservedNewlines(element) && !preservesNewlines(wrapper)) {
      ;(wrapper as HTMLElement).style.whiteSpace = 'pre-wrap'
    }
    wrapper.textContent = translated
  }
}

function collectAllErrorBlocks(): TranslatableBlock[] {
  const errorWrappers = document.querySelectorAll(`.${ERROR_CLASS}`)
  const blocks: TranslatableBlock[] = []
  for (const wrapper of errorWrappers) {
    const el = wrapper.closest('[data-imp-text]') as HTMLElement | null
    if (!el) continue
    const text = el.getAttribute('data-imp-text')
    if (!text) continue
    blocks.push({ element: el, text })
  }
  return blocks
}

export function replaceWithError(
  blocks: TranslatableBlock[],
  onRetry: (blocks: TranslatableBlock[]) => void,
) {
  for (const { element } of blocks) {
    const wrapper = element.querySelector(`.${RESULT_CLASS}`)
    if (!wrapper) continue

    wrapper.className = `${RESULT_CLASS} ${ERROR_CLASS}`
    wrapper.textContent = ''

    const retryBtn = document.createElement('button')
    retryBtn.className = RETRY_CLASS
    retryBtn.textContent = '⟳ Retry'
    retryBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      e.preventDefault()
      const allErrors = collectAllErrorBlocks()
      for (const { element: el } of allErrors) {
        const w = el.querySelector(`.${RESULT_CLASS}`)
        if (w) {
          w.className = `${RESULT_CLASS} ${LOADING_CLASS}`
          w.textContent = ''
        }
      }
      onRetry(allErrors)
    }, { once: true })
    wrapper.appendChild(retryBtn)
  }
}


export function removeStyles() {
  document.getElementById(STYLE_ID)?.remove()
}

const DEBUG_STYLE_ID = 'imp-translate-debug-style'

export function injectDebugStyles() {
  if (document.getElementById(DEBUG_STYLE_ID)) return
  const style = document.createElement('style')
  style.id = DEBUG_STYLE_ID
  style.textContent = `
    [data-imp-noop] {
      outline: 2px dashed rgba(255, 80, 80, 0.7) !important;
      outline-offset: -2px !important;
      position: relative !important;
    }
    [data-imp-noop]::after {
      content: 'no-op';
      position: absolute;
      top: 0;
      right: 0;
      padding: 1px 4px;
      font: 10px/1.2 system-ui, sans-serif;
      background: rgba(255, 80, 80, 0.9);
      color: white;
      border-radius: 0 0 0 3px;
      z-index: 2147483647;
      pointer-events: none;
    }
    /* Replace mode: block rebuilt from the engine output (lib/rewrite.ts). */
    [data-imp-rewritten] {
      outline: 2px dashed orange !important;
      outline-offset: -2px !important;
    }
    /* Replace mode: block that still fell back to a bilingual append. */
    [data-imp-fallback] {
      outline: 2px dashed rgba(80, 120, 255, 0.8) !important;
      outline-offset: -2px !important;
    }
  `
  document.head.appendChild(style)
}

export function removeDebugStyles() {
  document.getElementById(DEBUG_STYLE_ID)?.remove()
}

// The toast bar is the one piece of our UI that floats over the page and has to
// look identical everywhere, so it lives in its own shadow root: page CSS can't
// reach its contents, and our rules can't leak into the page. Per-site
// adaptation is not an option here — the bar is only ever shown on mobile (see
// maybeShowToast in entrypoints/inject.ts), so a site that breaks it would
// never be noticed on desktop.
const TOAST_ID = 'imp-translate-toast'
// Valid custom element name: attachShadow rejects anything without a hyphen,
// and a dedicated tag keeps page rules like `div { … }` / `body > div { … }`
// from matching the host at all.
const TOAST_TAG = 'imp-translate-toast'
const BAR_CLASS = 'imp-toast-bar'
const OUT_CLASS = 'imp-toast-out'

// The host boundary is the only place that needs `!important` — and every
// declaration there needs it. Per CSS Scoping, a *normal* :host declaration
// loses against any document rule matching the host (even `* { … }`), after
// which the page's inherited values flow into the shadow tree as well;
// `!important` from inside the shadow tree wins over the page's `!important`.
// `all: initial !important` therefore gives us a clean environment no matter
// what the site (or a user style / dark-mode extension) throws at the host.
// Everything below it is plain CSS: page rules cannot match shadow content.
const TOAST_STYLES = `
    :host {
      all: initial !important;
      display: block !important;
      position: fixed !important;
      inset: 0 0 auto 0 !important;
      z-index: 2147483647 !important;
      direction: ltr !important;
    }
    @keyframes imp-toast-slide-in {
      from { transform: translateY(-100%); opacity: 0; }
      to { transform: translateY(0); opacity: 1; }
    }
    @keyframes imp-toast-slide-out {
      from { transform: translateY(0); opacity: 1; }
      to { transform: translateY(-100%); opacity: 0; }
    }
    .${BAR_CLASS} {
      box-sizing: border-box;
      display: flex;
      align-items: center;
      gap: 8px;
      margin: 0;
      padding: 10px 16px;
      font: 14px/1 system-ui, sans-serif;
      background: rgba(255, 255, 255, 0.85);
      color: #333;
      border-bottom: 1px solid rgba(0, 0, 0, 0.1);
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.08);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      animation: imp-toast-slide-in 0.25s ease-out;
    }
    .${BAR_CLASS}.${OUT_CLASS} {
      animation: imp-toast-slide-out 0.2s ease-in forwards;
    }
    .imp-toast-text { flex: 1; }
    .${BAR_CLASS} button {
      background: none;
      border: none;
      cursor: pointer;
      font: inherit;
      padding: 4px 8px;
      border-radius: 4px;
    }
    .${BAR_CLASS} button:active { opacity: 0.7; }
    .imp-toast-restore { color: #2563eb; }
    .imp-toast-settings { color: #666; font-size: 16px; }
    .imp-toast-lang {
      appearance: none;
      -webkit-appearance: none;
      background-color: rgba(0, 0, 0, 0.06);
      border: 1px solid rgba(0, 0, 0, 0.1);
      border-radius: 4px;
      padding: 4px 20px 4px 8px;
      font: inherit;
      font-size: 13px;
      color: inherit;
      cursor: pointer;
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M0 0l5 6 5-6z' fill='%23666'/%3E%3C/svg%3E");
      background-repeat: no-repeat;
      background-position: right 6px center;
      flex-shrink: 0;
    }
    @media (prefers-color-scheme: dark) {
      .${BAR_CLASS} {
        background: rgba(30, 30, 30, 0.85);
        color: #e0e0e0;
        border-bottom-color: rgba(255, 255, 255, 0.1);
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.3);
      }
      .imp-toast-restore { color: #6ea8fe; }
      .imp-toast-settings { color: #aaa; }
      .imp-toast-lang {
        background-color: rgba(255, 255, 255, 0.1);
        border-color: rgba(255, 255, 255, 0.15);
        background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M0 0l5 6 5-6z' fill='%23aaa'/%3E%3C/svg%3E");
      }
    }
  `

let toastSheet: CSSStyleSheet | null = null

function getToastSheet(): CSSStyleSheet | null {
  if (typeof CSSStyleSheet === 'undefined') return null
  if (toastSheet) return toastSheet
  try {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(TOAST_STYLES)
    toastSheet = sheet
    return sheet
  } catch {
    return null
  }
}

function attachToastStyles(root: ShadowRoot) {
  const sheet = getToastSheet()
  if (sheet) {
    if (!root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets = [sheet]
    return
  }
  // Fallback for environments without constructable stylesheets.
  const style = document.createElement('style')
  style.textContent = TOAST_STYLES
  root.appendChild(style)
}

export interface ToastBarOptions {
  currentLang: string
  // Whether the page is currently translated. Drives the primary button:
  // "Show Original" (stop) while translating, "Translate" (re-start)
  // once restored — see entrypoints/background.ts openPanelForActiveTab,
  // which stops translation and re-opens this panel in one mobile toolbar tap.
  translating: boolean
  onRestore: () => void
  onTranslate: () => void
  onSettings: () => void
  onLangChange: (lang: string) => void
  onResetTimer?: (delayMs: number) => void
}

export function showToastBar(options: ToastBarOptions) {
  // Always rebuild rather than no-op on an existing bar: callers re-invoke
  // this whenever the translating/restored mode may have changed (e.g. the
  // mobile toolbar icon stopping translation and re-opening the panel), and
  // a stale bar would keep showing the wrong button/handler. Removing
  // synchronously (no exit animation) is safe even mid-dismiss — the removed
  // host's pending `animationend` listener never fires once it is detached,
  // and hideToastBar re-checks the host's identity before removing it.
  document.getElementById(TOAST_ID)?.remove()

  const host = document.createElement(TOAST_TAG)
  host.id = TOAST_ID
  // Our own walker pierces open shadow roots (see attachShadowObserver in
  // entrypoints/inject.ts); this attribute is what keeps it out of the panel.
  // Mounting the host on <html> rather than <body> additionally keeps it away
  // from the walker's root and from `body > *` page rules.
  host.setAttribute('translate', 'no')
  const root = host.attachShadow({ mode: 'open' })
  attachToastStyles(root)

  const bar = document.createElement('div')
  bar.className = BAR_CLASS

  const langSelect = document.createElement('select')
  langSelect.className = 'imp-toast-lang'
  for (const [code, name] of LANGUAGES_SORTED) {
    const opt = document.createElement('option')
    opt.value = code
    opt.textContent = name
    if (code === options.currentLang) opt.selected = true
    langSelect.appendChild(opt)
  }
  let justChanged = false
  langSelect.addEventListener('change', () => {
    justChanged = true
    setTimeout(() => { justChanged = false }, 100)
    options.onLangChange(langSelect.value)
    options.onResetTimer?.(5000)
  })
  langSelect.addEventListener('focus', () => options.onResetTimer?.(15000))
  langSelect.addEventListener('click', () => {
    if (!justChanged) options.onResetTimer?.(15000)
  })

  const spacer = document.createElement('span')
  spacer.className = 'imp-toast-text'

  const restoreBtn = document.createElement('button')
  restoreBtn.className = 'imp-toast-restore'
  restoreBtn.textContent = options.translating ? 'Show Original' : 'Translate'
  restoreBtn.addEventListener(
    'click',
    options.translating ? options.onRestore : options.onTranslate,
  )

  const settingsBtn = document.createElement('button')
  settingsBtn.className = 'imp-toast-settings'
  settingsBtn.textContent = '⚙'
  settingsBtn.addEventListener('click', options.onSettings)

  bar.append(langSelect, spacer, restoreBtn, settingsBtn)
  root.appendChild(bar)
  document.documentElement.appendChild(host)
}

export function hideToastBar() {
  const host = document.getElementById(TOAST_ID)
  if (!host) return
  const remove = () => {
    // A rebuild may have replaced the host while the exit animation ran.
    if (document.getElementById(TOAST_ID) === host) host.remove()
  }
  const bar = host.shadowRoot?.querySelector<HTMLElement>(`.${BAR_CLASS}`)
  if (!bar) {
    remove()
    return
  }
  bar.classList.add(OUT_CLASS)
  bar.addEventListener('animationend', remove, { once: true })
  // Animations don't run in a background tab and `prefers-reduced-motion` may
  // suppress them, so don't rely on the event alone: the bar must not outlive
  // its dismissal.
  setTimeout(remove, 400)
}
