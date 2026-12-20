const INLINE_TAGS = new Set([
  '#text', 'a', 'abbr', 'acronym', 'b', 'bdi', 'bdo', 'big', 'br',
  'cite', 'code', 'del', 'dfn', 'em', 'font', 'i', 'input', 'ins', 'kbd',
  'label', 'mark', 'nobr', 'q', 'rp', 'rt', 'ruby', 's',
  'samp', 'small', 'span', 'strong', 'sub', 'sup', 'tt',
  'u', 'var', 'wbr', 'img',
])

const NO_LETTER_RE = /^\P{L}+$/u
// Text a link run may carry outside its links: punctuation/symbols only, no
// letters, digits or CJK.
const LINK_RUN_TEXT_RE = /^[\s\p{P}\p{S}]*$/u
// The gap between two links of a link run must contain punctuation, not just
// whitespace — whitespace-only gaps mean the links are part of one phrase.
const LINK_RUN_SEPARATOR_RE = /[\p{P}\p{S}]/u
const ASCII_SHORT_RE = /^[a-zA-Z0-9]{1,2}$/
// Bare elapsed/countdown durations like "10s", "59s", "1m 23s", "2h 05m",
// "12ms" — frequently rendered in <span>/<div> instead of <time> and updated
// every second on video players, live streams, and dashboards.
const DURATION_ONLY_RE = /^(?:\d+(?:\.\d+)?\s*(?:ms|s|sec|secs|m|min|mins|h|hr|hrs|d)\b[\s,:]*)+$/i
// Bare social handles like "@BHolmesDev" or "@GoogleDeepMind" — never
// translatable prose, and sending them wastes credits / unclamps single-line
// author labels when a site redesign breaks a skip rule.
const HANDLE_ONLY_RE = /^@[a-zA-Z0-9_.-]+$/

export function isTranslatableText(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  if (NO_LETTER_RE.test(trimmed)) return false
  if (ASCII_SHORT_RE.test(trimmed)) return false
  if (DURATION_ONLY_RE.test(trimmed)) return false
  if (HANDLE_ONLY_RE.test(trimmed)) return false
  return true
}
// A blank line: two newlines separated only by intra-line whitespace. In
// white-space:pre-wrap contexts this is a rendered paragraph break.
const BLANK_LINE_RE = /\n[^\S\n]*\n/
// A full separator run: maximal whitespace stretch containing a blank line.
const SEP_RUN_RE = /\s*\n[^\S\n]*\n\s*/

// Tags unconditionally skipped regardless of styling. `<pre>` is handled
// separately by `isSkippedPre` so code blocks stay skipped while prose
// `<pre>` blocks (e.g. HTML email templates using `<pre>` with
// `white-space: pre-wrap` and a proportional font) still translate.
const SKIP_TAGS = new Set([
  'script', 'style', 'textarea', 'svg', 'template', 'noscript',
  'iframe', 'math', 'select', 'option', 'video', 'audio', 'canvas',
  'time',
])

const CODE_PRE_CLASS_RE =
  /(?:^|\s)(?:shiki|hljs|prism(?:js)?|prettyprint|source-?code|editor-colors|code-?block|highlight|chroma|rouge|codemirror|language-\S+|lang-\S+|brush:)(?:\s|$)/i
const CODE_PRE_PARENT_SELECTOR = '.highlight, .mw-highlight'
const WRAPPING_WHITE_SPACE = new Set(['pre-wrap', 'pre-line', 'normal', 'break-spaces'])
const MONOSPACE_FONT_RE =
  /\b(?:ui-)?monospace\b|\bmono\b|\bsfmono\b|jetbrains\s*mono|fira\s*(?:code|mono)|source\s*code|cascadia\s*(?:code|mono)|courier|consolas|menlo|monaco|inconsolata|lucida\s*console|iosevka|\bhack\b/i

let preSkipCache: WeakMap<Element, boolean> | null = null

function computeIsSkippedPre(el: Element): boolean {
  if (el.querySelector('code, kbd, samp') !== null) return true
  if (
    el.getAttribute('role') === 'code' ||
    el.hasAttribute('data-language') ||
    el.hasAttribute('data-lang')
  ) {
    return true
  }
  const cls = typeof el.className === 'string' ? el.className : ''
  if (cls && CODE_PRE_CLASS_RE.test(cls)) return true
  if (el.parentElement?.matches(CODE_PRE_PARENT_SELECTOR)) return true

  const style = getComputedStyle(el)
  if (!WRAPPING_WHITE_SPACE.has(style.whiteSpace)) return true
  if (!style.fontFamily || MONOSPACE_FONT_RE.test(style.fontFamily)) return true
  return false
}

function isSkippedPre(el: Element): boolean {
  const cached = preSkipCache?.get(el)
  if (cached !== undefined) return cached
  const result = computeIsSkippedPre(el)
  preSkipCache?.set(el, result)
  return result
}

function isSkippedTag(el: Element, tag = el.tagName.toLowerCase()): boolean {
  if (SKIP_TAGS.has(tag)) return true
  if (tag === 'pre') return isSkippedPre(el)
  return false
}

const LEAF_BLOCK_TAGS = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'td', 'th',
  'dd', 'dt', 'blockquote', 'figcaption', 'caption',
])

const CONTAINER_TAGS = new Set([
  'div', 'article', 'section', 'main', 'aside',
  'details', 'summary', 'legend',
])

const SKIP_CONTAINERS = new Set(['nav', 'footer'])

// With translateChrome, these inline-block controls are standalone blocks
// inside page chrome (CHROME_SELECTOR): a toolbar of buttons (or a link next
// to a button) is a list of separate labels, not one sentence.
//
// Outside page chrome — body text, and every mode when translateChrome is off
// — this set does not apply: whether a control splits off is decided by the
// run it lands in (flushSegment, isInlineBlockRow), not by position. A run that
// carries non-whitespace text keeps its control inline
// (`<p>Click <button>here</button> to continue</p>`); a row of two or more
// controls with only whitespace between them is a toolbar and splits.
const CHROME_BLOCK_TAGS = new Set(['button'])

const CHROME_SELECTOR = [
  'nav', 'header', 'footer', 'aside',
  '[role="navigation"]', '[role="toolbar"]', '[role="menubar"]', '[role="menu"]', '[role="tablist"]',
].join(',')

// How CHROME_BLOCK_TAGS are treated at a given point of the walk:
// 'off'    — translateChrome is off: always inline.
// 'body'   — translateChrome is on, not inside page chrome: inline.
// 'chrome' — inside page chrome: standalone blocks.
// Carried down the walk as context so no node needs an ancestor lookup.
type ButtonMode = 'off' | 'body' | 'chrome'

// Mode for `el`'s children, given the mode `el` itself was reached with.
function enterMode(el: Element, mode: ButtonMode): ButtonMode {
  return mode === 'body' && el.matches(CHROME_SELECTOR) ? 'chrome' : mode
}

const EDITOR_SELECTOR = [
  '.RichEditor-root:has([contenteditable="true"])',
  '.DraftEditor-root:has([contenteditable="true"])',
  '[data-lexical-editor][contenteditable="true"]',
  '.ProseMirror[contenteditable="true"]',
  '[data-slate-editor][contenteditable="true"]',
  '.ql-editor[contenteditable="true"]',
  '.ck-editor:has([contenteditable="true"])',
  '.tox-editor-container:has([contenteditable="true"])',
  '.cm-editor',
  '.monaco-editor',
].join(',')

const RESULT_CLASS = 'imp-translate-result'
const PROCESSED_ATTR = 'data-imp-translated'
const WRAP_ATTR = 'data-imp-wrap'
const UNCLAMP_ATTR = 'data-imp-unclamp'
const UNCLIP_ATTR = 'data-imp-unclip'
const UNMAXHEIGHT_ATTR = 'data-imp-unmaxheight'
const OVERSIZED_BLOCK_THRESHOLD = 8000

// `mode`: the ButtonMode of `node`'s parent.
function isInlineish(node: Node, mode: ButtonMode = 'off'): boolean {
  if (node.nodeType === Node.TEXT_NODE) return true
  if (node.nodeType !== Node.ELEMENT_NODE) return false
  const el = node as Element
  const tag = el.tagName.toLowerCase()
  if (isSkippedTag(el, tag)) return false
  if (mode === 'chrome' && CHROME_BLOCK_TAGS.has(tag)) return false
  if (hasBlockChild(el, enterMode(el, mode))) return false
  if (INLINE_TAGS.has(tag)) return isDisplayInline(el)
  if (isDisplayInline(el)) return true
  return false
}

function isWhitespaceText(node: Node): boolean {
  return (
    node.nodeType === Node.TEXT_NODE && !(node.textContent || '').trim()
  )
}

function isBr(node: Node): boolean {
  return (
    node.nodeType === Node.ELEMENT_NODE &&
    (node as Element).tagName.toLowerCase() === 'br'
  )
}

// An inline element that renders nothing but whitespace: no visible text and
// no media. WhatsApp renders the blank line between paragraphs as its own
// <span>\n</span>, so in pre-wrap contexts it acts as separator whitespace.
const MEDIA_SELECTOR = 'img, svg, video, canvas, iframe, picture, input, object, embed'
function isWhitespaceElement(node: Node): boolean {
  if (node.nodeType !== Node.ELEMENT_NODE) return false
  const el = node as Element
  if ((el.textContent ?? '').trim()) return false
  if (el.matches(MEDIA_SELECTOR) || el.querySelector(MEDIA_SELECTOR)) return false
  return true
}

const LEADING_WS_RE = /^\s*/
const TRAILING_WS_RE = /\s*$/

// Split a run of inline-ish siblings on "paragraph" boundaries. A boundary is
// a soft-node run (brs and whitespace text) containing either <br>{2,} — the
// fake-paragraph pattern App Store / old webmail / Discord embed emails use —
// or, when splitOnBlankLines is set (white-space:pre-wrap contexts, e.g. x.com
// long posts), a blank line: two newlines in the whitespace text. A single
// <br> or single \n is a soft line break and stays in the segment.
//
// In pre-wrap mode the blank line may also straddle element boundaries:
// WhatsApp ends each paragraph <span> with "\n" and puts the second "\n" in a
// separate whitespace-only <span> (or at the start of the next paragraph's
// span). So the whitespace at the edges of the neighbouring content nodes
// counts toward the separator, and whitespace-only elements are soft nodes.
function segmentRunByBrBr(run: Node[], splitOnBlankLines = false): Node[][] {
  const segments: Node[][] = []
  let current: Node[] = []
  let i = 0
  const isSoft = (n: Node) =>
    isBr(n) || isWhitespaceText(n) || (splitOnBlankLines && isWhitespaceElement(n))
  const trailingWs = (n: Node | undefined) =>
    n ? (TRAILING_WS_RE.exec(n.textContent ?? '')?.[0] ?? '') : ''
  const leadingWs = (n: Node | undefined) =>
    n ? (LEADING_WS_RE.exec(n.textContent ?? '')?.[0] ?? '') : ''
  while (i < run.length) {
    if (!isSoft(run[i]) || (!isBr(run[i]) && !splitOnBlankLines)) {
      // Two content nodes back to back whose edge whitespace forms a blank
      // line ("…gym\n" + "\nAround…"): a boundary with no soft node between.
      if (
        splitOnBlankLines &&
        current.length > 0 &&
        !isSoft(current[current.length - 1]) &&
        BLANK_LINE_RE.test(trailingWs(current[current.length - 1]) + leadingWs(run[i]))
      ) {
        segments.push(current)
        current = []
      }
      current.push(run[i])
      i++
      continue
    }
    let j = i
    let brCount = 0
    let wsText = ''
    while (j < run.length && isSoft(run[j])) {
      if (isBr(run[j])) brCount++
      else wsText += run[j].textContent ?? ''
      j++
    }
    const edgeWs = splitOnBlankLines
      ? trailingWs(current[current.length - 1]) + wsText + leadingWs(run[j])
      : wsText
    const boundary = brCount >= 2 || (splitOnBlankLines && BLANK_LINE_RE.test(edgeWs))
    if (boundary) {
      if (current.length > 0) {
        segments.push(current)
        current = []
      }
      i = j
    } else {
      while (i < j) {
        current.push(run[i])
        i++
      }
    }
  }
  if (current.length > 0) segments.push(current)
  return segments
}

export interface TranslatableBlock {
  element: HTMLElement
  text: string
  // Virtual block (noStructuralWrites only): a multi-node inline run inside a
  // mixed container that bilingual mode would wrap in a <font>. These are the
  // run's top-level nodes in document order; `element` is their parent.
  nodes?: Node[]
}

export interface ExtractOptions {
  skipSelectors?: string[]
  includeSelectors?: string[]
  onShadowRoot?: (root: ShadowRoot) => void
  // Replace display mode: the walk must not create, move, split or remove a
  // single page node. Inline runs become virtual blocks (see
  // TranslatableBlock.nodes) instead of being wrapped, and pre-wrap blank-line
  // blocks are not split.
  noStructuralWrites?: boolean
  // Virtual runs already handled by the caller. Receives every top-level node
  // of the candidate run so a run that grew at its head still counts as
  // processed — skipped like elements carrying PROCESSED_ATTR.
  isRunProcessed?: (nodes: Node[]) => boolean
  // Translate page chrome (replace display mode). Bilingual mode skips
  // <nav>/<footer> and honors include rules only to protect layout — appended
  // translations would overflow tight UI. Replace mode only rewrites Text.data,
  // so both compromises are dropped: nav/footer are walked and
  // includeSelectors is ignored. skipSelectors (exclude rules) still apply.
  translateChrome?: boolean
}

// Include rules restrict where bilingual translations are appended — a layout
// compromise that does not apply when translateChrome is on.
function activeIncludeSelectors(opts?: ExtractOptions): string[] | undefined {
  if (opts?.translateChrome) return undefined
  const s = opts?.includeSelectors
  return s && s.length > 0 ? s : undefined
}

function hasShadowDescendant(el: Element): boolean {
  if (el.shadowRoot) return true
  const all = el.querySelectorAll('*')
  for (const desc of all) {
    if (desc.shadowRoot) return true
  }
  return false
}

function hasStatefulInteractive(el: Element): boolean {
  return el.matches('[aria-expanded]') || el.querySelector('[aria-expanded]') !== null
}

const INTERACTIVE_SELECTOR =
  'button, [role="button"], [role="link"], [role="tab"], [role="menuitem"], summary'
function isInteractiveControl(el: Element): boolean {
  return el.matches(INTERACTIVE_SELECTOR) || el.querySelector(INTERACTIVE_SELECTOR) !== null
}

function closestThroughShadow(el: Element, selector: string): Element | null {
  let current: Element | null = el
  while (current) {
    const found = current.closest(selector)
    if (found) return found
    const root = current.getRootNode()
    if (root instanceof ShadowRoot) current = root.host
    else current = null
  }
  return null
}

function parentThroughShadow(el: Element): Element | null {
  if (el.parentElement) return el.parentElement
  const root = el.getRootNode()
  return root instanceof ShadowRoot ? root.host : null
}

// Sites like LinkedIn set translate="no" on <html> (or <body>) to keep Chrome's
// built-in translator from wrapping text nodes in <font> and crashing React.
// Imp Translate is user-triggered and framework-safe, so ignore document-root
// markers while still respecting local translate="no" / .notranslate subtrees
// and injected extension containers / shadow hosts.
function isDocumentRoot(el: Element): boolean {
  const doc = el.ownerDocument
  return el === doc?.documentElement || el === doc?.body
}

export function isNoTranslate(el: Element): boolean {
  if (isDocumentRoot(el)) return false
  if (el.classList.contains('notranslate')) return true
  const attr = el.getAttribute('translate')
  return attr !== null && attr.toLowerCase() === 'no'
}

export function hasNoTranslateAncestor(el: Element): boolean {
  for (let cur: Element | null = el; cur; cur = parentThroughShadow(cur)) {
    if (isNoTranslate(cur)) return true
  }
  return false
}

function hasSkippedAncestor(el: Element): boolean {
  for (let cur: Element | null = el; cur; cur = parentThroughShadow(cur)) {
    if (isNoTranslate(cur)) return true
    if (isSkippedTag(cur)) return true
    if (cur.classList.contains(RESULT_CLASS)) return true
    if (cur.hasAttribute(PROCESSED_ATTR)) return true
  }
  return false
}

function shouldSkip(el: Element, opts?: ExtractOptions): boolean {
  const includes = activeIncludeSelectors(opts)
  if (includes) {
    const inside = includes.some((s) => closestThroughShadow(el, s))
    if (!inside) {
      const contains = includes.some((s) => el.querySelector(s))
      if (!contains && !hasShadowDescendant(el)) return true
    }
  }
  if (opts?.skipSelectors) {
    for (const s of opts.skipSelectors) {
      if (el.matches(s)) return true
    }
  }
  if (isSkippedTag(el)) return true
  if (isNoTranslate(el)) return true
  if ((el as HTMLElement).isContentEditable) return true
  if (el.closest(EDITOR_SELECTOR)) return true
  if (el.classList.contains(RESULT_CLASS)) return true
  if (el.hasAttribute(PROCESSED_ATTR)) return true
  return false
}

export function isHidden(el: HTMLElement): boolean {
  if (el.checkVisibility && !el.checkVisibility()) return true
  if (el.offsetWidth <= 1 || el.offsetHeight <= 1) return true
  return getComputedStyle(el).visibility === 'hidden'
}

// `out`, when given, collects the Text nodes that contribute to the returned
// string, in order — the replace display mode needs the exact nodes behind a
// block's text, under the same visibility rules.
function visibleTextOfChild(child: Node, skipSelectors?: string[], out?: Text[]): string {
  if (child.nodeType === Node.TEXT_NODE) {
    out?.push(child as Text)
    return child.textContent ?? ''
  }
  if (child.nodeType !== Node.ELEMENT_NODE) return ''
  const childEl = child as HTMLElement
  if (isSkippedTag(childEl)) return ''
  if (childEl.classList.contains(RESULT_CLASS)) return ''
  if (isNoTranslate(childEl)) return ''
  if (childEl.isContentEditable) return ''
  if (isHidden(childEl)) return ''
  if (skipSelectors && skipSelectors.some((s) => childEl.matches(s))) return ''
  return visibleTextOf(childEl, skipSelectors, out)
}

function visibleTextOf(el: Element, skipSelectors?: string[], out?: Text[]): string {
  let text = ''
  for (const child of el.childNodes) text += visibleTextOfChild(child, skipSelectors, out)
  return text
}

function getVisibleText(el: Element, skipSelectors?: string[]): string {
  return visibleTextOf(el, skipSelectors)
}

// The Text nodes whose concatenated data is exactly getVisibleText(el).
export function getVisibleTextNodes(el: Element, skipSelectors?: string[]): Text[] {
  const out: Text[] = []
  visibleTextOf(el, skipSelectors, out)
  return out
}

// Visible-text counterpart of getVisibleTextNodes for a virtual block's nodes.
export function getVisibleTextNodesOf(nodes: Node[], skipSelectors?: string[]): Text[] {
  const out: Text[] = []
  for (const n of nodes) visibleTextOfChild(n, skipSelectors, out)
  return out
}

// Same as getVisibleText but over an arbitrary node list rather than an
// element's childNodes — lets us compute a wrapper's text from its prospective
// children before the wrapper is actually created/inserted (deferred write).
function visibleTextOfNodes(nodes: Node[], skipSelectors?: string[]): string {
  let text = ''
  for (const child of nodes) text += visibleTextOfChild(child, skipSelectors)
  return text
}

function isBlockElement(el: Element, tag = el.tagName.toLowerCase()): boolean {
  return !INLINE_TAGS.has(tag) && !isSkippedTag(el, tag)
}

const LIST_CONTAINER_TAGS = new Set(['ul', 'ol', 'dl'])
const LIST_ITEM_TAGS = new Set(['li', 'dd', 'dt'])

// Per-walk cache of computed `display`. extractBlocks's walk is a read phase
// (writes are deferred to after it), so an element's display cannot change
// mid-walk; hasBlockChild re-visits the same inline descendants many times,
// and the cache keeps that to one style read per element.
let displayCache: WeakMap<Element, string> | null = null
function computedDisplay(el: Element): string {
  const inlineDisplay = (el as HTMLElement).style?.display
  if (inlineDisplay) return inlineDisplay
  const cached = displayCache?.get(el)
  if (cached !== undefined) return cached
  const display = getComputedStyle(el).display
  displayCache?.set(el, display)
  return display
}

function isDisplayInline(el: Element): boolean {
  const inlineDisplay = (el as HTMLElement).style?.display
  if (inlineDisplay) return inlineDisplay.startsWith('inline')
  // Consult computed style for ALL elements, including inline-default tags
  // (a, span, etc.). Flex/grid containers blockify their children — e.g.
  // shadcn's "On This Page" sidebar renders <a> links in a flex-col container,
  // so each <a> has computed display:block. Without this check, they all merge
  // into one translation block, destroying the outline structure.
  // Safe for the read/write split: this runs in the walk's read phase, before
  // any deferred write, so it never forces a post-mutation reflow.
  return computedDisplay(el).startsWith('inline')
}

// A list whose items compute to display:inline — AO3's tag lists
// (<ul class="commas"> where the commas are CSS ::after content, not text).
// hasBlockChild is false for that shape, so the leaf path would extract the
// whole list as one block: the source text arrives as an unseparated run
// ("Self-InsertCYOATelekinesis") because the separators only exist in CSS, and
// the translation is appended after the last tag. Each item is a separate
// label and must be its own block.
function isInlineItemList(el: Element, mode: ButtonMode): boolean {
  if (!LIST_CONTAINER_TAGS.has(el.tagName.toLowerCase())) return false
  if (hasBlockChild(el, mode)) return false
  const items = Array.from(el.children)
  if (items.length < 2) return false
  if (!items.every((c) => LIST_ITEM_TAGS.has(c.tagName.toLowerCase()))) return false
  return items.filter((c) => !isHidden(c as HTMLElement)).length >= 2
}

// A leaf block holding nothing but a run of links joined by punctuation —
// AO3's Collections field:
//   <dd class="collections"><a …>Name</a>, <a …>Name</a>, … </dd>
// There is no ul/li, so isInlineItemList does not apply, and `a` is inline so
// flushSegment's run split does not either: the leaf path merges all 58 names
// into one 1552-char block and the translation lands as a single paragraph
// after the last name. Each link is a separate name and must be its own block.
// The separating punctuation is the discriminator: it marks a list of names
// ("A, B, C"), as opposed to links embedded in a sentence (GitHub's commit
// title "chore: update @extport packages to latest" — whitespace-only gaps,
// prose on both sides) or a row of unseparated icon links.
function isInlineLinkRun(el: Element, mode: ButtonMode): boolean {
  if (INLINE_TAGS.has(el.tagName.toLowerCase())) return false
  if (hasBlockChild(el, mode)) return false
  const children = Array.from(el.children)
  const links = children.filter((c) => c.tagName.toLowerCase() === 'a')
  if (links.length < 3 || links.length !== children.length) return false
  // Text outside the links must be punctuation/symbols only: a word
  // ("<a>A</a> or <a>B</a>") means the links are part of one sentence, and
  // walking them separately would drop that word. Each gap between two links
  // must itself contain punctuation, so adjacent links that merely continue a
  // phrase (or bare icon links) keep their current merged block.
  let gap = ''
  let prevWasLink = false
  for (const n of Array.from(el.childNodes)) {
    if (n.nodeType === Node.TEXT_NODE) {
      gap += n.textContent ?? ''
      continue
    }
    if (n.nodeType !== Node.ELEMENT_NODE) continue
    if (!LINK_RUN_TEXT_RE.test(gap)) return false
    if (prevWasLink && !LINK_RUN_SEPARATOR_RE.test(gap)) return false
    gap = ''
    prevWasLink = true
  }
  if (!LINK_RUN_TEXT_RE.test(gap)) return false
  // A hidden link would be walked to no effect; keep the merged block then.
  if (links.some((a) => isHidden(a as HTMLElement))) return false
  // A label followed by a link run ("Sections: <a>A</a> · <a>B</a>") would lose
  // the label, so the links must carry most of the text on their own.
  let linkChars = 0
  for (const a of links) linkChars += getVisibleText(a).trim().length
  const totalChars = getVisibleText(el).trim().length
  return totalChars > 0 && linkChars / totalChars >= 0.6
}

// A row of two or more blockish controls that merely compute to
// display:inline-block — FanFiction.net's chapter nav:
//   <span style="float:right"><button>< Prev</button><select>…</select><button>Next ></button></span>
// isDisplayInline demotes inline-block to inline, so hasBlockChild(span) is
// false and the walk never reaches walkMixed: the span falls through to
// tryExtract and merges both buttons into one block ("< Prev  Next >"), the
// <select> between them contributing no text because it is in SKIP_TAGS. Each
// control is a separate label and must be its own block; walkMixed's run split
// then does the work, and the <select> cutting the run is what keeps the two
// buttons apart.
//
// Checked before tryExtract, since a row like this is not a leaf block and not
// a mixed container — tryExtract is the only other place that would claim it.
// Not before isLeafBlock: `<p><button>Prev</button><button>Next</button></p>`
// is a leaf block and still merges (known limitation of this rule).
//
// Independent of CHROME_BLOCK_TAGS: that set only forces controls apart inside
// page chrome, while this row sits in body content with translateChrome off.
function isInlineBlockRow(el: Element): boolean {
  let count = 0
  for (const child of el.children) {
    if (!isBlockElement(child)) continue
    if (!isDisplayInline(child)) continue
    if (isHidden(child as HTMLElement)) continue
    if (++count >= 2) return true
  }
  return false
}

// Detect "fake paragraph" markup: 2+ <br>s in a row (possibly with whitespace
// text between them). Triggers walkMixed even on otherwise-leaf containers so
// br-br segmentation can run.
function hasBrBrSeparator(el: Element): boolean {
  let consecutiveBrs = 0
  for (const child of el.childNodes) {
    if (isBr(child)) {
      consecutiveBrs++
      if (consecutiveBrs >= 2) return true
    } else if (!isWhitespaceText(child)) {
      consecutiveBrs = 0
    }
  }
  return false
}

// x.com long-form posts (and other pre-wrap renderers) put an entire article
// into one flat element whose only structure is literal \n\n inside inline
// span text — no <p>, no <br>. Detect that shape so the walker can segment
// per paragraph instead of extracting one giant block.
export function preservesNewlines(el: Element): boolean {
  const style = getComputedStyle(el)
  const ws = style.whiteSpace
  if (ws.startsWith('pre') || ws === 'break-spaces') return true
  const collapse = (style as CSSStyleDeclaration & { whiteSpaceCollapse?: string }).whiteSpaceCollapse
  return collapse === 'preserve' || collapse === 'preserve-breaks' || collapse === 'break-spaces'
}

// Whether `\n` characters inside `target` are rendered as real line breaks
// rather than collapsed as HTML source formatting whitespace.
export function hasPreservedNewlines(target: Element | Node[]): boolean {
  if (Array.isArray(target)) {
    for (const n of target) {
      if (n.nodeType === Node.TEXT_NODE) {
        if ((n.textContent ?? '').includes('\n') && n.parentElement && preservesNewlines(n.parentElement)) {
          return true
        }
      } else if (n.nodeType === Node.ELEMENT_NODE && hasPreservedNewlines(n as Element)) {
        return true
      }
    }
    return false
  }
  if (preservesNewlines(target)) return true
  const doc = target.ownerDocument
  if (!doc) return false
  const walker = doc.createTreeWalker(target, NodeFilter.SHOW_TEXT)
  let node: Node | null
  while ((node = walker.nextNode())) {
    if ((node.textContent ?? '').includes('\n') && node.parentElement && preservesNewlines(node.parentElement)) {
      return true
    }
  }
  return false
}

// Collapse HTML-formatting newlines to single spaces when the block does not
// preserve line breaks, while keeping real newlines intact in pre-wrap /
// pre-line contexts so translators preserve line structure without splitting
// ordinary formatted HTML paragraphs mid-sentence.
export function normalizeTextForTranslation(target: Element | Node[], text: string): string {
  if (!text.includes('\n') && !text.includes('\r')) return text
  return hasPreservedNewlines(target) ? text : text.replace(/\s*\n\s*/g, ' ').trim()
}

// Exported for the content script's recheck path: a translated element whose
// text later gains blank lines (x.com "Show more" on a tweet whose truncated
// text had none) must be re-segmented, not retranslated as one block.
export function needsBlankLineSplit(el: Element): boolean {
  return hasBlankLineSeparator(el)
}

function hasBlankLineSeparator(el: Element): boolean {
  // Style check first: getComputedStyle is cheap relative to textContent,
  // which allocates the full subtree text — only pay that on pre-wrap
  // elements, which are rare.
  if (!preservesNewlines(el)) return false
  const text = el.textContent
  if (!text || !BLANK_LINE_RE.test(text)) return false
  return !isHidden(el as HTMLElement)
}

// Split `t` so each separator run (whitespace containing a blank line)
// becomes its own standalone text node. Returns the separator nodes.
function splitTextAtBlankLines(t: Text): Text[] {
  const seps: Text[] = []
  let node = t
  for (;;) {
    const m = SEP_RUN_RE.exec(node.data)
    if (!m) break
    const sep = m.index > 0 ? node.splitText(m.index) : node
    const rest = m[0].length < sep.data.length ? sep.splitText(m[0].length) : null
    seps.push(sep)
    if (!rest) break
    node = rest
  }
  return seps
}

// Nodes produced by segmentPreservedNewlines for a given source element: the
// hoisted separator text nodes and the element clones holding the content
// after each separator. Frameworks that own the source element (React on
// x.com) don't know about them: when the page later replaces the source's
// text wholesale ("Show more" swaps the truncated text for the full post),
// or unmounts the source element to mount a fresh one (X's XDS "Show more"),
// the old clones stay behind as stale duplicates. Tracking them per source
// and per parent container lets both re-splits and MutationObserver cleanups
// drop stale or orphaned derived nodes.
const splitDerivedNodes = new WeakMap<Element, { sep: Text; clone: Element | null }[]>()
const splitSourcesByParent = new WeakMap<Element, Set<Element>>()

function removeDerivedForSource(source: Element): boolean {
  const derived = splitDerivedNodes.get(source)
  if (!derived) return false
  splitDerivedNodes.delete(source)
  let removed = false
  for (const d of derived) {
    if (d.clone) {
      removeDerivedForSource(d.clone)
      const wrapParent = d.clone.parentElement?.hasAttribute(WRAP_ATTR)
        ? d.clone.parentElement
        : null
      if (d.clone.isConnected) {
        d.clone.remove()
        removed = true
      }
      if (wrapParent?.isConnected) {
        const hasHostContent = Array.from(wrapParent.childNodes).some(
          (n) => !isWhitespaceText(n) && !isOurInjectedNode(n),
        )
        if (!hasHostContent) {
          wrapParent.remove()
          removed = true
        }
      }
    }
    if (d.sep.isConnected) {
      d.sep.remove()
      removed = true
    }
  }
  return removed
}

// Drop separator/clone siblings inside `parent` whose source element has been
// unmounted (or moved out of `parent`) by the host framework. O(1) WeakMap
// check when `parent` has never been blank-line split.
export function cleanupOrphanedSplitNodes(parent: Node): boolean {
  if (parent.nodeType !== Node.ELEMENT_NODE) return false
  const sources = splitSourcesByParent.get(parent as Element)
  if (!sources) return false
  let removed = false
  for (const src of Array.from(sources)) {
    if (!src.isConnected || src.parentNode !== parent) {
      if (removeDerivedForSource(src)) removed = true
      sources.delete(src)
    }
  }
  if (sources.size === 0) splitSourcesByParent.delete(parent as Element)
  return removed
}

function isStaleDerivedClone(clone: Element, sourceText: string): boolean {
  const probe = getVisibleText(clone).trim()
  if (!probe) return true
  // Compare on a prefix: the stale clone may end with content that the
  // fresh source no longer has (x.com appends the "Show more" t.co link to
  // the truncated tail), and the source may continue where the clone ended.
  const head = probe.slice(0, 32)
  if (head.length < 8) return sourceText.includes(probe)
  return sourceText.includes(head)
}

// Prepare a preserves-newlines element for run segmentation: split every
// blank-line separator out of its text node and hoist it up through inline
// ancestors until it is a direct child of `parent` (cloning the ancestor at
// each level, Text.splitText-style). Afterwards the direct-child run has the
// same shape as br-br markup — content nodes with whitespace separator nodes
// between them — and segmentRunByBrBr(run, true) applies unchanged. The
// separators stay in the DOM (never wrapped), so rendering is untouched.
//
// This mutates during the walk's read phase, unlike the deferred writes used
// elsewhere — acceptable because blank-line pre-wrap elements are rare (one
// per long post), so the extra reflow is bounded.
function segmentPreservedNewlines(parent: Element) {
  cleanupOrphanedSplitNodes(parent)
  const doc = parent.ownerDocument!
  const walker = doc.createTreeWalker(parent, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as Element
        // Block-level descendants segment themselves when the walk recurses
        // into them; splitting across their boundary would move rendered
        // whitespace between formatting contexts.
        if (!isInlineish(el)) return NodeFilter.FILTER_REJECT
        if (el.classList.contains(RESULT_CLASS)) return NodeFilter.FILTER_REJECT
        if (isNoTranslate(el)) return NodeFilter.FILTER_REJECT
        if ((el as HTMLElement).isContentEditable) return NodeFilter.FILTER_REJECT
        return NodeFilter.FILTER_SKIP
      }
      return BLANK_LINE_RE.test((node as Text).data)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP
    },
  })
  const targets: Text[] = []
  let n: Node | null
  while ((n = walker.nextNode())) targets.push(n as Text)

  // Elements about to be split that were split before: their previous
  // derived nodes are stale if the source now contains that content again.
  const seenSources = new Set<Element>()
  const dropStaleDerived = (p: Element) => {
    if (seenSources.has(p)) return
    seenSources.add(p)
    const prev = splitDerivedNodes.get(p)
    if (!prev) return
    const sourceText = getVisibleText(p)
    const kept: { sep: Text; clone: Element | null }[] = []
    for (const d of prev) {
      const stale = d.clone
        ? d.clone.isConnected && isStaleDerivedClone(d.clone, sourceText)
        : false
      if (stale) {
        d.clone!.remove()
        if (d.sep.isConnected) d.sep.remove()
      } else if (d.sep.isConnected || d.clone?.isConnected) {
        kept.push(d)
      }
    }
    if (kept.length > 0) splitDerivedNodes.set(p, kept)
    else splitDerivedNodes.delete(p)
  }

  for (const t of targets) {
    for (const sep of splitTextAtBlankLines(t)) {
      let cur: Node = sep
      while (cur.parentNode && cur.parentNode !== parent) {
        const p = cur.parentNode as Element
        dropStaleDerived(p)
        const after = p.cloneNode(false) as Element
        after.removeAttribute('id')
        // The split element may already be translated (x.com "Show more"
        // grows a translated span into several paragraphs). The clone is new
        // content that must be walked and translated on its own, so it must
        // not inherit our translation state.
        after.removeAttribute(PROCESSED_ATTR)
        after.removeAttribute('data-imp-text')
        after.removeAttribute('data-imp-noop')
        while (cur.nextSibling) after.appendChild(cur.nextSibling)
        // Our own injected nodes (the translation result and its <br>) sit at
        // the tail of the element and would otherwise ride along into the last
        // clone. They belong to the original, whose mark and text they match.
        for (const n of Array.from(after.childNodes)) {
          if (isOurInjectedNode(n)) p.appendChild(n)
        }
        const gp = p.parentNode!
        gp.insertBefore(cur, p.nextSibling)
        const hasClone = after.childNodes.length > 0
        if (hasClone) gp.insertBefore(after, cur.nextSibling)
        const list = splitDerivedNodes.get(p) ?? []
        list.push({ sep, clone: hasClone ? after : null })
        splitDerivedNodes.set(p, list)
        if (gp instanceof Element) {
          let sources = splitSourcesByParent.get(gp)
          if (!sources) {
            sources = new Set()
            splitSourcesByParent.set(gp, sources)
          }
          sources.add(p)
        }
      }
    }
  }
}

function isOurInjectedNode(n: Node): boolean {
  if (n.nodeType !== Node.ELEMENT_NODE) return false
  const cl = (n as Element).classList
  return cl.contains(RESULT_CLASS) || cl.contains('imp-translate-br')
}

// `mode`: the ButtonMode of `el`'s children (i.e. already entered for `el`).
// An inline-tag element that CSS lays out as a block. WhatsApp Web renders
// every paragraph of a message as <span style="display:block"> inside an
// inline <span>; judged by tag name alone the message looked like one leaf
// and was extracted (and translated) as a single block. Replaced elements are
// left out: Tailwind's preflight sets img/svg/video to display:block, which
// says nothing about paragraph structure.
const BLOCKIFIED_DISPLAYS = new Set([
  'block', 'list-item', 'flex', 'grid', 'table', 'flow-root', '-webkit-box',
])
const NOT_BLOCKIFIABLE_TAGS = new Set(['img', 'input', 'br', 'wbr'])
// Flex and grid items are blockified by the layout itself (X's inline-flex
// mention wrapper turns its inner <span> into display:block), which is not a
// paragraph signal — only an explicit block display under a normal-flow parent
// is.
function isBlockifiedInlineTag(el: Element, tag: string): boolean {
  if (NOT_BLOCKIFIABLE_TAGS.has(tag)) return false
  if (!BLOCKIFIED_DISPLAYS.has(computedDisplay(el))) return false
  const parent = el.parentElement
  if (parent && /flex|grid/.test(computedDisplay(parent))) return false
  return true
}

function hasBlockChild(el: Element, mode: ButtonMode = 'off'): boolean {
  for (const child of el.children) {
    const tag = child.tagName.toLowerCase()
    if (mode === 'chrome' && CHROME_BLOCK_TAGS.has(tag)) return true
    if (isBlockElement(child, tag)) {
      if (tag.includes('-') && !child.textContent?.trim()) continue
      // A block-tag element with display:inline-* (e.g. Google's
      // overflow-x carousel uses an inline-block <div> wrapper above the
      // flex card row) is a transparent wrapper for layout purposes — its
      // descendants can still contain real blocks. Recurse instead of
      // skipping outright.
      if (isDisplayInline(child)) {
        if (hasBlockChild(child, enterMode(child, mode))) return true
        continue
      }
      return true
    }
    // Recurse through inline-tag wrappers so nested inline chains (e.g.
    // Quora's div > span > span > p) don't hide real block descendants
    // from a leaf-extraction decision. Bounded by inline-chain depth,
    // which is naturally small in real DOM.
    if (INLINE_TAGS.has(tag)) {
      if (isBlockifiedInlineTag(child, tag)) return true
      if (hasBlockChild(child, enterMode(child, mode))) return true
    }
  }
  return false
}

function isLeafBlock(el: Element, mode: ButtonMode = 'off'): boolean {
  const tag = el.tagName.toLowerCase()
  if (!LEAF_BLOCK_TAGS.has(tag)) return false
  if (hasBlockChild(el, mode)) return false
  if (el.querySelector(`[${PROCESSED_ATTR}]`)) return false
  return true
}

export function extractBlocks(root: Element = document.body, opts?: ExtractOptions): TranslatableBlock[] {
  // Skip ancestors of root must be checked here, not per-element in shouldSkip:
  // walker descends from root, so any skip ancestor inside the subtree gets
  // visited and matched cheaply via matches(). Ancestors above root are outside
  // the walk and need a one-time check at entry (crossing shadow boundaries).
  if (hasSkippedAncestor(root)) return []
  if (opts?.skipSelectors) {
    for (const s of opts.skipSelectors) {
      if (closestThroughShadow(root, s)) return []
    }
  }
  const chrome = !!opts?.translateChrome
  const blocks: TranslatableBlock[] = []
  // Deferred writes. The walk is a pure read phase — every DOM mutation
  // (wrapper insertion, shadow-root style/observer setup) is collected here and
  // flushed in one write phase after the walk. Interleaving writes with the
  // walk's layout reads (getComputedStyle/checkVisibility/getBoundingClientRect)
  // would force a synchronous reflow per write — quadratic on large DOMs like
  // Reddit (~2s). Batching keeps reads cheap and coalesces reflow into one.
  const pendingWraps: {
    parent: Element
    wrapper: HTMLElement
    refNode: Node
    seg: Node[]
  }[] = []
  const pendingShadowRoots: ShadowRoot[] = []

  function tryExtract(node: Element): boolean {
    if (isHidden(node as HTMLElement)) return false
    if (node.querySelector(`[${PROCESSED_ATTR}]`)) return false
    const includes = activeIncludeSelectors(opts)
    if (includes) {
      const inside = includes.some((s) => closestThroughShadow(node, s))
      if (!inside) {
        const contains = includes.some((s) => node.querySelector(s))
        if (!contains) return false
      }
    }
    const text = getVisibleText(node, opts?.skipSelectors).trim()
    if (isTranslatableText(text)) {
      if (import.meta.env.DEV && text.length > OVERSIZED_BLOCK_THRESHOLD) {
        console.warn(
          `[imp-translate] oversized block (${text.length} chars) — likely a walker bug. Element:`,
          node,
        )
      }
      blocks.push({ element: node as HTMLElement, text })
      return true
    }
    return false
  }

  // Read-only counterpart of tryExtract for the multi-node wrapper case: decide
  // eligibility and compute the block text from the segment nodes *in place*,
  // create the <font> wrapper detached (cheap, no layout impact), and record the
  // actual insertion/child-move for the write phase. The include gate is checked
  // on `parent` rather than the wrapper — equivalent, since the wrapper is a
  // plain <font> directly under `parent` that never matches an include selector.
  function deferWrap(parent: Element, seg: Node[]) {
    if (opts?.noStructuralWrites && opts.isRunProcessed?.(seg)) return
    const includes = activeIncludeSelectors(opts)
    if (includes) {
      const inside = includes.some((s) => closestThroughShadow(parent, s))
      if (!inside) {
        const contains = seg.some((n) => n.nodeType === Node.ELEMENT_NODE && includes.some((s) => (n as Element).matches(s) || (n as Element).querySelector(s)))
        if (!contains) return
      }
    }
    const text = visibleTextOfNodes(seg, opts?.skipSelectors).trim()
    if (!isTranslatableText(text)) return
    if (import.meta.env.DEV && text.length > OVERSIZED_BLOCK_THRESHOLD) {
      console.warn(
        `[imp-translate] oversized block (${text.length} chars) — likely a walker bug. Parent:`,
        parent,
      )
    }
    if (opts?.noStructuralWrites) {
      // Pure read: the run is reported as a virtual block, nothing is wrapped.
      blocks.push({ element: parent as HTMLElement, text, nodes: seg })
      return
    }
    const wrapper = parent.ownerDocument!.createElement('font')
    wrapper.setAttribute(WRAP_ATTR, 'true')
    blocks.push({ element: wrapper, text })
    pendingWraps.push({ parent, wrapper, refNode: seg[0], seg })
  }

  // `mode`: ButtonMode for `parent`'s children.
  function walkMixed(parent: Element, mode: ButtonMode, splitOnBlankLines = false) {
    const isCustomElement = parent.tagName.includes('-')
    const children = Array.from(parent.childNodes)
    let run: Node[] = []

    const flushSegment = (seg: Node[]) => {
      while (seg.length > 0 && (isWhitespaceText(seg[0]) || isBr(seg[0]))) {
        seg.shift()
      }
      while (
        seg.length > 0 &&
        (isWhitespaceText(seg[seg.length - 1]) || isBr(seg[seg.length - 1]))
      ) {
        seg.pop()
      }
      if (seg.length === 0) return

      if (seg.length === 1 && seg[0].nodeType === Node.ELEMENT_NODE) {
        walk(seg[0] as Element, mode)
        return
      }

      if (isCustomElement) {
        // Wrapping breaks Web Component slot distribution: only direct children
        // of the host carry slot="..." semantics. Walk each element child
        // individually; loose text between them is unrendered without slotting.
        for (const n of seg) {
          if (n.nodeType === Node.ELEMENT_NODE) walk(n as Element, mode)
        }
        return
      }

      // Reparenting framework-managed stateful nodes (e.g. spoilers, accordions)
      // breaks React reconciliation: when the framework later runs removeChild
      // on a node it expects under `parent`, our wrapper is in the way and
      // the call throws NotFoundError.
      //
      // The same goes for an interactive control an exclude rule matched: the
      // rule says it is app chrome, and clicking it is exactly when the
      // framework re-renders it. WhatsApp's "… Read more" row (a space, a
      // div[role=button], a span) was wrapped as one inline run; clicking it
      // made React removeChild the button from its original parent, the call
      // threw, and React unmounted the whole message. Excluded non-interactive
      // inline nodes (a meta <span> mid-sentence) still wrap with the
      // sentence — their text is filtered, and nothing re-renders them.
      const hasStateful = seg.some(
        (n) =>
          n.nodeType === Node.ELEMENT_NODE &&
          (hasStatefulInteractive(n as Element) ||
            (isInteractiveControl(n as Element) && shouldSkip(n as Element, opts))),
      )
      if (hasStateful) {
        for (const n of seg) {
          if (n.nodeType === Node.ELEMENT_NODE) walk(n as Element, mode)
        }
        return
      }

      // A run of sibling block-ish elements that merely compute to inline
      // (AO3's action bar: <ul class="work navigation actions"> with
      // li { display: inline-block }) is a row of separate controls, not one
      // sentence. Wrapping the run in a single <font> puts one translation on
      // top of two different buttons ([Entire Work, Next Chapter] merged).
      // Walk each element as its own block instead. The guard: anything but
      // whitespace text inside the run means the nodes really do read as one
      // phrase ("Alpha stray label Beta"), and that loose text is never walked
      // on its own, so it would be silently dropped — keep the wrapper then.
      const segElements = seg.filter((n) => n.nodeType === Node.ELEMENT_NODE) as Element[]
      if (
        segElements.length >= 2 &&
        segElements.every((el) => !INLINE_TAGS.has(el.tagName.toLowerCase())) &&
        !seg.some((n) => n.nodeType === Node.TEXT_NODE && !isWhitespaceText(n))
      ) {
        for (const el of segElements) walk(el, mode)
        return
      }

      // <font> over <span>: site CSS/JS targets `span` far more often than the
      // near-deprecated `<font>`, so a font wrapper is more transparent to the
      // host page. Same tag as our translation result element. Insertion is
      // deferred to the write phase (see deferWrap) to avoid layout thrash.
      deferWrap(parent, seg)
    }

    const flush = () => {
      if (run.length === 0) return
      const segments = segmentRunByBrBr(run, splitOnBlankLines)
      for (const seg of segments) {
        flushSegment(seg)
      }
      run = []
    }

    for (const child of children) {
      // Our own bilingual results (and their <br>) can sit right after a
      // virtual run in the same parent; they are never part of a run.
      if (isOurInjectedNode(child)) continue
      // An inline child already marked translated (e.g. a previous wrap or
      // individually translated hashtag/link spans) must terminate the run so
      // a rescan never re-wraps already-translated siblings into a new <font>.
      if (child.nodeType === Node.ELEMENT_NODE && (child as Element).hasAttribute(PROCESSED_ATTR)) {
        flush()
        continue
      }
      // An excluded interactive control (e.g. X's inline <button>Show more</button>
      // at the tail of a pre-wrap tweet, or WhatsApp's "… Read more" button)
      // must never be reparented — terminating the run before it keeps the
      // preceding inline sentence intact as one wrapped block while leaving the
      // control in its original parent for React reconciliation.
      if (
        child.nodeType === Node.ELEMENT_NODE &&
        isInteractiveControl(child as Element) &&
        shouldSkip(child as Element, opts)
      ) {
        flush()
        continue
      }
      if (isInlineish(child, mode)) {
        run.push(child)
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        flush()
        walk(child as Element, mode)
      }
    }
    flush()
  }

  // `parentMode`: ButtonMode `node` is reached with (its parent's context).
  function walk(node: Element, parentMode: ButtonMode) {
    if (shouldSkip(node, opts)) return

    const tag = node.tagName.toLowerCase()

    if (!chrome && SKIP_CONTAINERS.has(tag)) return

    const mode = enterMode(node, parentMode)

    // Pre-wrap content whose paragraphs are literal blank lines in the text
    // (x.com long posts): normalize the separators to direct children, then
    // segment the run like br-br fake paragraphs. Checked before the leaf
    // paths so a leaf block or flat div with blank lines splits too.
    if (!opts?.noStructuralWrites && hasBlankLineSeparator(node)) {
      segmentPreservedNewlines(node)
      walkMixed(node, mode, true)
      walkShadow(node, mode)
      return
    }

    // Checked before the leaf path, since AO3's <dd class="collections"> is
    // itself a leaf block: a link run has no block children, so tryExtract
    // would merge every name into one block.
    if (isInlineLinkRun(node, mode)) {
      for (const child of node.children) walk(child, mode)
      walkShadow(node, mode)
      return
    }

    if (isLeafBlock(node, mode)) {
      tryExtract(node)
      walkShadow(node, mode)
      return
    }

    if (hasBlockChild(node, mode) || hasBrBrSeparator(node)) {
      walkMixed(node, mode)
      walkShadow(node, mode)
      return
    }

    // Checked before the leaf path: an inline-item list (AO3 tag list) has no
    // block children, so tryExtract would merge the whole list into one block.
    if (isInlineItemList(node, mode)) {
      for (const child of node.children) walk(child, mode)
      walkShadow(node, mode)
      return
    }

    // Checked before tryExtract: an inline-block row (FFN's chapter nav) has no
    // block child, so the leaf path does not claim it and tryExtract would
    // merge the whole row into one block.
    if (isInlineBlockRow(node)) {
      walkMixed(node, mode)
      walkShadow(node, mode)
      return
    }

    if (tryExtract(node)) {
      walkShadow(node, mode)
      return
    }

    for (const child of node.children) {
      walk(child, mode)
    }
    walkShadow(node, mode)
  }

  // `mode`: ButtonMode for the shadow root's children (entered for the host).
  function walkShadow(node: Element, mode: ButtonMode) {
    const root = node.shadowRoot
    if (!root) return
    // Defer the onShadowRoot callback (style injection + observer attach) — it
    // mutates the shadow root and would dirty layout mid-walk.
    pendingShadowRoots.push(root)
    for (const child of root.children) {
      walk(child, mode)
    }
  }

  // Page chrome above `root` (a subtree re-walk inside a nav) is resolved once
  // here; below it the walk carries the context down.
  const rootParentMode: ButtonMode = !chrome
    ? 'off'
    : root.parentElement && closestThroughShadow(root.parentElement, CHROME_SELECTOR)
      ? 'chrome'
      : root.parentNode instanceof ShadowRoot && closestThroughShadow(root.parentNode.host, CHROME_SELECTOR)
        ? 'chrome'
        : 'body'
  const outerDisplayCache = displayCache
  const outerPreSkipCache = preSkipCache
  displayCache = new WeakMap()
  preSkipCache = new WeakMap()
  try {
    walk(root, rootParentMode)
    if (root instanceof Element) walkShadow(root, enterMode(root, rootParentMode))
  } finally {
    displayCache = outerDisplayCache
    preSkipCache = outerPreSkipCache
  }

  // WRITE PHASE — every DOM mutation happens here, after all layout reads, so
  // the browser coalesces the work into a single reflow instead of one per node.
  for (const { parent, wrapper, refNode, seg } of pendingWraps) {
    parent.insertBefore(wrapper, refNode)
    for (const n of seg) wrapper.appendChild(n)
  }
  for (const root of pendingShadowRoots) opts?.onShadowRoot?.(root)

  return blocks
}

export function getVisibleBlocks(blocks: TranslatableBlock[]): TranslatableBlock[] {
  const viewportHeight = window.innerHeight
  return blocks.filter((block) => {
    const rect = block.element.getBoundingClientRect()
    return rect.bottom > 0 && rect.top < viewportHeight * 2
  })
}

export function markTranslated(el: HTMLElement) {
  el.setAttribute(PROCESSED_ATTR, 'true')
}

export function clearTranslations(root: Element = document.body) {
  function clearScope(scope: ParentNode) {
    scope.querySelectorAll(`.${RESULT_CLASS}`).forEach((el) => el.remove())
    scope.querySelectorAll('.imp-translate-br').forEach((el) => el.remove())
    scope.querySelectorAll(`[${PROCESSED_ATTR}]`).forEach((el) => {
      el.removeAttribute(PROCESSED_ATTR)
      el.removeAttribute('data-imp-text')
      el.removeAttribute('data-imp-noop')
    })
    // Replace mode's debug marker for bilingual fallbacks.
    scope.querySelectorAll('[data-imp-fallback]').forEach((el) => {
      el.removeAttribute('data-imp-fallback')
    })
    scope
      .querySelectorAll(`[${UNCLAMP_ATTR}], [${UNCLIP_ATTR}], [${UNMAXHEIGHT_ATTR}]`)
      .forEach((el) => {
        el.removeAttribute(UNCLAMP_ATTR)
        el.removeAttribute(UNCLIP_ATTR)
        el.removeAttribute(UNMAXHEIGHT_ATTR)
      })
    scope.querySelectorAll(`[${WRAP_ATTR}]`).forEach((wrapper) => {
      const parent = wrapper.parentNode
      if (!parent) return
      while (wrapper.firstChild) {
        parent.insertBefore(wrapper.firstChild, wrapper)
      }
      parent.removeChild(wrapper)
    })
    scope.querySelectorAll('*').forEach((el) => {
      if (el.shadowRoot) clearScope(el.shadowRoot)
    })
  }

  clearScope(root)
  root.removeAttribute(PROCESSED_ATTR)
  root.removeAttribute('data-imp-text')
  root.removeAttribute('data-imp-noop')
  root.removeAttribute('data-imp-fallback')
  root.removeAttribute(UNCLAMP_ATTR)
  root.removeAttribute(UNCLIP_ATTR)
  root.removeAttribute(UNMAXHEIGHT_ATTR)
}

export {
  RESULT_CLASS,
  PROCESSED_ATTR,
  UNCLAMP_ATTR,
  UNCLIP_ATTR,
  UNMAXHEIGHT_ATTR,
  getVisibleText,
}
