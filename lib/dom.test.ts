import { describe, expect, it, beforeEach } from 'vitest'
import {
  extractBlocks,
  clearTranslations,
  getVisibleBlocks,
  markTranslated,
  normalizeTextForTranslation,
  isTranslatableText,
  cleanupOrphanedSplitNodes,
  PROCESSED_ATTR,
} from './dom'

describe('extractBlocks', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('should skip pre elements (code blocks)', () => {
    document.body.innerHTML = `
      <div>
        <p>Some text</p>
        <pre class="shiki"><code><span class="line">npm create vite@latest</span></code></pre>
        <p>More text</p>
      </div>
    `
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(2)
    expect(blocks[0].text).toBe('Some text')
    expect(blocks[1].text).toBe('More text')
  })

  it('should extract text from div with form controls as inline', () => {
    document.body.innerHTML = `
      <div class="tabs">
        <input type="radio" name="group" id="tab-1" checked>
        <label for="tab-1">npm</label>
        <input type="radio" name="group" id="tab-2">
        <label for="tab-2">Yarn</label>
        <input type="radio" name="group" id="tab-3">
        <label for="tab-3">pnpm</label>
      </div>
    `
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toContain('npm')
  })

  it('should not translate nav or footer', () => {
    document.body.innerHTML = `
      <nav><a href="/">Home</a></nav>
      <p>Main content</p>
      <footer><p>Copyright 2024</p></footer>
    `
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toBe('Main content')
  })

  it('should extract text from leaf blocks inside containers', () => {
    document.body.innerHTML = `
      <div>
        <h1>Title</h1>
        <p>Paragraph with <strong>bold</strong> text</p>
      </div>
    `
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(2)
    expect(blocks[0].text).toBe('Title')
    expect(blocks[1].text).toBe('Paragraph with bold text')
  })

  it('should treat container div with only inline text as a leaf', () => {
    document.body.innerHTML = `
      <div>Hello world</div>
    `
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toBe('Hello world')
  })

  it('should skip text with no letters (punctuation only)', () => {
    document.body.innerHTML = `
      <div>
        <span>·</span>
        <span>...</span>
        <span>—</span>
        <p>Real text</p>
      </div>
    `
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toBe('Real text')
  })

  it('should skip short ASCII-only text (1-2 chars)', () => {
    document.body.innerHTML = `
      <div>
        <p>R</p>
        <p>OK</p>
        <p>3</p>
        <p>是</p>
        <p>Hello world</p>
      </div>
    `
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(2)
    expect(blocks[0].text).toBe('是')
    expect(blocks[1].text).toBe('Hello world')
  })

  it('should exclude notranslate elements from visible text', () => {
    document.body.innerHTML = `
      <div>
        <a href="#">
          <h3>Learn JavaScript Online</h3>
          <div class="notranslate">
            <span>javascript.com</span>
            <cite>https://www.javascript.com</cite>
          </div>
        </a>
      </div>
    `
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toBe('Learn JavaScript Online')
  })

  it('should ignore empty custom elements when checking block children', () => {
    document.body.innerHTML = `
      <div>
        <a href="#">
          Resetting feed/algorithm <faceplate-perfmark name="first-post-meaningful-paint"></faceplate-perfmark>
        </a>
      </div>
    `
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toBe('Resetting feed/algorithm')
  })

  // npmjs.com wraps README in <div> → <span> → <section> → <article> → <div#readme>
  // The <span> is inline, so hasBlockChild must look through it to find the block content
  // Example: https://www.npmjs.com/package/vista
  it('should walk through inline wrappers containing block content', () => {
    document.body.innerHTML = `
      <div>
        <span>
          <section>
            <article>
              <div>
                <p>First paragraph</p>
                <p>Second paragraph</p>
              </div>
            </article>
          </section>
        </span>
      </div>
    `
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(2)
    expect(blocks[0].text).toBe('First paragraph')
    expect(blocks[1].text).toBe('Second paragraph')
  })

  // Twitter/X wraps @mentions in <div style="display:inline"> inside the tweet text container.
  // hasBlockChild must check computed display to avoid splitting the tweet into fragments.
  // Example: https://x.com/itsstock/status/2048817860261425541
  it('should extract tweet with inline-displayed div children as one block', () => {
    document.body.innerHTML = `
      <div data-testid="tweetText">
        <span>Just migrated to </span>
        <div style="display:inline-flex"><span><a>@heliumbrowser</a></span></div>
        <span> and this works great.</span>
      </div>
    `
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toContain('Just migrated to')
    expect(blocks[0].text).toContain('@heliumbrowser')
    expect(blocks[0].text).toContain('this works great')
  })

  // Live X sets the mention wrapper's display:inline-flex via a CSS *class*
  // (css-175oi2r r-xoduu5), not an inline style attribute. isDisplayInline must
  // consult computed style — tag/inline-style checks alone read the <div> as a
  // block, break the inline run, and fragment the tweet into per-span blocks.
  // Repro: https://x.com/itsstock/status/2048817860261425541
  it('should extract tweet with class-styled inline-flex mention div as one block', () => {
    const style = document.createElement('style')
    style.textContent = '.imp-test-inline-flex { display: inline-flex; }'
    document.head.appendChild(style)
    document.body.innerHTML = `
      <div data-testid="tweetText">
        <span>Just migrated to </span>
        <div class="imp-test-inline-flex"><span><a>@heliumbrowser</a></span></div>
        <span> and this works great.</span>
      </div>
    `
    const blocks = extractBlocks(document.body)
    style.remove()
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toContain('Just migrated to')
    expect(blocks[0].text).toContain('@heliumbrowser')
    expect(blocks[0].text).toContain('this works great')
  })

  // Discord wraps message paragraphs in <span> siblings of <ol> list blocks.
  // The walker must extract inline siblings when their parent has block children.
  // Example: https://discord.com/channels/1371251680787824650/1470342586031145040/1478845063504068638
  it('should extract inline siblings of block elements in mixed content', () => {
    document.body.innerHTML = `
      <div>
        <span>First paragraph of the message.</span>
        <ol><li>List item one</li></ol>
        <span>Second paragraph of the message.</span>
      </div>
    `
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(3)
    expect(blocks[0].text).toBe('First paragraph of the message.')
    expect(blocks[1].text).toBe('List item one')
    expect(blocks[2].text).toBe('Second paragraph of the message.')
  })

  it('should only translate inside include selectors', () => {
    document.body.innerHTML = `
      <div>
        <div class="sidebar"><p>Sidebar content</p></div>
        <div class="main-content"><p>Main content to translate</p></div>
      </div>
    `
    const blocks = extractBlocks(document.body, { includeSelectors: ['.main-content'] })
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toBe('Main content to translate')
  })

  it('should not pull text from a skip-matched descendant up into an ancestor block', () => {
    // Repro: x.com trend metadata. The skip rule targets the inner span,
    // but its parent div was still picked up as a block and slurped the text back in.
    document.body.innerHTML = `
      <div data-testid="trend">
        <div dir="ltr">
          <span dir="ltr">
            <span>21 hours ago · Entertainment · 115K posts</span>
          </span>
        </div>
      </div>
    `
    const blocks = extractBlocks(document.body, {
      skipSelectors: ['[data-testid="trend"] span[dir="ltr"]'],
    })
    expect(blocks).toHaveLength(0)
  })

  it('should skip when a skip-matched ancestor is above the walk root', () => {
    // Repro: YouTube comment engagement bar. When YouTube lazily expands a reply
    // thread, MutationObserver fires extractBlocks(addedNode) where addedNode is
    // already deep inside an existing ytd-comment-engagement-bar. With the old
    // matches()-only check, the walker couldn't see the ancestor skip selector
    // and translated the "Reply" button label.
    document.body.innerHTML = `
      <ytd-comment-engagement-bar>
        <div id="toolbar">
          <div id="reply-button-end">
            <span>Reply</span>
          </div>
        </div>
      </ytd-comment-engagement-bar>
    `
    const replyButton = document.querySelector('#reply-button-end')!
    const blocks = extractBlocks(replyButton, {
      skipSelectors: ['ytd-comment-engagement-bar'],
    })
    expect(blocks).toHaveLength(0)
  })

  it('should apply both include and skip rules together', () => {
    document.body.innerHTML = `
      <div class="post">
        <p>Translate this</p>
        <p class="metadata">Skip this</p>
      </div>
    `
    const blocks = extractBlocks(document.body, {
      includeSelectors: ['.post'],
      skipSelectors: ['.metadata'],
    })
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toBe('Translate this')
  })

  it('old.reddit classic DOM: a.title + .md isolate text slots, chrome stays out', () => {
    // Regression: old.reddit.com (logged-in) serves the classic SSR DOM. The *.reddit.com
    // SDUI include selectors ([slot], [data-testid]) match nothing there; because include is
    // an isolate gate, a non-matching include set suppresses the whole page (nothing translates).
    // old.reddit.com must get its own include scope: the post title anchor (a.title) and the
    // markdown body container (.md). Author/vote/button chrome must stay untranslated.
    document.body.innerHTML = `
      <div class="sitetable linklisting">
        <div class="thing">
          <div class="entry">
            <p class="title">
              <a class="title may-blank" href="#">What's the best language?</a>
            </p>
            <div class="tagline">
              <a class="author">u/foo</a> · <span class="score">123 points</span> · 4 hours ago
            </div>
            <div class="expando">
              <div class="md"><p>Self-post body text.</p></div>
            </div>
          </div>
        </div>
        <div class="comment">
          <div class="entry">
            <div class="md"><p>A comment that should be translated.</p></div>
            <div class="tagline">
              <a class="author">u/bar</a> · <span class="score">5 points</span>
            </div>
          </div>
        </div>
        <div class="side">
          <div class="md"><p>Community description.</p></div>
          <button>Create Post</button>
        </div>
      </div>
    `
    const blocks = extractBlocks(document.body, {
      // New-UI SDUI selectors are inert on classic DOM but stay in the include set (as in rules.txt).
      includeSelectors: [
        '[slot="title"]',
        '[data-testid="post-title-text"]',
        'a.title',
        '.md',
      ],
    })
    const texts = blocks.map((b) => b.text)
    expect(texts).toContain("What's the best language?")
    expect(texts).toContain('Self-post body text.')
    expect(texts).toContain('A comment that should be translated.')
    expect(texts).toContain('Community description.')
    // Chrome must not leak in as translated blocks.
    expect(texts.some((t) => t.includes('123 points'))).toBe(false)
    expect(texts.some((t) => t.includes('u/foo'))).toBe(false)
    expect(texts.some((t) => t.includes('Create Post'))).toBe(false)
  })

  it('should skip editable rich text editors', () => {
    document.body.innerHTML = `
      <div>
        <p>Normal text</p>
        <div class="DraftEditor-root">
          <div contenteditable="true">
            <p>Editable draft content</p>
          </div>
        </div>
      </div>
    `
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toBe('Normal text')
  })

  it('should translate read-only rich text renderers', () => {
    document.body.innerHTML = `
      <div>
        <p>Normal text</p>
        <div class="DraftEditor-root">
          <div>
            <p>Read-only draft content</p>
          </div>
        </div>
      </div>
    `
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(2)
    expect(blocks[0].text).toBe('Normal text')
    expect(blocks[1].text).toBe('Read-only draft content')
  })

  it('should extract loose text nodes interleaved with block and inline siblings', () => {
    // Repro: Apple's app review page — div contains h3 + bare text + b + bare text...
    document.body.innerHTML =
      '<div>' +
      '<h3>Guideline 2.1</h3>' +
      'We need additional information to continue the review.' +
      '<b>Next Steps</b>' +
      'Reply with the following.' +
      '</div>'
    const blocks = extractBlocks(document.body)
    // h3 + one wrapped run for the rest of the inline content
    expect(blocks).toHaveLength(2)
    expect(blocks[0].text).toBe('Guideline 2.1')
    expect(blocks[1].text).toContain('We need additional information')
    expect(blocks[1].text).toContain('Next Steps')
    expect(blocks[1].text).toContain('Reply with the following')
    // The wrapper element should be a synthesized <font> with data-imp-wrap.
    // <font> over <span> because site CSS/JS rarely targets the near-deprecated
    // <font> tag, keeping the wrapper transparent to the host page.
    expect(blocks[1].element.tagName).toBe('FONT')
    expect(blocks[1].element.hasAttribute('data-imp-wrap')).toBe(true)
  })

  it('segments inline runs at <br><br> boundaries (App Store-style email layout)', () => {
    // Repro: App Store Connect rejection emails render as a flat <div> with
    // text/anchor/<b> nodes separated by <br><br> "fake paragraphs". Without
    // segmentation the entire div became one giant translation block whose
    // result was a single run-on paragraph, losing all visual structure.
    document.body.innerHTML =
      '<div>' +
      'Hello,<br><br>' +
      'Thank you for your message.<br><br>' +
      '<b>Issue Description</b><br><br>' +
      'The app metadata includes references that are not relevant.<br><br>' +
      'Best regards,<br>' +
      '</div>'
    const blocks = extractBlocks(document.body)
    expect(blocks.map((b) => b.text)).toEqual([
      'Hello,',
      'Thank you for your message.',
      'Issue Description',
      'The app metadata includes references that are not relevant.',
      'Best regards,',
    ])
    // <b> stays as its own block (single inline element, no wrap)
    const bBlock = blocks.find((b) => b.text === 'Issue Description')!
    expect(bBlock.element.tagName).toBe('B')
    // Trailing single <br> is trimmed off the last segment
    const lastBlock = blocks[blocks.length - 1]
    expect(lastBlock.text).toBe('Best regards,')
  })

  it('keeps a single <br> as a soft line break inside one segment', () => {
    // A solo <br> between text means "soft wrap", not "paragraph break".
    // Both halves stay in the same translation block.
    document.body.innerHTML =
      '<div>' +
      'first part<br>second part<br><br>' +
      'next paragraph' +
      '</div>'
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(2)
    expect(blocks[0].text).toContain('first part')
    expect(blocks[0].text).toContain('second part')
    expect(blocks[1].text).toBe('next paragraph')
  })

  it('treats 3+ consecutive <br> as one paragraph boundary', () => {
    // Pathological author markup: triple <br>. Should still be one separator,
    // not produce empty segments.
    document.body.innerHTML =
      '<div>alpha<br><br><br>beta</div>'
    const blocks = extractBlocks(document.body)
    expect(blocks.map((b) => b.text)).toEqual(['alpha', 'beta'])
  })

  it('should not wrap a single inline element that is already a translation block', () => {
    document.body.innerHTML =
      '<div><h3>Title</h3><b>Subtitle</b></div>'
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(2)
    expect(blocks[0].element.tagName).toBe('H3')
    // <b> alone in its run should not get wrapped
    expect(blocks[1].element.tagName).toBe('B')
  })

  it('should not wrap when container has no block children (existing leaf path)', () => {
    document.body.innerHTML = '<div>Hello world</div>'
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(1)
    expect(blocks[0].element.tagName).toBe('DIV')
    expect(blocks[0].element.hasAttribute('data-imp-wrap')).toBe(false)
  })

  it('does not synthesize a wrap around inline runs that contain a stateful interactive element', () => {
    // Regression: Discord renders message content as a flat list of React
    // components — mention, anchors, spoiler — directly inside the message div.
    // Wrapping the run reparents the spoiler (aria-expanded) into our synthesized
    // span; when the user clicks to reveal, React's reconciliation calls
    // removeChild on a node whose parent has changed and crashes the page.
    document.body.innerHTML = `
      <div id="msg">
        <span class="mention"><span>@everyone</span></span>
        <a href="https://example.com"><span>https://example.com</span></a>
        <span class="spoiler" aria-expanded="false" role="button" tabindex="0">hidden text</span>
      </div>
    `
    const msg = document.getElementById('msg')!
    extractBlocks(document.body)
    // No synthesized wrap should be inserted — the spoiler must remain a direct
    // child of the message div so React's fiber-tree parent matches the DOM.
    expect(msg.querySelector('[data-imp-wrap]')).toBe(null)
    expect(document.querySelector('.spoiler')!.parentElement).toBe(msg)
  })

  it('extracts a Discord-style URL-only message as one block whose text is the URL', () => {
    // The container div holds a single <a> wrapping a <span> with the URL.
    // This is the input shape inject.ts's URL filter relies on — if extractBlocks
    // ever split or trimmed the URL, the noop fast-path would silently miss it.
    document.body.innerHTML =
      '<div id="msg" class="messageContent"><a href="https://ismy.blue/" target="_blank"><span>https://ismy.blue/</span></a></div>'
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toBe('https://ismy.blue/')
    expect(blocks[0].element.id).toBe('msg')
  })

  it('extracts a paragraph containing an inline link as one block including link text', () => {
    // A URL embedded in a sentence must NOT be classified as URL-only: the block
    // text contains the surrounding prose, so isUrlOnly() returns false and the
    // sentence is translated normally.
    document.body.innerHTML =
      '<p>Check out <a href="https://example.com">this site</a> for more info</p>'
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toBe('Check out this site for more info')
    expect(blocks[0].element.tagName).toBe('P')
  })

  it('extracts a paragraph where the link text is the URL itself as one mixed block', () => {
    // Same shape but the anchor's visible text is the URL — still not URL-only
    // because the surrounding sentence is part of the same block.
    document.body.innerHTML =
      '<p>See <a href="https://example.com">https://example.com</a> today</p>'
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toBe('See https://example.com today')
  })

  it('clearTranslations unwraps synthesized wrappers, restoring DOM', () => {
    document.body.innerHTML =
      '<div id="root">' +
      '<h3>Heading</h3>' +
      'loose text' +
      '<b>Bold</b>' +
      ' more text' +
      '</div>'
    const root = document.getElementById('root')!
    const before = root.innerHTML
    extractBlocks(root)
    expect(root.querySelectorAll('[data-imp-wrap]').length).toBe(1)
    clearTranslations(root)
    expect(root.querySelectorAll('[data-imp-wrap]').length).toBe(0)
    expect(root.innerHTML).toBe(before)
  })

  it('should not wrap sibling inline elements that contain block-level content', () => {
    // Repro: npm.com readme structure — outer div has two span siblings,
    // first span contains the entire readme body inside <section>/<h1>/<p>...
    document.body.innerHTML =
      '<div>' +
      '<span>' +
      '<section><h1>Title</h1><p>Paragraph 1</p><p>Paragraph 2</p></section>' +
      '</span>' +
      '<span></span>' +
      '</div>'
    const blocks = extractBlocks(document.body)
    // Should produce 3 separate blocks (h1 + 2x p), NOT one wrapped span
    expect(blocks.map((b) => b.text)).toEqual([
      'Title',
      'Paragraph 1',
      'Paragraph 2',
    ])
    expect(document.querySelectorAll('[data-imp-wrap]').length).toBe(0)
  })

  it('skipSelectors filter content inside synthesized wrappers', () => {
    document.body.innerHTML =
      '<div>' +
      '<h3>Title</h3>' +
      'Visible text ' +
      '<span class="meta">hidden meta</span>' +
      ' more visible text' +
      '</div>'
    const blocks = extractBlocks(document.body, {
      skipSelectors: ['.meta'],
    })
    expect(blocks).toHaveLength(2)
    expect(blocks[0].text).toBe('Title')
    expect(blocks[1].text).not.toContain('hidden meta')
    expect(blocks[1].text).toContain('Visible text')
    expect(blocks[1].text).toContain('more visible text')
  })

  it('walks into open shadow root and extracts text', () => {
    document.body.innerHTML = '<div id="host"></div>'
    const host = document.getElementById('host')!
    const shadow = host.attachShadow({ mode: 'open' })
    shadow.innerHTML = '<p>Shadow paragraph</p><h2>Shadow heading</h2>'
    const blocks = extractBlocks(document.body)
    expect(blocks.map((b) => b.text)).toEqual(['Shadow paragraph', 'Shadow heading'])
  })

  it('walks into nested shadow roots', () => {
    document.body.innerHTML = '<div id="outer"></div>'
    const outer = document.getElementById('outer')!
    const outerShadow = outer.attachShadow({ mode: 'open' })
    outerShadow.innerHTML = '<div id="inner"></div>'
    const inner = outerShadow.getElementById('inner')!
    const innerShadow = inner.attachShadow({ mode: 'open' })
    innerShadow.innerHTML = '<p>Deeply nested text</p>'
    const blocks = extractBlocks(document.body)
    expect(blocks.map((b) => b.text)).toEqual(['Deeply nested text'])
  })

  it('extracts both light children (via slot) and shadow content', () => {
    // Real-world web components project light children through <slot>.
    // Without a slot, light children are unrendered and isHidden filters them.
    document.body.innerHTML = '<div id="host"><p>Light paragraph</p></div>'
    const host = document.getElementById('host')!
    host.attachShadow({ mode: 'open' }).innerHTML =
      '<h2>Shadow heading</h2><slot></slot>'
    const blocks = extractBlocks(document.body)
    const texts = blocks.map((b) => b.text)
    expect(texts).toContain('Light paragraph')
    expect(texts).toContain('Shadow heading')
  })

  it('onShadowRoot callback fires for each shadow root encountered', () => {
    document.body.innerHTML = '<div id="a"></div><div id="b"></div>'
    const a = document.getElementById('a')!
    const b = document.getElementById('b')!
    const aRoot = a.attachShadow({ mode: 'open' })
    const bRoot = b.attachShadow({ mode: 'open' })
    aRoot.innerHTML = '<p>a</p>'
    bRoot.innerHTML = '<p>b</p>'
    const seen: ShadowRoot[] = []
    extractBlocks(document.body, { onShadowRoot: (r) => seen.push(r) })
    expect(seen).toHaveLength(2)
    expect(seen).toContain(aRoot)
    expect(seen).toContain(bRoot)
  })

  it('clearTranslations recurses into shadow roots', () => {
    document.body.innerHTML = '<div id="host"></div>'
    const host = document.getElementById('host')!
    const shadow = host.attachShadow({ mode: 'open' })
    shadow.innerHTML = '<p>Shadow text</p>'
    extractBlocks(document.body)
    // Simulate translation: mark the shadow <p> as translated and add result
    const p = shadow.querySelector('p')!
    p.setAttribute('data-imp-translated', 'true')
    p.setAttribute('data-imp-text', 'Shadow text')
    const result = document.createElement('font')
    result.className = 'imp-translate-result'
    result.textContent = 'Translated'
    p.appendChild(result)

    clearTranslations(document.body)
    expect(p.hasAttribute('data-imp-translated')).toBe(false)
    expect(shadow.querySelector('.imp-translate-result')).toBe(null)
  })

  it('extracts shadow content matching include selector through light-DOM ancestors', () => {
    // Regression: include-mode fast-path used querySelector(), which doesn't pierce
    // shadow boundaries. Light-DOM ancestors of shadow hosts were skipped before
    // walkShadow could run, hiding all shadow content from the include matcher.
    document.body.innerHTML = '<div id="outer"><div id="mid"><div id="host"></div></div></div>'
    const host = document.getElementById('host')!
    const shadow = host.attachShadow({ mode: 'open' })
    shadow.innerHTML = '<p class="target">Shadow target</p><p class="other">Shadow other</p>'
    const blocks = extractBlocks(document.body, { includeSelectors: ['.target'] })
    expect(blocks.map((b) => b.text)).toEqual(['Shadow target'])
  })

  it('include selector matches a shadow host from inside its own shadow root', () => {
    // Regression: closest() doesn't cross shadow boundaries upward.
    // Without closestThroughShadow, include 'my-card' matches the host element
    // itself, but content inside its shadow root would be skipped because
    // closest('my-card') returns null from inside the host's own shadow.
    document.body.innerHTML = '<my-card></my-card>'
    const card = document.body.firstElementChild!
    card.attachShadow({ mode: 'open' }).innerHTML =
      '<div><p>Card title</p><p>Card description</p></div>'
    const blocks = extractBlocks(document.body, { includeSelectors: ['my-card'] })
    const texts = blocks.map((b) => b.text)
    expect(texts).toContain('Card title')
    expect(texts).toContain('Card description')
  })

  it('does not over-extract sibling content when shadow descendants force walker to descend', () => {
    // Regression: hasShadowDescendant lets the walker into a subtree even if
    // that subtree itself isn't inside an include match. tryExtract must still
    // gate on closestThroughShadow include check so unrelated inline content
    // (e.g. a username row + timestamp on Reddit Chat) doesn't leak as a block.
    document.body.innerHTML = `
      <div id="root">
        <div class="header">
          <my-hovercard></my-hovercard>
          <span>Sibling label</span>
        </div>
        <p class="target">Real content</p>
      </div>
    `
    const hovercard = document.querySelector('my-hovercard')!
    hovercard.attachShadow({ mode: 'open' }).innerHTML = '<span>username</span>'
    const blocks = extractBlocks(document.body, { includeSelectors: ['.target'] })
    const texts = blocks.map((b) => b.text)
    expect(texts).toContain('Real content')
    // Sibling header (which contains a shadow host) must NOT be extracted
    expect(texts.some((t) => t.includes('Sibling label'))).toBe(false)
    expect(texts.some((t) => t.includes('username'))).toBe(false)
  })

  it('does not wrap slotted children of a custom element (would break slot distribution)', () => {
    // Regression: walkMixed used to wrap inline-ish sibling children into a
    // <span data-imp-wrap>. For a custom element like <shreddit-post>, that
    // <span> becomes the new direct child, so slot="title" / slot="post-flair"
    // children are no longer direct children of the host and slot distribution
    // breaks (title repositions to the default slot).
    document.body.innerHTML = `
      <style>my-card { display: block; } my-flair, my-loader { display: inline; }</style>
      <my-card>
        <div slot="header"></div>
        <a slot="title">Card title</a>
        <my-flair slot="flair"></my-flair>
        <my-loader></my-loader>
        <div slot="media">media</div>
      </my-card>
    `
    const card = document.querySelector('my-card')!
    const titleA = card.querySelector('a[slot="title"]')!
    const blocks = extractBlocks(document.body)
    const texts = blocks.map((b) => b.text)
    expect(texts).toContain('Card title')
    // The <a slot="title"> must remain a direct child of <my-card>
    expect(titleA.parentElement).toBe(card)
    // No wrapper span should have been inserted as a direct child
    expect(card.querySelector(':scope > [data-imp-wrap]')).toBe(null)
  })

  it('walks shadow even when host element is also a leaf block', () => {
    // A leaf-block tag like <h2> attaching a shadow is unusual but legal
    document.body.innerHTML = '<h2 id="host">light heading</h2>'
    const host = document.getElementById('host')!
    host.attachShadow({ mode: 'open' }).innerHTML = '<span>shadow span</span>'
    const blocks = extractBlocks(document.body)
    const texts = blocks.map((b) => b.text)
    expect(texts).toContain('light heading')
    expect(texts).toContain('shadow span')
  })

  it('should treat span with display:block as a block boundary (React Native for Web)', () => {
    document.body.innerHTML = `
      <div>
        <span style="display:block">First paragraph.</span>
        <span style="display:block">Second paragraph.</span>
        <ul><li>List item</li></ul>
        <span style="display:block">Third paragraph.</span>
      </div>
    `
    const blocks = extractBlocks(document.body)
    expect(blocks.map((b) => b.text)).toEqual([
      'First paragraph.',
      'Second paragraph.',
      'List item',
      'Third paragraph.',
    ])
  })

  it('should extract text from aria-hidden elements', () => {
    document.body.innerHTML = `
      <div>
        <h3 aria-hidden="true">Thread title</h3>
        <p>Message content</p>
      </div>
    `
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(2)
    expect(blocks[0].text).toBe('Thread title')
    expect(blocks[1].text).toBe('Message content')
  })

  it('should skip time elements', () => {
    document.body.innerHTML = `
      <div>
        <p>Some text</p>
        <time datetime="2026-04-26T09:04:31.000Z">6h</time>
      </div>
    `
    const blocks = extractBlocks(document.body)
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toBe('Some text')
  })

  it('extracts and marks blocks from large DOM without errors', () => {
    const blockCount = 500
    const blocks: string[] = []
    for (let i = 0; i < blockCount; i++) {
      blocks.push(`<p>This is paragraph number ${i} with some unique content for testing purposes.</p>`)
    }
    document.body.innerHTML = `
      <h1>Large Page</h1>
      <div id="content">
        ${blocks.join('\n')}
      </div>
    `

    // Full extraction
    const extracted = extractBlocks(document.body)
    expect(extracted.length).toBe(blockCount + 1) // 500 p + 1 h1

    // Each block has text and element
    for (const block of extracted) {
      expect(block.text).toBeTruthy()
      expect(block.element).toBeInstanceOf(HTMLElement)
    }

    // Mark visible blocks and verify PROCESSED_ATTR
    const firstBlock = extracted[0]
    markTranslated(firstBlock.element)
    expect(firstBlock.element.hasAttribute(PROCESSED_ATTR)).toBe(true)

    // Subsequent extraction skips processed elements
    const extractedAfter = extractBlocks(document.body)
    expect(extractedAfter.length).toBe(blockCount) // h1 and first p skipped

    // Clear and verify re-extraction
    clearTranslations(document.body)
    const extractedAfterClear = extractBlocks(document.body)
    expect(extractedAfterClear.length).toBe(blockCount + 1)
  })

  it('should extract block containing an inline include-matching child (tryExtract)', () => {
    document.body.innerHTML = `
      <div>
        <p>Other content</p>
        <h3><a data-testid="title-link">Issue title</a></h3>
      </div>
    `
    const blocks = extractBlocks(document.body, { includeSelectors: ['[data-testid="title-link"]'] })
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toBe('Issue title')
  })

  it('should extract inline run containing an include-matching child (deferWrap)', () => {
    document.body.innerHTML = `
      <div>
        <p>Block child</p>
        Some text <a class="target">linked text</a> more text
      </div>
    `
    const blocks = extractBlocks(document.body, { includeSelectors: ['.target'] })
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toContain('Some text')
    expect(blocks[0].text).toContain('linked text')
    expect(blocks[0].text).toContain('more text')
  })

  it('never reads layout after mutating the DOM (layout-thrash regression guard)', () => {
    // The 1-2s startup stall on Reddit came from extractBlocks interleaving DOM
    // writes (wrapper insertion, onShadowRoot style injection) with layout reads
    // (getComputedStyle / checkVisibility) during the walk — each read after a
    // write forces a full synchronous reflow, ~quadratic on big DOMs.
    //
    // Rather than assert wall-clock time (flaky across machines/CI), we assert
    // the structural invariant that fixes it: the walk is a pure read phase and
    // ALL writes happen afterward. So once any DOM mutation occurs inside an
    // extractBlocks call, no layout read may follow. The old interleaved code
    // trips this on the very first wrapper it inserts; the two-phase code
    // keeps the counter at zero.

    // Fixture that forces both write kinds:
    //  - mixed text+inline runs in plain <div>s -> <font> wrappers (walkMixed)
    //  - custom elements (hyphen tags) -> getComputedStyle in isDisplayInline
    //  - shadow hosts -> onShadowRoot callback (which we make perform a write)
    const root = document.createElement('div')
    for (let i = 0; i < 100; i++) {
      // Mixed block + inline content forces walkMixed to wrap the inline runs
      // (before and after the <p>) into <font> elements — the core write path.
      // (A parent with only inline children is extracted wholesale and never
      // wrapped, so it would not exercise the regression.)
      const section = document.createElement('section')
      section.appendChild(document.createTextNode(`Intro inline ${i} `))
      const span = document.createElement('span')
      span.textContent = 'span bit'
      section.appendChild(span)
      const p = document.createElement('p')
      p.textContent = `Block child paragraph ${i}.`
      section.appendChild(p)
      section.appendChild(document.createTextNode(' Tail inline '))
      const em = document.createElement('em')
      em.textContent = 'emphasis'
      section.appendChild(em)
      section.appendChild(document.createTextNode(' text.'))
      root.appendChild(section)
      if (i % 20 === 0) {
        const widget = document.createElement('my-widget')
        widget.textContent = `Widget body ${i}`
        root.appendChild(widget)
        const hostDiv = document.createElement('div')
        root.appendChild(hostDiv)
        hostDiv.attachShadow({ mode: 'open' }).innerHTML = `<p>Shadow para ${i}</p>`
      }
    }
    document.body.appendChild(root)

    let mutated = false
    let readsAfterMutation = 0
    const realGetComputedStyle = window.getComputedStyle
    const realCheckVisibility = Element.prototype.checkVisibility
    const realGetBoundingClientRect = Element.prototype.getBoundingClientRect
    // insertBefore/appendChild live on Node.prototype, not Element.prototype —
    // patching Node also catches ShadowRoot writes (e.g. onShadowRoot styles).
    const realInsertBefore = Node.prototype.insertBefore
    const realAppendChild = Node.prototype.appendChild

    window.getComputedStyle = function (this: Window, ...args: unknown[]) {
      if (mutated) readsAfterMutation++
      return (realGetComputedStyle as Function).apply(window, args)
    } as typeof window.getComputedStyle
    Element.prototype.checkVisibility = function (this: Element, ...args: unknown[]) {
      if (mutated) readsAfterMutation++
      return (realCheckVisibility as Function).apply(this, args)
    } as typeof Element.prototype.checkVisibility
    Element.prototype.getBoundingClientRect = function (this: Element, ...args: unknown[]) {
      if (mutated) readsAfterMutation++
      return (realGetBoundingClientRect as Function).apply(this, args)
    } as typeof Element.prototype.getBoundingClientRect
    Node.prototype.insertBefore = function (this: Node, ...args: unknown[]) {
      mutated = true
      return (realInsertBefore as Function).apply(this, args)
    } as typeof Node.prototype.insertBefore
    Node.prototype.appendChild = function (this: Node, ...args: unknown[]) {
      mutated = true
      return (realAppendChild as Function).apply(this, args)
    } as typeof Node.prototype.appendChild

    let blockCount = 0
    try {
      const blocks = extractBlocks(root, {
        // A representative write in the shadow path (mirrors ensureShadowStyles).
        onShadowRoot: (r) => r.appendChild(document.createElement('style')),
      })
      blockCount = blocks.length
    } finally {
      window.getComputedStyle = realGetComputedStyle
      Element.prototype.checkVisibility = realCheckVisibility
      Element.prototype.getBoundingClientRect = realGetBoundingClientRect
      Node.prototype.insertBefore = realInsertBefore
      Node.prototype.appendChild = realAppendChild
      root.remove()
    }

    // Sanity: the fixture really exercised the wrapper + read paths.
    expect(blockCount).toBeGreaterThan(100)
    // The invariant: zero layout reads after the first write.
    expect(readsAfterMutation).toBe(0)
  })

  // Regression: shadcn/ui "On This Page" sidebar renders <a> links inside a
  // flex-col container. Flex layout blockifies children (computed display
  // becomes "block"), but isDisplayInline short-circuited on INLINE_TAGS and
  // returned true without checking computed style. All links merged into one
  // giant translation block, destroying the outline structure.
  it('treats inline-tag children of flex-col container as separate blocks', () => {
    const style = document.createElement('style')
    style.textContent = '.imp-test-flex-col { display: flex; flex-direction: column; gap: 4px; }'
    document.head.appendChild(style)
    document.body.innerHTML = `
      <div class="imp-test-flex-col">
        <p>On This Page</p>
        <a href="#one">First section</a>
        <a href="#two">Second section</a>
        <a href="#three">Third section</a>
      </div>
    `
    const blocks = extractBlocks(document.body)
    style.remove()
    expect(blocks.map((b) => b.text)).toEqual([
      'On This Page',
      'First section',
      'Second section',
      'Third section',
    ])
    expect(document.querySelector('[data-imp-wrap]')).toBe(null)
  })

  // Regression: shadcn/ui "Deploy to Vercel" card uses an absolutely-positioned
  // <a> overlay with a sr-only <span> (1×1px, clip:rect(0,0,0,0)). The old
  // isHidden early-returned on checkVisibility() which returns true for sr-only
  // elements, so the dimension check (offsetWidth <= 1) was never reached.
  // The translated sr-only text appeared visually above the real content.
  it('skips sr-only (screen-reader-only) text inside elements', () => {
    const style = document.createElement('style')
    style.textContent = `.imp-test-sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
      border-width: 0;
    }`
    document.head.appendChild(style)
    document.body.innerHTML = `
      <div style="position:relative;width:300px;height:200px">
        <p>Visible card content</p>
        <a href="/deploy" style="position:absolute;inset:0">
          <span class="imp-test-sr-only">Deploy to Vercel</span>
        </a>
      </div>
    `
    const blocks = extractBlocks(document.body)
    style.remove()
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toBe('Visible card content')
  })

  // x.com long-form posts: one flat pre-wrap element, paragraphs as literal
  // \n\n inside inline span text, no <p>/<br> structure at all.
  describe('pre-wrap blank-line segmentation', () => {
    it('splits pre-wrap text on blank lines into separate blocks', () => {
      const div = document.createElement('div')
      div.style.whiteSpace = 'pre-wrap'
      div.textContent =
        'First paragraph of the long post.\n\nSecond paragraph of the long post.'
      document.body.appendChild(div)
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => b.text)).toEqual([
        'First paragraph of the long post.',
        'Second paragraph of the long post.',
      ])
    })

    it('keeps single newlines (soft line breaks) in one block', () => {
      const div = document.createElement('div')
      div.style.whiteSpace = 'pre-wrap'
      div.textContent = 'Line one continues here.\nLine two of the same block.'
      document.body.appendChild(div)
      const blocks = extractBlocks(document.body)
      expect(blocks).toHaveLength(1)
      expect(blocks[0].text).toContain('Line one continues here.')
      expect(blocks[0].text).toContain('Line two of the same block.')
    })

    it('ignores blank lines when white-space does not preserve them', () => {
      const div = document.createElement('div')
      div.textContent = 'First collapsed paragraph.\n\nSecond collapsed paragraph.'
      document.body.appendChild(div)
      const blocks = extractBlocks(document.body)
      expect(blocks).toHaveLength(1)
    })

    it('splits nested spans crossing paragraph boundaries', () => {
      const div = document.createElement('div')
      div.style.whiteSpace = 'pre-wrap'
      div.innerHTML =
        '<span><span class="hl">Heading paragraph of the post.</span><span>\n\nMiddle paragraph of the post.\n\nTail start of paragraph </span></span><a href="https://example.com/a">example.com/a</a><span> and tail end here.\n\nClosing paragraph of the post.</span>'
      document.body.appendChild(div)
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => b.text)).toEqual([
        'Heading paragraph of the post.',
        'Middle paragraph of the post.',
        'Tail start of paragraph example.com/a and tail end here.',
        'Closing paragraph of the post.',
      ])
      // Rendering must be unchanged: the separators stay in the DOM.
      expect(div.textContent).toContain('post.\n\nMiddle')
    })

    // WhatsApp Web: each paragraph is its own <span> ending in "\n", and the
    // blank line between paragraphs is a separate <span>\n</span>. No text
    // node holds "\n\n", so the blank line only exists across elements.
    it('splits when the blank line straddles sibling spans (WhatsApp)', () => {
      const div = document.createElement('div')
      div.style.whiteSpace = 'pre-wrap'
      div.innerHTML =
        '<span>Hello everyone, we are doing an activity <img alt="🥰">\n</span>' +
        '<span>\n</span>' +
        '<span>Around 10 am we go together to the spa.\n</span>' +
        '<span>\n</span>' +
        '<span>The vibe is chill and relaxing.\n</span>' +
        '<span>We need this after hours of training.\n</span>' +
        '<span>\n</span>' +
        '<span>Join us on Friday after morning class.</span>'
      document.body.appendChild(div)
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => b.text.trim())).toEqual([
        'Hello everyone, we are doing an activity',
        'Around 10 am we go together to the spa.',
        'The vibe is chill and relaxing.\nWe need this after hours of training.',
        'Join us on Friday after morning class.',
      ])
    })

    // The real WhatsApp Web DOM (2026-11): the paragraphs are not inline —
    // each is a <span> with display:block inside an inline pre-wrap <span>.
    // Judged by tag name the message looked like one leaf block, so the whole
    // message was extracted and its translation appended once at the end.
    it('splits display:block paragraph spans inside an inline span (WhatsApp)', () => {
      const style = document.createElement('style')
      style.textContent = '.wa-p { display: block; }'
      document.head.appendChild(style)
      const div = document.createElement('div')
      div.className = 'copyable-text'
      div.innerHTML =
        '<span data-testid="selectable-text" dir="ltr" style="white-space: pre-wrap">' +
        '<span class="wa-p">Today is Thursday which means tomorrow is Friday <img alt="😍">\n</span>' +
        '<span class="wa-p">\n</span>' +
        '<span class="wa-p">Friday is spa day for the gym.\n</span>' +
        '<span class="wa-p">\n</span>' +
        '<span class="wa-p">The vibe is chill and relaxing.\n</span>' +
        '<span class="wa-p">450 baht entrance fee.\n</span>' +
        '<span class="wa-p">\n</span>' +
        '<span class="wa-p">It is a walking distance from the gym.</span>' +
        '</span>'
      document.body.appendChild(div)
      const blocks = extractBlocks(document.body)
      style.remove()
      expect(blocks.map((b) => b.text.trim())).toEqual([
        'Today is Thursday which means tomorrow is Friday',
        'Friday is spa day for the gym.',
        'The vibe is chill and relaxing.',
        '450 baht entrance fee.',
        'It is a walking distance from the gym.',
      ])
    })

    // WhatsApp's truncated message footer: "… Read more" is a space, a
    // div[role=button] and a span, siblings of the message text. Wrapping the
    // run in a <font> moved React's button; clicking Read more then made
    // React removeChild it from the old parent, which threw and unmounted the
    // whole message. Excluded nodes must never be reparented.
    it('never wraps (reparents) a node matched by an exclude rule', () => {
      // As in WhatsApp, the message body is an inline span whose paragraphs
      // are display:block, so the container is walked as mixed content and
      // the footer nodes form their own inline run.
      const div = document.createElement('div')
      div.innerHTML =
        '<span style="white-space: pre-wrap"><span style="display: block">Message text that will be translated.</span></span> ' +
        '<div role="button" style="display: inline-block">Read more</div>' +
        '<span>to see the rest of the message.</span>'
      document.body.appendChild(div)
      const button = div.querySelector('[role="button"]')!
      extractBlocks(document.body, { skipSelectors: ['[role="button"]'] })
      expect(button.parentElement).toBe(div)
      expect(div.querySelector('[data-imp-wrap] [role="button"]')).toBeNull()
    })

    it('keeps an inline-flex/inline-block span inside a sentence in one block', () => {
      const div = document.createElement('div')
      div.innerHTML =
        '<span>Click the <span style="display: inline-flex">Save</span> button to keep your changes.</span>'
      document.body.appendChild(div)
      const blocks = extractBlocks(document.body)
      expect(blocks).toHaveLength(1)
    })

    it('does not treat display:block images as paragraph breaks', () => {
      const div = document.createElement('div')
      div.innerHTML =
        '<span>Sentence before the icon <img style="display: block" alt=""> and after it.</span>'
      document.body.appendChild(div)
      const blocks = extractBlocks(document.body)
      expect(blocks).toHaveLength(1)
    })

    it('splits when the blank line is split across adjacent span edges', () => {
      const div = document.createElement('div')
      div.style.whiteSpace = 'pre-wrap'
      div.innerHTML =
        '<span>First paragraph across spans.\n</span><span>\nSecond paragraph across spans.</span>'
      document.body.appendChild(div)
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => b.text.trim())).toEqual([
        'First paragraph across spans.',
        'Second paragraph across spans.',
      ])
    })

    it('does not treat an image-only span as a paragraph separator', () => {
      const div = document.createElement('div')
      div.style.whiteSpace = 'pre-wrap'
      div.innerHTML =
        '<span>Line one of a message.\n</span><span><img alt="x"></span><span>\nLine two of a message.</span>'
      document.body.appendChild(div)
      const blocks = extractBlocks(document.body)
      expect(blocks).toHaveLength(1)
    })

    it('does not split inside excluded (translate="no") children', () => {
      const div = document.createElement('div')
      div.style.whiteSpace = 'pre-wrap'
      div.innerHTML =
        'Visible text of the block. <span translate="no">code\n\nsample</span>'
      document.body.appendChild(div)
      const blocks = extractBlocks(document.body)
      expect(blocks).toHaveLength(1)
      expect(blocks[0].text).toBe('Visible text of the block.')
    })

    it('x.com "Show more": re-split drops the stale clone, keeps the lead result, and yields the new paragraphs', () => {
      // Collapsed tweet: ONE span whose text already contains a blank line
      // (React owns this span and its single text node).
      const div = document.createElement('div')
      div.style.whiteSpace = 'pre-wrap'
      div.innerHTML =
        '<span>Opening paragraph of the tweet text.\n\nCollapsed tail paragraph that gets cut https://t.co/abc</span>'
      document.body.appendChild(div)
      const span = div.querySelector('span')! as HTMLElement
      const reactTextNode = span.firstChild as Text

      const initial = extractBlocks(document.body)
      expect(initial.map((b) => b.text)).toEqual([
        'Opening paragraph of the tweet text.',
        'Collapsed tail paragraph that gets cut https://t.co/abc',
      ])
      expect(initial[0].element).toBe(span)
      const staleClone = initial[1].element
      expect(staleClone).not.toBe(span)
      // Simulate translation of both.
      for (const b of initial) {
        markTranslated(b.element)
        b.element.setAttribute('data-imp-text', b.text)
      }
      const br = document.createElement('br')
      br.className = 'imp-translate-br'
      const result = document.createElement('font')
      result.className = 'imp-translate-result'
      result.textContent = '推文开头段落。'
      span.append(br, result)

      // "Show more": React swaps ITS text node's value for the full post. It
      // knows nothing about our clone, which now duplicates the tail.
      reactTextNode.nodeValue =
        'Opening paragraph of the tweet text.\n\nCollapsed tail paragraph that gets cut short but continues here.\n\nThird paragraph revealed on expand.'

      // Click-triggered rescan.
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => b.text)).toEqual([
        'Collapsed tail paragraph that gets cut short but continues here.',
        'Third paragraph revealed on expand.',
      ])
      // New clones do not inherit our translation state.
      for (const b of blocks) {
        expect(b.element.hasAttribute('data-imp-translated')).toBe(false)
        expect(b.element.hasAttribute('data-imp-text')).toBe(false)
      }
      // The lead keeps its own text, mark and result element.
      expect(span.hasAttribute('data-imp-translated')).toBe(true)
      expect(span.querySelector('.imp-translate-result')).toBe(result)
      expect(span.textContent).toContain('Opening paragraph of the tweet text.')
      expect(span.textContent).not.toContain('Collapsed tail')
      // The stale clone from the collapsed render is gone — no duplicated text.
      expect(staleClone.isConnected).toBe(false)
      expect(div.textContent).not.toContain('https://t.co/abc')
      expect(div.textContent!.match(/Collapsed tail/g)).toHaveLength(1)
      // Rendered order: lead, blank line, tail, blank line, third.
      expect(div.textContent).toMatch(/Opening paragraph[^]*\n\n[^]*Collapsed tail[^]*\n\n[^]*Third paragraph/)
    })

    it('is idempotent across re-scans once blocks are marked', () => {
      const div = document.createElement('div')
      div.style.whiteSpace = 'pre-wrap'
      div.innerHTML =
        '<span><span>Alpha paragraph text.\n\nBeta paragraph text.</span></span>'
      document.body.appendChild(div)
      const blocks = extractBlocks(document.body)
      expect(blocks).toHaveLength(2)
      for (const b of blocks) markTranslated(b.element)
      const again = extractBlocks(document.body)
      expect(again).toHaveLength(0)
    })
  })

  // Two shapes where several controls ended up merged into one translation
  // block. Both are AO3, but neither rule is position-specific: the decision is
  // made on computed display only, so a header or a role="navigation" wrapper
  // gets exactly the same treatment as body content.
  describe('inline-item lists and block-ish inline runs (AO3)', () => {
    // AO3's work action bar: <ul class="work navigation actions"> with
    // li { display: inline-block }. The <li>s see no block children, so the
    // inline-run path wrapped [Entire Work, Next Chapter] and [Comments, Share]
    // into two <font> wrappers — one translation stacked over two buttons.
    it('splits an inline-block li action bar into one block per button', () => {
      const style = document.createElement('style')
      style.textContent = '.imp-test-actions li { display: inline-block; }'
      document.head.appendChild(style)
      document.body.innerHTML = `
        <ul class="work navigation actions imp-test-actions">
          <li class="entire"><a href="#">Entire Work</a></li>
          <li class="next"><a href="#">Next Chapter</a></li>
          <li class="comments"><a href="#">Comments</a></li>
          <li class="share"><a href="#" aria-expanded="false">Share</a>
            <ul style="display:none"><li><a href="#">Tweet</a></li></ul>
          </li>
        </ul>
      `
      const blocks = extractBlocks(document.body)
      style.remove()
      // The <li> holding the hidden dropdown has a block child, so the walk
      // descends into it and the anchor becomes the block; the dropdown's own
      // items are hidden and produce nothing.
      expect(blocks.map((b) => [b.element.tagName, b.text])).toEqual([
        ['LI', 'Entire Work'],
        ['LI', 'Next Chapter'],
        ['LI', 'Comments'],
        ['A', 'Share'],
      ])
      expect(document.querySelector('font[data-imp-wrap]')).toBe(null)
    })

    // AO3 tag list: <ul class="commas"> with li { display: inline } — the commas
    // between tags are ::after content, so the list has no block children and
    // the leaf path sent the whole thing as one unseparated run
    // ("Self-InsertCYOATelekinesis").
    it('splits an inline li tag list into one block per tag', () => {
      const style = document.createElement('style')
      style.textContent =
        '.imp-test-commas li { display: inline; }\n' +
        '.imp-test-commas li::after { content: ","; }'
      document.head.appendChild(style)
      document.body.innerHTML = `
        <h2>Tags</h2>
        <ul class="commas imp-test-commas">
          <li><a href="#">Self-Insert</a></li>
          <li><a href="#">CYOA</a></li>
          <li><a href="#">Telekenesis</a></li>
        </ul>
      `
      const blocks = extractBlocks(document.body)
      style.remove()
      expect(blocks.map((b) => [b.element.tagName, b.text])).toEqual([
        ['H2', 'Tags'],
        ['LI', 'Self-Insert'],
        ['LI', 'CYOA'],
        ['LI', 'Telekenesis'],
      ])
      expect(document.querySelector('font[data-imp-wrap]')).toBe(null)
    })

    // Guardrail on the run-splitting rule: loose text between the elements means
    // the run reads as one phrase, and that text is never walked on its own —
    // splitting the elements would drop it from translation forever.
    it('does not split a block-ish inline run that contains loose text', () => {
      document.body.innerHTML =
        '<div><p>Intro</p><li style="display:inline">Alpha</li> stray label <li style="display:inline">Beta</li></div>'
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => b.text)).toEqual(['Intro', 'Alpha stray label Beta'])
      expect(blocks[1].text).toContain('stray label')
      expect(blocks[1].element.tagName).toBe('FONT')
      expect(blocks[1].element.hasAttribute('data-imp-wrap')).toBe(true)
    })

    it('does not split an inline-item list with a single item', () => {
      const style = document.createElement('style')
      style.textContent = '.imp-test-single li { display: inline; }'
      document.head.appendChild(style)
      document.body.innerHTML =
        '<ul class="commas imp-test-single"><li><a href="#">Only tag</a></li></ul>'
      const blocks = extractBlocks(document.body)
      style.remove()
      expect(blocks.map((b) => [b.element.tagName, b.text])).toEqual([['UL', 'Only tag']])
    })

    // No chrome exception: the split is driven by computed display, so the same
    // list splits inside <header> / role="navigation". <nav> keeps its existing
    // SKIP_CONTAINERS treatment.
    it('splits inline-item lists inside header and role="navigation", but nav is still skipped', () => {
      const style = document.createElement('style')
      style.textContent = '.imp-test-chrome li { display: inline; }'
      document.head.appendChild(style)
      const list = `
        <ul class="commas imp-test-chrome">
          <li><a href="#">Self-Insert</a></li>
          <li><a href="#">CYOA</a></li>
        </ul>
      `
      document.body.innerHTML = `<header>${list}</header><div role="navigation">${list}</div><p>Body text</p>`
      const blocks = extractBlocks(document.body)
      document.body.innerHTML = `<nav>${list}</nav><p>Body text</p>`
      const navBlocks = extractBlocks(document.body)
      style.remove()
      expect(blocks.map((b) => b.text)).toEqual([
        'Self-Insert',
        'CYOA',
        'Self-Insert',
        'CYOA',
        'Body text',
      ])
      expect(navBlocks.map((b) => b.text)).toEqual(['Body text'])
    })

    // Over-splitting guard: a run made only of inline tags is one sentence and
    // must stay one block (the split rule needs block-ish element tags).
    it('still merges a run made only of inline-tag elements', () => {
      document.body.innerHTML =
        '<div><span>Just migrated to </span><a>@helium</a><span> and this works great.</span></div>'
      const blocks = extractBlocks(document.body)
      expect(blocks).toHaveLength(1)
      expect(blocks[0].text).toBe('Just migrated to @helium and this works great.')
      expect(document.querySelector('font[data-imp-wrap]')).toBe(null)
    })

    // Regression: a normal list (li computing to display:list-item) is already
    // per-item through the mixed-container path and must not change.
    it('keeps one block per li for a default list-item ul', () => {
      document.body.innerHTML = `
        <ul class="commas">
          <li><a href="#">Self-Insert</a></li>
          <li><a href="#">CYOA</a></li>
        </ul>
      `
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => [b.element.tagName, b.text])).toEqual([
        ['LI', 'Self-Insert'],
        ['LI', 'CYOA'],
      ])
      expect(document.querySelector('font[data-imp-wrap]')).toBe(null)
    })
  })

  // AO3's Collections field has no list markup at all: one <dd> whose children
  // are <a> elements and the literal ", " text between them. But the shape is
  // a list of names, not prose — splitting is driven by the punctuation
  // separators, so the guards below are what separate it from links that are
  // embedded in a sentence.
  describe('inline link runs (AO3 collections)', () => {
    it('splits a punctuation-separated link run into one block per link', () => {
      document.body.innerHTML = `
        <dl>
          <dt>Collections:</dt>
          <dd class="collections"><a href="/collections/1">Lyrane's treasure trove</a>, <a href="/collections/2">Things to fuel my escapism.</a>, <a href="/collections/3">read again</a></dd>
        </dl>
      `
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => [b.element.tagName, b.text])).toEqual([
        ['DT', 'Collections:'],
        ['A', "Lyrane's treasure trove"],
        ['A', 'Things to fuel my escapism.'],
        ['A', 'read again'],
      ])
      expect(document.querySelector('font[data-imp-wrap]')).toBe(null)
    })

    it('does not split a link run with fewer than three links', () => {
      document.body.innerHTML =
        '<dd class="collections"><a href="#">First collection</a>, <a href="#">Second collection</a></dd>'
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => [b.element.tagName, b.text])).toEqual([
        ['DD', 'First collection, Second collection'],
      ])
    })

    // A word anywhere outside the links means they belong to one sentence, and
    // that word is never walked on its own — splitting would drop it.
    it('does not split a link run whose separators contain words', () => {
      document.body.innerHTML =
        '<p><a href="#">Alpha docs</a>, or <a href="#">Beta docs</a>, <a href="#">Gamma docs</a></p>'
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => b.text)).toEqual(['Alpha docs, or Beta docs, Gamma docs'])
    })

    // Single-character links joined by " · " (an A–Z index): splitting would
    // turn each letter into its own block, and ASCII_SHORT_RE drops those, so
    // the whole index would silently stop being translated.
    it('does not split a link run whose links carry little of the text', () => {
      document.body.innerHTML =
        '<p><a href="#">A</a> · <a href="#">B</a> · <a href="#">C</a> · <a href="#">D</a></p>'
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => b.text)).toEqual(['A · B · C · D'])
    })

    // GitHub's commit title in the file list: "chore: update @extport packages
    // to latest" — the gaps are whitespace only, so the links continue one
    // sentence and must stay one block.
    it('does not split adjacent links separated by whitespace only', () => {
      document.body.innerHTML =
        '<div class="react-directory-commit-message"><a href="#">chore: update</a> <a href="#">packages to latest</a> <a href="#">untrack the config</a></div>'
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => b.text)).toEqual([
        'chore: update packages to latest untrack the config',
      ])
    })

    it('keeps a paragraph with inline links as one block', () => {
      document.body.innerHTML =
        '<p>Read <a href="#">the docs</a>, <a href="#">the guide</a> and <a href="#">the FAQ</a> before you start.</p>'
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => b.text)).toEqual([
        'Read the docs, the guide and the FAQ before you start.',
      ])
    })
  })

  // Rows of inline-block controls are toolbars, not sentences. The row element
  // itself has no block child (inline-block reads as inline), so nothing else in
  // the walk separates the controls — see isInlineBlockRow in lib/dom.ts.
  describe('inline-block rows (toolbars)', () => {
    // FanFiction.net's chapter nav, verbatim in shape: two buttons around a
    // <select>, all three computing to display:inline-block. Before the rule the
    // whole row was one "< Prev  Next >" block.
    it('splits a FanFiction.net chapter nav into one block per button', () => {
      document.body.innerHTML = `
        <p>Chapter text</p>
        <span style="float:right; "><button class="btn">&lt; Prev</button> <select id="chap_select"><option>1. One</option></select> <button class="btn">Next &gt;</button></span>
      `
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => [b.element.tagName, b.text])).toEqual([
        ['P', 'Chapter text'],
        ['BUTTON', '< Prev'],
        ['BUTTON', 'Next >'],
      ])
      // The <select> is skipped, so the run is cut at it — no <font> wrapper.
      expect(document.querySelector('font[data-imp-wrap]')).toBe(null)
    })

    // The counter-example the split rule must not break: text between the
    // controls makes the run one phrase, and that text is never walked on its
    // own, so splitting would drop "to keep, or" from translation forever.
    it('keeps buttons embedded in a sentence as one block', () => {
      document.body.innerHTML =
        '<div><button>Save</button> to keep, or <button>Cancel</button> to discard.</div>'
      const blocks = extractBlocks(document.body)
      expect(blocks).toHaveLength(1)
      expect(blocks[0].text).toBe('Save to keep, or Cancel to discard.')
      expect(blocks[0].text).toContain('to keep, or')
    })

    it('keeps a button inside a p as part of the paragraph', () => {
      document.body.innerHTML = '<p>Click <button>here</button> to continue</p>'
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => [b.element.tagName, b.text])).toEqual([
        ['P', 'Click here to continue'],
      ])
    })

    it('does not split a row with a single control', () => {
      document.body.innerHTML = '<div><button>Only</button></div>'
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => [b.element.tagName, b.text])).toEqual([['DIV', 'Only']])
    })

    // Known limitation, recorded not fixed: <p> is a leaf block, and the rule is
    // checked after the leaf path, so a control row inside a leaf block still
    // merges (and loses the boundary between the two labels).
    it('still merges a control row inside a leaf block (known limitation)', () => {
      document.body.innerHTML = '<p><button>Prev</button><button>Next</button></p>'
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => [b.element.tagName, b.text])).toEqual([['P', 'PrevNext']])
    })
  })
})

describe('extractBlocks with noStructuralWrites', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  function childListRecords(fn: () => void): MutationRecord[] {
    const obs = new MutationObserver(() => {})
    obs.observe(document.body, { childList: true, subtree: true, characterData: true })
    fn()
    const records = obs.takeRecords()
    obs.disconnect()
    return records
  }

  it('reports mixed-container inline runs as virtual blocks instead of wrapping them', () => {
    document.body.innerHTML =
      '<div id="c">Intro <em>text</em> here <a href="#">link</a> tail<p>Para graph</p>Second <b>run</b> after</div>'
    const c = document.getElementById('c')!
    const before = Array.from(c.childNodes)
    let blocks: ReturnType<typeof extractBlocks> = []
    const records = childListRecords(() => {
      blocks = extractBlocks(document.body, { noStructuralWrites: true })
    })
    expect(records).toEqual([])
    expect(document.querySelector('[data-imp-wrap]')).toBeNull()
    expect(Array.from(c.childNodes)).toEqual(before)

    expect(blocks.map((b) => b.text)).toEqual([
      'Intro text here link tail',
      'Para graph',
      'Second run after',
    ])
    const [first, para, second] = blocks
    expect(first.element).toBe(c)
    expect(first.nodes).toEqual(before.slice(0, 5))
    expect(para.element).toBe(c.querySelector('p'))
    expect(para.nodes).toBeUndefined()
    expect(second.element).toBe(c)
    expect(second.nodes).toEqual(before.slice(6))
  })

  it('still uses a single-element run as an element block', () => {
    document.body.innerHTML = '<div><span>Lonely span text</span><p>Paragraph</p></div>'
    const blocks = extractBlocks(document.body, { noStructuralWrites: true })
    expect(blocks.map((b) => [b.element.tagName, b.text, b.nodes])).toEqual([
      ['SPAN', 'Lonely span text', undefined],
      ['P', 'Paragraph', undefined],
    ])
  })

  it('skips runs the caller reports as processed', () => {
    document.body.innerHTML = '<div>Intro <em>text</em> here<p>Para graph</p>Tail <b>run</b></div>'
    const first = extractBlocks(document.body, { noStructuralWrites: true })
    const done = new Set<Node>([first[0].nodes![0]])
    const again = extractBlocks(document.body, {
      noStructuralWrites: true,
      isRunProcessed: (nodes) => nodes.some((n) => done.has(n)),
    })
    expect(again.map((b) => b.text)).toEqual(['Para graph', 'Tail run'])
  })

  it('ignores our own inserted results between runs', () => {
    document.body.innerHTML = '<div>Intro <em>text</em> here<p>Para graph</p></div>'
    const div = document.querySelector('div')!
    const [run] = extractBlocks(document.body, { noStructuralWrites: true })
    const font = document.createElement('font')
    font.className = 'imp-translate-result'
    font.textContent = 'translated'
    div.insertBefore(font, run.nodes![run.nodes!.length - 1].nextSibling)
    const again = extractBlocks(document.body, { noStructuralWrites: true })
    expect(again[0].nodes).toEqual(run.nodes)
    expect(again[0].text).toBe('Intro text here')
  })

  it('does not split pre-wrap blocks on blank lines', () => {
    document.body.innerHTML =
      '<div style="white-space: pre-wrap"><span>First paragraph of the post.\n\nSecond </span><a href="#">link</a><span> paragraph.\n\nThird paragraph.</span></div>' +
      '<p style="white-space: pre-wrap">One paragraph.\n\nAnother paragraph.</p>'
    const div = document.querySelector('div')!
    const p = document.querySelector('p')!
    const divHtml = div.innerHTML
    const pText = p.firstChild
    let blocks: ReturnType<typeof extractBlocks> = []
    const records = childListRecords(() => {
      blocks = extractBlocks(document.body, { noStructuralWrites: true })
    })
    expect(records).toEqual([])
    expect(div.innerHTML).toBe(divHtml)
    expect(p.childNodes.length).toBe(1)
    expect(p.firstChild).toBe(pText)
    expect(blocks).toHaveLength(2)
    expect(blocks[0].element).toBe(div)
    expect(blocks[0].text).toBe(
      'First paragraph of the post.\n\nSecond link paragraph.\n\nThird paragraph.',
    )
    expect(blocks[1].element).toBe(p)
    expect(blocks[1].text).toBe('One paragraph.\n\nAnother paragraph.')
  })

  it('splits fake <br><br> paragraphs into separate virtual blocks without writes', () => {
    document.body.innerHTML =
      '<div>First <b>para</b> here<br><br>Second <i>para</i> here<p>Block child</p></div>'
    let blocks: ReturnType<typeof extractBlocks> = []
    const records = childListRecords(() => {
      blocks = extractBlocks(document.body, { noStructuralWrites: true })
    })
    expect(records).toEqual([])
    expect(blocks.map((b) => [b.text, !!b.nodes])).toEqual([
      ['First para here', true],
      ['Second para here', true],
      ['Block child', false],
    ])
  })
})

describe('extractBlocks with translateChrome', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  const chromeHtml = `
    <nav>
      <ul>
        <li>Main page</li>
        <li><a href="#">Talk</a></li>
      </ul>
      <a href="#">Log in</a>
      <button>Save</button>
    </nav>
    <p>Main content</p>
    <footer><p>Copyright notice</p><button>Read</button></footer>
  `

  it('skips nav and footer by default', () => {
    document.body.innerHTML = chromeHtml
    expect(extractBlocks(document.body).map((b) => b.text)).toEqual(['Main content'])
    expect(
      extractBlocks(document.body, { noStructuralWrites: true }).map((b) => b.text),
    ).toEqual(['Main content'])
  })

  it('collects li, a and button inside nav and footer', () => {
    document.body.innerHTML = chromeHtml
    const blocks = extractBlocks(document.body, { noStructuralWrites: true, translateChrome: true })
    expect(blocks.map((b) => [b.element.tagName, b.text, b.nodes])).toEqual([
      ['LI', 'Main page', undefined],
      ['LI', 'Talk', undefined],
      ['A', 'Log in', undefined],
      ['BUTTON', 'Save', undefined],
      ['P', 'Main content', undefined],
      ['P', 'Copyright notice', undefined],
      ['BUTTON', 'Read', undefined],
    ])
  })

  it('collects a nav whose only content is inline as one block', () => {
    document.body.innerHTML = '<nav><a href="/">Home</a></nav><p>Main content</p>'
    const blocks = extractBlocks(document.body, { translateChrome: true })
    expect(blocks.map((b) => [b.element.tagName, b.text])).toEqual([
      ['NAV', 'Home'],
      ['P', 'Main content'],
    ])
  })

  it('still skips 1-2 char ASCII and letterless labels', () => {
    document.body.innerHTML = '<nav><button>OK</button><button>42</button><button>»</button><button>Menu</button></nav>'
    const blocks = extractBlocks(document.body, { translateChrome: true })
    expect(blocks.map((b) => b.text)).toEqual(['Menu'])
  })

  it('keeps a button inside body text as part of one block', () => {
    document.body.innerHTML = '<p id="p">Click <button>here</button> to continue</p>'
    const blocks = extractBlocks(document.body, { noStructuralWrites: true, translateChrome: true })
    expect(blocks.map((b) => [b.element.id, b.text, b.nodes])).toEqual([
      ['p', 'Click here to continue', undefined],
    ])
  })

  it('splits buttons inside nav into separate blocks', () => {
    document.body.innerHTML =
      '<nav><span>Signed in</span> <button>Settings</button> <button>Sign out</button></nav>'
    const blocks = extractBlocks(document.body, { noStructuralWrites: true, translateChrome: true })
    expect(blocks.map((b) => [b.element.tagName, b.text, b.nodes])).toEqual([
      ['SPAN', 'Signed in', undefined],
      ['BUTTON', 'Settings', undefined],
      ['BUTTON', 'Sign out', undefined],
    ])
  })

  it('splits buttons inside a role="toolbar" element', () => {
    document.body.innerHTML =
      '<div role="toolbar"><button>Bold</button><button>Italic</button></div>' +
      '<div><button>Undo</button><button>Redo</button></div>'
    const blocks = extractBlocks(document.body, { noStructuralWrites: true, translateChrome: true })
    expect(blocks.map((b) => [b.element.tagName, b.text])).toEqual([
      ['BUTTON', 'Bold'],
      ['BUTTON', 'Italic'],
      // The second div has the same shape as FanFiction.net's chapter nav (two
      // inline-block controls, whitespace between them only), so it splits even
      // outside page chrome — the rule is isInlineBlockRow's, not this mode's.
      // A button inside a sentence stays inline through the run's loose-text
      // guard instead; see 'inline-block rows (toolbars)' below.
      ['BUTTON', 'Undo'],
      ['BUTTON', 'Redo'],
    ])
  })

  it('splits buttons when re-walking a subtree inside nav', () => {
    document.body.innerHTML = '<nav><div id="sub"><button>Settings</button><button>Sign out</button></div></nav>'
    const blocks = extractBlocks(document.getElementById('sub')!, { translateChrome: true })
    expect(blocks.map((b) => b.text)).toEqual(['Settings', 'Sign out'])
  })

  it('ignores includeSelectors but still honors skipSelectors', () => {
    document.body.innerHTML = `
      <nav><a href="#">Log in</a><button class="skip">Save</button></nav>
      <div class="main"><p>Inside include</p><p class="skip">Excluded inside</p></div>
      <p>Outside include</p>
    `
    const opts = { includeSelectors: ['.main'], skipSelectors: ['.skip'] }
    expect(extractBlocks(document.body, opts).map((b) => b.text)).toEqual(['Inside include'])
    expect(
      extractBlocks(document.body, { ...opts, noStructuralWrites: true, translateChrome: true }).map(
        (b) => b.text,
      ),
    ).toEqual(['Log in', 'Inside include', 'Outside include'])
  })

  it('ignores includeSelectors for virtual inline runs', () => {
    document.body.innerHTML =
      '<div>Loose <b>inline</b> run<p>Para outside</p></div><div class="main"><p>Inside</p></div>'
    const blocks = extractBlocks(document.body, {
      includeSelectors: ['.main'],
      noStructuralWrites: true,
      translateChrome: true,
    })
    expect(blocks.map((b) => b.text)).toEqual(['Loose inline run', 'Para outside', 'Inside'])
  })

  describe('Google Translate / HTML translate="no" compliance', () => {
    it('skips dynamically added subtree inside a translate="no" ancestor', () => {
      document.body.innerHTML = `
        <div translate="no">
          <div id="child"><span>AI Crypto, NFT &amp; Web3 (91%)</span></div>
        </div>
      `
      const child = document.getElementById('child')!
      expect(extractBlocks(child)).toEqual([])
    })

    it('skips dynamically added subtree inside a .notranslate ancestor', () => {
      document.body.innerHTML = `
        <div class="notranslate">
          <p id="child">Injected extension banner text</p>
        </div>
      `
      const child = document.getElementById('child')!
      expect(extractBlocks(child)).toEqual([])
    })

    it('skips subtree inside a ShadowRoot whose host has translate="no"', () => {
      const host = document.createElement('div')
      host.setAttribute('translate', 'no')
      const shadow = host.attachShadow({ mode: 'open' })
      shadow.innerHTML = '<div id="inner"><p>Extension shadow UI text</p></div>'
      document.body.appendChild(host)

      const inner = shadow.getElementById('inner')!
      expect(extractBlocks(inner)).toEqual([])
    })

    it('treats translate="no" attribute value as ASCII case-insensitive', () => {
      document.body.innerHTML = `
        <div translate="NO">
          <p id="upper">Should not be translated</p>
        </div>
        <p>Hello world</p>
      `
      expect(extractBlocks(document.body).map((b) => b.text)).toEqual(['Hello world'])
      expect(extractBlocks(document.getElementById('upper')!)).toEqual([])
    })

    it('ignores translate="no" and .notranslate on html and body roots while still skipping local subtrees', () => {
      document.body.innerHTML = `
        <p id="post">Hello world</p>
        <div translate="no"><p id="local-skip">Video player controls</p></div>
      `
      const extHost = document.createElement('div')
      extHost.setAttribute('translate', 'no')
      const extShadow = extHost.attachShadow({ mode: 'open' })
      extShadow.innerHTML = '<div id="ext-inner"><p>Extension overlay</p></div>'
      document.documentElement.appendChild(extHost)

      document.documentElement.setAttribute('translate', 'no')
      document.documentElement.classList.add('notranslate')
      document.body.setAttribute('translate', 'no')
      document.body.classList.add('notranslate')
      try {
        expect(extractBlocks(document.body).map((b) => b.text)).toEqual(['Hello world'])
        expect(extractBlocks(document.getElementById('post')!).map((b) => b.text)).toEqual(['Hello world'])
        expect(extractBlocks(document.getElementById('local-skip')!)).toEqual([])
        expect(extractBlocks(extShadow.getElementById('ext-inner')!)).toEqual([])
      } finally {
        document.documentElement.removeAttribute('translate')
        document.documentElement.classList.remove('notranslate')
        document.body.removeAttribute('translate')
        document.body.classList.remove('notranslate')
        extHost.remove()
      }
    })

    it('skips dynamically added child inside SKIP_TAGS ancestor like pre', () => {
      document.body.innerHTML = '<pre><span id="code-line">const message = "hello world"</span></pre>'
      const child = document.getElementById('code-line')!
      expect(extractBlocks(child)).toEqual([])
    })
  })

  describe('blockified line-clamp wrappers and rescan safety', () => {
    it('descends into display:-webkit-box inline wrapper inside a <p> and splits <br><br> paragraphs', () => {
      document.body.innerHTML = `
        <p id="outer">
          <span style="display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;">
            First paragraph.<br><br>Second paragraph.
          </span>
        </p>
      `
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => b.text)).toEqual(['First paragraph.', 'Second paragraph.'])
      expect(blocks.every((b) => b.element.id !== 'outer')).toBe(true)
    })

    it('does not re-extract an outer <p> as one block on rescan after its children were already translated', () => {
      document.body.innerHTML = `
        <p id="outer">
          <span id="inner" style="display: flow-root;">
            First paragraph.<br><br>Second paragraph.
          </span>
        </p>
      `
      const firstPass = extractBlocks(document.body)
      expect(firstPass.map((b) => b.text)).toEqual(['First paragraph.', 'Second paragraph.'])
      for (const b of firstPass) markTranslated(b.element)

      // Simulate LinkedIn toggling the expandable text box's display after
      // translations change its layout height.
      document.getElementById('inner')!.style.display = 'inline'
      const rescan = extractBlocks(document.body)
      expect(rescan).toEqual([])
    })

    it('does not re-wrap already-translated inline siblings on rescan in walkMixed', () => {
      document.body.innerHTML = `
        <div id="box">
          Intro paragraph.<br><br>
          <span class="tag"><a href="#a">#Robotics</a></span><span> </span><span class="tag"><a href="#b">#Automation</a></span>
        </div>
      `
      const tags = document.querySelectorAll<HTMLElement>('#box span.tag')
      for (const t of tags) markTranslated(t)

      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => b.text)).toEqual(['Intro paragraph.'])
      // Neither translated tag span was reparented into a new wrapper.
      for (const t of tags) {
        expect(t.parentElement?.id).toBe('box')
      }
    })
  })

  describe('normalizeTextForTranslation', () => {
    it('keeps newlines intact inside white-space: pre-wrap and pre-line blocks', () => {
      document.body.innerHTML = `
        <div id="pre" style="white-space: pre-wrap"><span>&gt;Line 1\n&gt;Line 2\n&gt;Line 3</span></div>
        <div id="nested"><span style="white-space: pre-line">Line A\nLine B</span></div>
      `
      const pre = document.getElementById('pre')!
      const nested = document.getElementById('nested')!
      expect(normalizeTextForTranslation(pre, '>Line 1\n>Line 2\n>Line 3')).toBe(
        '>Line 1\n>Line 2\n>Line 3',
      )
      expect(normalizeTextForTranslation(nested, 'Line A\nLine B')).toBe('Line A\nLine B')
    })

    it('collapses HTML-formatting newlines to single spaces when white-space does not preserve them', () => {
      document.body.innerHTML = `
        <p id="normal">
          This sentence wraps
          across two lines in source HTML.
        </p>
      `
      const p = document.getElementById('normal')!
      expect(
        normalizeTextForTranslation(p, 'This sentence wraps\n          across two lines in source HTML.'),
      ).toBe('This sentence wraps across two lines in source HTML.')
    })
  })

  describe('isTranslatableText', () => {
    it('skips bare elapsed/countdown durations while keeping real phrases', () => {
      for (const s of ['', '   ', '12:34', '10s', '59s', '1m 23s', '2h 05m', '12ms', '3.5s']) {
        expect(isTranslatableText(s), s).toBe(false)
      }
      for (const s of ['10 seconds ago', '3 mins left', 'Hello world', '中文']) {
        expect(isTranslatableText(s), s).toBe(true)
      }
    })

    it('skips bare social handles while keeping sentences with mentions', () => {
      for (const s of ['@BHolmesDev', '@GoogleDeepMind', '@user_123', '@a.b-c']) {
        expect(isTranslatableText(s), s).toBe(false)
      }
      for (const s of ['Congrats to @WilliamBryk!', '@user said hello', 'email@example.com info']) {
        expect(isTranslatableText(s), s).toBe(true)
      }
    })

    it('keeps inline paragraph intact before a trailing skipped Show more button without reparenting it', () => {
      document.body.innerHTML = `<div id="tweet" style="white-space: pre-wrap"><span>First paragraph of the post.\n\nSecond paragraph mentions </span><span><a href="/ExaAILabs">@ExaAILabs</a></span><span> and continues here</span> <button type="button" style="display: inline-block">Show more</button></div>`
      const tweet = document.getElementById('tweet')!
      const btn = tweet.querySelector('button')!
      const blocks = extractBlocks(tweet, { skipSelectors: ['button'] })

      expect(blocks.map((b) => b.text)).toEqual([
        'First paragraph of the post.',
        'Second paragraph mentions @ExaAILabs and continues here',
      ])
      expect(btn.parentElement).toBe(tweet)
      expect(tweet.querySelector('[data-imp-wrap] button')).toBeNull()
    })

    it('cleans up orphaned blank-line split clones when the host framework unmounts the source span', () => {
      document.body.innerHTML = `<div id="tweet" style="white-space: pre-wrap"><span id="old">Folders to exclude from Spotlight\n\n~/Library/Caches\n~/.grok</span> <button type="button">Show more</button></div>`
      const tweet = document.getElementById('tweet')!
      const oldSpan = document.getElementById('old')!
      const btn = tweet.querySelector('button')!

      const initial = extractBlocks(tweet, { skipSelectors: ['button'] })
      expect(initial.map((b) => b.text)).toEqual([
        'Folders to exclude from Spotlight',
        '~/Library/Caches\n~/.grok',
      ])
      // While the source span stays connected, cleanup is a no-op.
      expect(cleanupOrphanedSplitNodes(tweet)).toBe(false)

      // Simulate XDS "Show more": React unmounts the collapsed <span>, the
      // separator space, and the button (leaving our derived \n\n + clone
      // untouched because React never knew about them), then appends a fresh
      // expanded <span> into the tweet container.
      if (btn.previousSibling?.nodeType === Node.TEXT_NODE) btn.previousSibling.remove()
      oldSpan.remove()
      btn.remove()
      const freshSpan = document.createElement('span')
      freshSpan.textContent =
        'Folders to exclude from Spotlight\n\n~/Library/Caches\n~/.grok\n\nWrite frequency matters even more.'
      tweet.appendChild(freshSpan)

      expect(cleanupOrphanedSplitNodes(tweet)).toBe(true)
      const expanded = extractBlocks(tweet, { skipSelectors: ['button'] })
      expect(expanded.map((b) => b.text)).toEqual([
        'Folders to exclude from Spotlight',
        '~/Library/Caches\n~/.grok',
        'Write frequency matters even more.',
      ])
      expect(tweet.textContent).toBe(
        'Folders to exclude from Spotlight\n\n~/Library/Caches\n~/.grok\n\nWrite frequency matters even more.',
      )
    })

    it('cleans up orphaned clones across add-before-remove batches, repeated remounts, and empty wrap shells', () => {
      document.body.innerHTML = `<div id="tweet" style="white-space: pre-wrap"><span id="s1">First heading\n\nSecond collapsed block</span> <button type="button">Show more</button></div>`
      const tweet = document.getElementById('tweet')!
      const s1 = document.getElementById('s1')!
      const btn = tweet.querySelector('button')!

      // Without button in skipSelectors, the cloned second span and button are
      // wrapped together inside a <font data-imp-wrap="true">.
      const b1 = extractBlocks(tweet)
      expect(b1.map((b) => b.text)).toEqual(['First heading', 'Second collapsed block Show more'])
      expect(tweet.querySelectorAll('[data-imp-wrap]')).toHaveLength(1)

      // Add-before-remove order: append fresh span FIRST, then unmount old span + button.
      const s2 = document.createElement('span')
      s2.textContent = 'First heading\n\nSecond expanded block\n\nThird paragraph here.'
      tweet.appendChild(s2)
      s1.remove()
      btn.remove()

      expect(cleanupOrphanedSplitNodes(tweet)).toBe(true)
      expect(tweet.querySelectorAll('[data-imp-wrap]')).toHaveLength(0)

      const b2 = extractBlocks(tweet)
      expect(b2.map((b) => b.text)).toEqual([
        'First heading',
        'Second expanded block',
        'Third paragraph here.',
      ])

      // Second remount (e.g. toggling Show original / Show translation): s2 unmounts
      // and is replaced by a fresh span s3.
      s2.remove()
      const s3 = document.createElement('span')
      s3.textContent = 'Original Japanese heading\n\nOriginal Japanese body.'
      tweet.appendChild(s3)

      expect(cleanupOrphanedSplitNodes(tweet)).toBe(true)
      const b3 = extractBlocks(tweet)
      expect(b3.map((b) => b.text)).toEqual([
        'Original Japanese heading',
        'Original Japanese body.',
      ])
      expect(tweet.textContent).toBe('Original Japanese heading\n\nOriginal Japanese body.')
    })
  })

  describe('prose <pre> vs code <pre>', () => {
    it('translates prose <pre> styled with pre-wrap and a proportional font, splitting blank-line paragraphs', () => {
      document.body.innerHTML = `
        <table><tr><td>
          <p>Dear Jane Doe,</p>
          <pre style="font-family: Helvetica, 'Lucida Grande', Arial, sans-serif; white-space: pre-wrap;">First compliance paragraph.

Make sure:

Visit <a href="https://appleid.apple.com">appleid.apple.com</a>.
Second line in the same paragraph.</pre>
          <p>Regards,</p>
        </td></tr></table>
      `
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => b.text)).toEqual([
        'Dear Jane Doe,',
        'First compliance paragraph.',
        'Make sure:',
        'Visit appleid.apple.com.\nSecond line in the same paragraph.',
        'Regards,',
      ])
    })

    it('treats prose <pre> as a block child of <td> so single-child cells still split on blank lines', () => {
      document.body.innerHTML = `
        <table><tr><td>
          <pre style="font-family: Arial, sans-serif; white-space: pre-wrap;">Paragraph one.\n\nParagraph two.</pre>
        </td></tr></table>
      `
      const blocks = extractBlocks(document.body)
      expect(blocks.map((b) => b.text)).toEqual(['Paragraph one.', 'Paragraph two.'])
    })

    it('is idempotent on rescan after translating a segmented prose <pre>', () => {
      document.body.innerHTML = `
        <pre style="font-family: Arial, sans-serif; white-space: pre-wrap;">Paragraph one.\n\nParagraph two.</pre>
      `
      const first = extractBlocks(document.body)
      expect(first.map((b) => b.text)).toEqual(['Paragraph one.', 'Paragraph two.'])
      for (const b of first) markTranslated(b.element)

      expect(extractBlocks(document.body)).toEqual([])
      expect(document.querySelectorAll('[data-imp-wrap]')).toHaveLength(2)
    })

    it('extracts prose <pre> without structural writes in replace mode', () => {
      document.body.innerHTML = `
        <pre style="font-family: Helvetica, Arial, sans-serif; white-space: pre-wrap;">First paragraph.\n\nSecond paragraph.</pre>
      `
      const blocks = extractBlocks(document.body, { noStructuralWrites: true })
      expect(blocks).toHaveLength(1)
      expect(blocks[0].element.tagName).toBe('PRE')
      expect(blocks[0].text).toBe('First paragraph.\n\nSecond paragraph.')
      expect(document.querySelectorAll('[data-imp-wrap]')).toHaveLength(0)
    })

    it('extracts dynamically added child inside prose <pre> while still skipping code <pre>', () => {
      document.body.innerHTML = `
        <pre style="font-family: Helvetica, sans-serif; white-space: pre-wrap;"><span id="prose-child">Updated compliance notice.</span></pre>
        <pre style="white-space: pre-wrap;"><span id="code-child">const message = "hello world"</span></pre>
      `
      expect(extractBlocks(document.getElementById('prose-child')!).map((b) => b.text)).toEqual([
        'Updated compliance notice.',
      ])
      expect(extractBlocks(document.getElementById('code-child')!)).toEqual([])
    })

    it('still skips code <pre> variants (default, monospace pre-wrap, non-wrapping, <code>, highlighter classes/containers)', () => {
      document.body.innerHTML = `
        <pre>const defaultCode = true</pre>
        <pre style="white-space: pre-wrap;">const wrappedMonoDefault = true</pre>
        <pre style="white-space: pre-wrap; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;">const tailwindMono = true</pre>
        <pre style="white-space: pre-wrap; font-family: 'Fira Code', sans-serif;">const firaCode = true</pre>
        <pre style="white-space: pre; font-family: Helvetica, Arial, sans-serif;">non-wrapping preformatted table</pre>
        <pre style="white-space: pre-wrap; font-family: Helvetica, Arial, sans-serif;"><code>const wrappedWithCodeTag = true</code></pre>
        <pre style="white-space: pre-wrap; font-family: Helvetica, Arial, sans-serif;"><kbd>Ctrl+C</kbd></pre>
        <pre class="hljs" style="white-space: pre-wrap; font-family: Helvetica, Arial, sans-serif;"><span>const hljsCode = true</span></pre>
        <pre data-language="ts" style="white-space: pre-wrap; font-family: Helvetica, Arial, sans-serif;"><span>const attrCode = true</span></pre>
        <pre role="code" style="white-space: pre-wrap; font-family: Helvetica, Arial, sans-serif;"><span>const roleCode = true</span></pre>
        <div class="highlight"><pre style="white-space: pre-wrap; font-family: Helvetica, Arial, sans-serif;"><span>const highlightParent = true</span></pre></div>
        <div class="mw-highlight"><pre style="white-space: pre-wrap; font-family: Helvetica, Arial, sans-serif;"><span>const wikiHighlight = true</span></pre></div>
      `
      expect(extractBlocks(document.body)).toEqual([])
    })
  })
})
