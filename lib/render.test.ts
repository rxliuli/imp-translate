import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  hideToastBar,
  injectLoading,
  injectRunLoading,
  replaceWithError,
  replaceWithTranslation,
  repositionTranslation,
  showToastBar,
  type ToastBarOptions,
} from './render'
import { clearTranslations, extractBlocks, markTranslated, type TranslatableBlock } from './dom'

describe('render', () => {
  it('should inject inside innermost inline element', () => {
    document.body.innerHTML = `
      <ul>
        <li><b><a href="/wiki/test">Archive</a></b></li>
      </ul>
    `
    const li = document.querySelector('li')!
    const blocks: TranslatableBlock[] = [
      { element: li as HTMLElement, text: 'Archive' },
    ]
    injectLoading(blocks)
    replaceWithTranslation(blocks, ['档案'])

    const a = li.querySelector('a')!
    const font = a.querySelector('font.imp-translate-result')
    expect(font).not.toBeNull()
    expect(font!.textContent).toBe('档案')
  })

  it('should inject directly in block element when multiple children', () => {
    document.body.innerHTML = `<p>Hello <strong>world</strong></p>`
    const p = document.querySelector('p')!
    const blocks: TranslatableBlock[] = [
      { element: p as HTMLElement, text: 'Hello world' },
    ]
    injectLoading(blocks)
    replaceWithTranslation(blocks, ['你好世界'])

    const font = p.querySelector(':scope > font.imp-translate-result')
    expect(font).not.toBeNull()
    expect(font!.textContent).toBe('你好世界')
  })

  it('should use inline space for short text instead of br', () => {
    document.body.innerHTML = `<li><a href="#">Archive</a></li>`
    const li = document.querySelector('li')!
    const blocks: TranslatableBlock[] = [
      { element: li as HTMLElement, text: 'Archive' },
    ]
    injectLoading(blocks)
    replaceWithTranslation(blocks, ['档案'])

    const br = li.querySelector('br.imp-translate-br')
    expect(br).toBeNull()
  })

  it('should use br for long text', () => {
    document.body.innerHTML = `<p>This is a long paragraph that exceeds the short text threshold limit.</p>`
    const p = document.querySelector('p')!
    const blocks: TranslatableBlock[] = [
      { element: p as HTMLElement, text: 'This is a long paragraph that exceeds the short text threshold limit.' },
    ]
    injectLoading(blocks)
    replaceWithTranslation(blocks, ['这是一段很长的文本，超过了短文本的阈值限制。'])

    const br = p.querySelector('br.imp-translate-br')
    expect(br).not.toBeNull()
  })

  it('should skip br when last visible child is block-like (flex-column blockifies span)', () => {
    document.body.innerHTML = `<div id="t" style="display: flex; flex-direction: column;"><span>This is a long paragraph that exceeds the short text threshold limit.</span><span>aside</span></div>`
    const div = document.querySelector('#t') as HTMLElement
    const blocks: TranslatableBlock[] = [
      { element: div, text: 'This is a long paragraph that exceeds the short text threshold limit.' },
    ]
    injectLoading(blocks)
    replaceWithTranslation(blocks, ['这是一段很长的文本，超过了短文本的阈值限制。'])

    expect(div.querySelector('br.imp-translate-br')).toBeNull()
    const font = div.querySelector('font.imp-translate-result')
    expect(font?.textContent).toBe('这是一段很长的文本，超过了短文本的阈值限制。')
  })

  it('should skip br when last visible child is a block element (p inside block parent)', () => {
    document.body.innerHTML = `<div id="t">leading text <p>This is a long paragraph that exceeds the short text threshold limit.</p></div>`
    const div = document.querySelector('#t') as HTMLElement
    const blocks: TranslatableBlock[] = [
      { element: div, text: 'This is a long paragraph that exceeds the short text threshold limit.' },
    ]
    injectLoading(blocks)
    replaceWithTranslation(blocks, ['这是一段很长的文本，超过了短文本的阈值限制。'])

    expect(div.querySelector('br.imp-translate-br')).toBeNull()
  })

  it('should skip empty icon elements and inject into text-containing child', () => {
    document.body.innerHTML = `
      <div class="scrimba">
        <span class="play-button"><span class="play-icon"></span></span>
        <a href="#">Watch an interactive lesson</a>
      </div>
    `
    const div = document.querySelector('.scrimba')!
    const blocks: TranslatableBlock[] = [
      { element: div as HTMLElement, text: 'Watch an interactive lesson' },
    ]
    injectLoading(blocks)
    replaceWithTranslation(blocks, ['观看互动课程'])

    const a = div.querySelector('a')!
    const font = a.querySelector('font.imp-translate-result')
    expect(font).not.toBeNull()
    expect(font!.textContent).toBe('观看互动课程')
  })

  it('should drill through block elements to find text-containing child', () => {
    document.body.innerHTML = `
      <div class="channel">
        <a href="/channel/general">
          <div class="link-top">
            <div class="name">general</div>
          </div>
        </a>
      </div>
    `
    const div = document.querySelector('.channel')!
    const blocks: TranslatableBlock[] = [
      { element: div as HTMLElement, text: 'general' },
    ]
    injectLoading(blocks)
    replaceWithTranslation(blocks, ['概述'])

    const nameDiv = div.querySelector('.name')!
    const font = nameDiv.querySelector('font.imp-translate-result')
    expect(font).not.toBeNull()
    expect(font!.textContent).toBe('概述')
  })

  it('should clear line-clamp on injected elements', () => {
    document.body.innerHTML = `
      <div class="snippet" style="display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;">
        This is a search result snippet that gets clamped to two lines.
      </div>
    `
    const div = document.querySelector('.snippet')! as HTMLElement
    const blocks: TranslatableBlock[] = [
      { element: div, text: 'This is a search result snippet that gets clamped to two lines.' },
    ]
    injectLoading(blocks)

    expect(getComputedStyle(div).webkitLineClamp).toBe('none')
    expect(getComputedStyle(div).overflow).toBe('visible')
  })

  it('should remove translation when result matches original text (case-insensitive)', () => {
    document.body.innerHTML = `<p>src</p>`
    const p = document.querySelector('p')!
    const blocks: TranslatableBlock[] = [
      { element: p as HTMLElement, text: 'src' },
    ]
    injectLoading(blocks)
    replaceWithTranslation(blocks, ['SRC'])

    const font = p.querySelector('font.imp-translate-result')
    expect(font).toBeNull()
    expect(p.hasAttribute('data-imp-noop')).toBe(true)
  })

  it('should not mark data-imp-noop when translation differs from source', () => {
    document.body.innerHTML = `<p>hello</p>`
    const p = document.querySelector('p')!
    const blocks: TranslatableBlock[] = [
      { element: p as HTMLElement, text: 'hello' },
    ]
    injectLoading(blocks)
    replaceWithTranslation(blocks, ['你好'])

    expect(p.hasAttribute('data-imp-noop')).toBe(false)
  })

  it('should remove translation and separator when translation is empty', () => {
    document.body.innerHTML = `<p>Hello world</p>`
    const p = document.querySelector('p')!
    const blocks: TranslatableBlock[] = [
      { element: p as HTMLElement, text: 'Hello world' },
    ]
    injectLoading(blocks)
    replaceWithTranslation(blocks, [''])

    const font = p.querySelector('font.imp-translate-result')
    expect(font).toBeNull()
    const br = p.querySelector('br.imp-translate-br')
    expect(br).toBeNull()
  })

  // Twitter timeline: tweet initially has one <span> child, so findInjectionPoint
  // drills into it and the <font> ends up inside the span. When "Show more" later
  // appends a sibling div (e.g. an @mention link), the translation gets stuck
  // before the new sibling instead of after it. repositionTranslation must move
  // the wrapper to the parent so the original text comes first, translation last.
  // Example: https://x.com/MarioNawfal/status/2049040672083345418
  it('moves wrapper to block element when a new sibling is added after translation', () => {
    document.body.innerHTML = `
      <div id="block"><span id="text">This is a long sentence that triggers translation injection.</span></div>
    `
    const block = document.getElementById('block')! as HTMLElement
    const text = 'This is a long sentence that triggers translation injection.'

    injectLoading([{ element: block, text }])
    replaceWithTranslation([{ element: block, text }], ['翻译'])

    const fontBefore = block.querySelector('font.imp-translate-result')!
    expect(fontBefore.parentElement?.id).toBe('text')

    // Simulate "Show more" appending a sibling
    const sibling = document.createElement('div')
    sibling.id = 'mention'
    sibling.innerHTML = '<a href="#">@user</a>'
    block.appendChild(sibling)

    repositionTranslation(block, text + ' @user')

    const fontAfter = block.querySelector('font.imp-translate-result')!
    expect(fontAfter).toBe(fontBefore)
    expect(fontAfter.parentElement).toBe(block)
    // <font> must come after the new sibling. The previous element is the
    // mention div itself (block-displayed) — no <br> needed because the div
    // already pushes the translation onto a new line.
    expect(fontAfter.previousElementSibling?.id).toBe('mention')
    expect(block.querySelector('br.imp-translate-br')).toBeNull()
    // No leftover separator inside the original span
    expect(document.getElementById('text')!.querySelector('br.imp-translate-br')).toBeNull()
  })

  it('is a no-op when injection point has not changed', () => {
    document.body.innerHTML = `<p>Hello world this is long enough to trigger br separator.</p>`
    const p = document.querySelector('p')!
    const text = 'Hello world this is long enough to trigger br separator.'

    injectLoading([{ element: p as HTMLElement, text }])
    replaceWithTranslation([{ element: p as HTMLElement, text }], ['你好世界'])

    const fontBefore = p.querySelector('font.imp-translate-result')!
    const parentBefore = fontBefore.parentElement
    const brBefore = p.querySelector('br.imp-translate-br')!

    repositionTranslation(p as HTMLElement, text)

    const fontAfter = p.querySelector('font.imp-translate-result')!
    expect(fontAfter).toBe(fontBefore)
    expect(fontAfter.parentElement).toBe(parentBefore)
    // Did not create a duplicate separator
    expect(p.querySelectorAll('br.imp-translate-br')).toHaveLength(1)
    expect(p.querySelector('br.imp-translate-br')).toBe(brBefore)
  })

  // Regression: YouTube's Polymer ShadyDOM <yt-formatted-string> tracks only its
  // own logical children. On SPA navigation, setting `root.textContent` removes
  // only the old original text node (leaving our native-DOM <br> and <font>
  // untouched) and appends a new text node at the end, leaving the translation
  // stranded *before* the original text inside the same parent element.
  it('moves wrapper back after original text when replaced inside the same parent (long text)', () => {
    document.body.innerHTML = `
      <div id="title">My Little Pony Crystal and Sidekick's Magical Adventure! Super Toons TV</div>
    `
    const el = document.getElementById('title')! as HTMLElement
    const original = el.textContent!.trim()

    injectLoading([{ element: el, text: original }])
    replaceWithTranslation([{ element: el, text: original }], ['我的小马驹魔法冒险'])

    // Simulate ShadyDOM textContent rewrite: remove tracked original text node,
    // leave our <br> and <font> behind, and append a fresh text node at the end.
    const oldTextNode = el.firstChild!
    expect(oldTextNode.nodeType).toBe(Node.TEXT_NODE)
    el.removeChild(oldTextNode)
    el.appendChild(document.createTextNode(original))

    // Sanity check: translation is now stranded before the original text.
    const nodesBefore = Array.from(el.childNodes)
    const fontIdxBefore = nodesBefore.findIndex(
      (n) => n.nodeType === Node.ELEMENT_NODE && (n as Element).classList.contains('imp-translate-result'),
    )
    const textIdxBefore = nodesBefore.findIndex((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())
    expect(fontIdxBefore).toBeLessThan(textIdxBefore)

    repositionTranslation(el, original)

    const nodesAfter = Array.from(el.childNodes)
    const brIdx = nodesAfter.findIndex(
      (n) => n.nodeType === Node.ELEMENT_NODE && (n as Element).classList.contains('imp-translate-br'),
    )
    const fontIdx = nodesAfter.findIndex(
      (n) => n.nodeType === Node.ELEMENT_NODE && (n as Element).classList.contains('imp-translate-result'),
    )
    const textIdx = nodesAfter.findIndex((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())
    expect(textIdx).toBe(0)
    expect(brIdx).toBe(1)
    expect(fontIdx).toBe(2)
    expect(el.querySelectorAll('br.imp-translate-br')).toHaveLength(1)
  })

  it('moves wrapper back after original text when replaced inside the same parent (short text)', () => {
    document.body.innerHTML = `<div id="title">Short video title</div>`
    const el = document.getElementById('title')! as HTMLElement
    const original = 'Short video title'

    injectLoading([{ element: el, text: original }])
    replaceWithTranslation([{ element: el, text: original }], ['短视频标题'])

    // Simulate ShadyDOM removing tracked text node and appending new text node
    el.removeChild(el.firstChild!)
    el.appendChild(document.createTextNode('Another short title'))

    repositionTranslation(el, 'Another short title')

    const nodes = Array.from(el.childNodes)
    expect(nodes[0].nodeType).toBe(Node.TEXT_NODE)
    expect(nodes[0].textContent).toBe('Another short title')
    expect(nodes[1].nodeType).toBe(Node.TEXT_NODE)
    expect(nodes[1].textContent).toBe(' ')
    expect((nodes[2] as Element).classList.contains('imp-translate-result')).toBe(true)
    expect(el.querySelectorAll('br.imp-translate-br')).toHaveLength(0)
  })

  it('clicking any retry button retries all currently-errored blocks globally', () => {
    document.body.innerHTML = `
      <p id="a">Hello world this is long enough to trigger br separator.</p>
      <p id="b">Goodbye world this is also long enough.</p>
      <p id="c">Foo bar baz qux this needs translating.</p>
    `
    const a = document.getElementById('a') as HTMLElement
    const b = document.getElementById('b') as HTMLElement
    const c = document.getElementById('c') as HTMLElement

    const blocks: TranslatableBlock[] = [
      { element: a, text: 'Hello world this is long enough to trigger br separator.' },
      { element: b, text: 'Goodbye world this is also long enough.' },
      { element: c, text: 'Foo bar baz qux this needs translating.' },
    ]
    for (const blk of blocks) {
      blk.element.setAttribute('data-imp-text', blk.text)
    }

    injectLoading(blocks)

    const onRetry = vi.fn()
    // simulate two separate failed flushes attaching errors at different times
    replaceWithError([blocks[0], blocks[1]], onRetry)
    replaceWithError([blocks[2]], onRetry)

    expect(document.querySelectorAll('.imp-translate-retry')).toHaveLength(3)
    expect(document.querySelectorAll('.imp-translate-error')).toHaveLength(3)

    const firstBtn = document.querySelector<HTMLButtonElement>('.imp-translate-retry')!
    firstBtn.click()

    expect(onRetry).toHaveBeenCalledOnce()
    const retried = onRetry.mock.calls[0][0] as TranslatableBlock[]
    expect(retried).toHaveLength(3)
    expect(retried.map((blk) => blk.text).sort()).toEqual([
      'Foo bar baz qux this needs translating.',
      'Goodbye world this is also long enough.',
      'Hello world this is long enough to trigger br separator.',
    ])

    expect(document.querySelectorAll('.imp-translate-error')).toHaveLength(0)
    expect(document.querySelectorAll('.imp-translate-retry')).toHaveLength(0)
    expect(document.querySelectorAll('.imp-translate-loading')).toHaveLength(3)
  })

  it('uses inline space separator when moved text is short', () => {
    document.body.innerHTML = `<div id="block"><span id="text">Hi</span></div>`
    const block = document.getElementById('block')! as HTMLElement

    injectLoading([{ element: block, text: 'Hi' }])
    replaceWithTranslation([{ element: block, text: 'Hi' }], ['你好'])

    // Initial injection used a space (short text)
    expect(block.querySelector('br.imp-translate-br')).toBeNull()

    const sibling = document.createElement('a')
    sibling.id = 'link'
    sibling.textContent = '@user'
    block.appendChild(sibling)

    repositionTranslation(block, 'Hi @user')

    const font = block.querySelector('font.imp-translate-result')!
    expect(font.parentElement).toBe(block)
    // Still short text → still uses space, not br
    expect(block.querySelector('br.imp-translate-br')).toBeNull()
    expect(font.previousSibling?.nodeType).toBe(Node.TEXT_NODE)
    expect(font.previousSibling?.textContent).toBe(' ')
  })

  it('should inject translation before trailing image, not after it (short text)', () => {
    document.body.innerHTML = `<p>there we go<br><a href="#"><img src="test.png" width="368" height="188"></a></p>`
    const p = document.querySelector('p')!
    const blocks: TranslatableBlock[] = [
      { element: p as HTMLElement, text: 'there we go' },
    ]
    injectLoading(blocks)
    replaceWithTranslation(blocks, ['开始吧'])

    const font = p.querySelector('font.imp-translate-result')!
    expect(font).not.toBeNull()
    expect(font.textContent).toBe('开始吧')
    const a = p.querySelector('a')!
    const fontIndex = Array.from(p.childNodes).indexOf(font)
    const aIndex = Array.from(p.childNodes).indexOf(a)
    expect(fontIndex).toBeLessThan(aIndex)
  })

  it('should inject translation before trailing image (long text)', () => {
    document.body.innerHTML = `<p>This is a long paragraph that exceeds the short text threshold limit.<br><a href="#"><img src="test.png"></a></p>`
    const p = document.querySelector('p')!
    const blocks: TranslatableBlock[] = [
      { element: p as HTMLElement, text: 'This is a long paragraph that exceeds the short text threshold limit.' },
    ]
    injectLoading(blocks)
    replaceWithTranslation(blocks, ['这是一段很长的文本，超过了短文本的阈值限制。'])

    const font = p.querySelector('font.imp-translate-result')!
    expect(font).not.toBeNull()
    const a = p.querySelector('a')!
    const br = p.querySelector('br.imp-translate-br')!
    expect(br).not.toBeNull()
    const fontIndex = Array.from(p.childNodes).indexOf(font)
    const aIndex = Array.from(p.childNodes).indexOf(a)
    expect(fontIndex).toBeLessThan(aIndex)
  })

  it('should still append at end when no trailing non-text nodes', () => {
    document.body.innerHTML = `<p>Hello <strong>world</strong> and more</p>`
    const p = document.querySelector('p')!
    const blocks: TranslatableBlock[] = [
      { element: p as HTMLElement, text: 'Hello world and more' },
    ]
    injectLoading(blocks)
    replaceWithTranslation(blocks, ['你好世界还有更多'])

    const font = p.querySelector('font.imp-translate-result')!
    expect(font).toBe(p.lastElementChild)
  })

  it('injectLoading avoids layout thrashing with many blocks', () => {
    const style = document.createElement('style')
    style.textContent = `
      .perf-clamp {
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }
    `
    document.head.appendChild(style)

    // Each block needs nested child elements so that findInjectionPoint
    // calls hasVisibleText → offsetWidth/offsetHeight, which are the
    // layout reads that cause thrashing when interleaved with DOM writes.
    // Deeply nested flex containers amplify reflow cost per read.
    const container = document.createElement('div')
    container.style.cssText = 'width:800px;position:absolute;top:0;left:0'
    const count = 2000
    for (let i = 0; i < count; i++) {
      const div = document.createElement('div')
      div.className = 'perf-clamp'
      div.style.cssText = 'display:flex;flex-direction:column;gap:4px'
      div.innerHTML = `
        <div style="display:flex;gap:8px">
          <span style="flex:1">This is a long paragraph that exceeds the short text threshold.</span>
          <span style="width:60px">Block ${i}.</span>
        </div>
        <div style="display:flex;gap:8px">
          <a href="#"><span>Link text here</span></a>
          <em>Secondary info</em>
        </div>
      `
      container.appendChild(div)
    }
    document.body.appendChild(container)

    const blocks: TranslatableBlock[] = Array.from(
      container.querySelectorAll('.perf-clamp'),
    ).map((el) => ({
      element: el as HTMLElement,
      text: el.textContent!,
    }))

    const start = performance.now()
    injectLoading(blocks)
    const elapsed = performance.now() - start

    style.remove()
    container.remove()

    const loadingEls = container.querySelectorAll('.imp-translate-loading')
    expect(loadingEls.length).toBe(count)
    // Interleaved read/write (regression): ~1000ms for 2000 blocks
    // Read/write split (correct): ~90ms for 2000 blocks
    // Threshold sits well above shared-CI-runner noise (saw 517ms on a slow
    // runner with the correct implementation) but below the regression.
    expect(elapsed).toBeLessThan(800)
  })

  it('should override overflow:hidden on element without line-clamp', () => {
    document.body.innerHTML = `
      <div id="msg" style="overflow: hidden;">
        This is a long paragraph that exceeds the short text threshold limit.
      </div>
    `
    const div = document.getElementById('msg')! as HTMLElement
    const blocks: TranslatableBlock[] = [
      { element: div, text: 'This is a long paragraph that exceeds the short text threshold limit.' },
    ]
    injectLoading(blocks)

    expect(getComputedStyle(div).overflow).toBe('visible')
  })

  it('should override clipping ancestor when child has line-clamp', () => {
    document.body.innerHTML = `
      <div id="parent" style="overflow: hidden; max-height: 20px;">
        <div id="child" style="display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden;">
          This is a long paragraph that exceeds the short text threshold limit.
        </div>
      </div>
    `
    const child = document.getElementById('child')! as HTMLElement
    const parent = document.getElementById('parent')! as HTMLElement
    const blocks: TranslatableBlock[] = [
      { element: child, text: 'This is a long paragraph that exceeds the short text threshold limit.' },
    ]
    injectLoading(blocks)

    expect(getComputedStyle(child).overflow).toBe('visible')
    expect(getComputedStyle(parent).overflow).toBe('visible')
    expect(getComputedStyle(parent).maxHeight).toBe('none')
  })

  // Regression: YouTube's yt-lockup-view-model hover/ambient effect sets
  // `el.style.cssText = "color: rgba(...)"` and then `el.style.cssText = ""`
  // on `.ytLockupMetadataViewModelTitle`, wiping out inline styles injected by
  // injectLoading (`overflow: visible; max-height: none`). When the stylesheet
  // rule (`max-height: 44px; overflow: hidden`) snaps back, the translation on
  // lines 3–4 is clipped completely out of view.
  it('keeps line-clamp, overflow, and max-height overrides after page overwrites style.cssText', () => {
    const style = document.createElement('style')
    style.textContent = `
      .yt-title {
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        max-height: 44px;
        line-height: 22px;
        font-size: 16px;
        width: 240px;
      }
    `
    document.head.appendChild(style)
    document.body.innerHTML = `
      <a class="yt-title" href="#">
        <span class="inner">This is a two-line video title that fills the entire clamped title container</span>
      </a>
    `
    try {
      const a = document.querySelector<HTMLElement>('.yt-title')!
      const text = a.textContent!.trim()
      const blocks: TranslatableBlock[] = [{ element: a, text }]
      injectLoading(blocks)
      replaceWithTranslation(blocks, ['这是一个很长的中文视频标题译文，会占据两行并位于原始标题的下方'])

      const font = a.querySelector<HTMLElement>('.imp-translate-result')!
      expect(getComputedStyle(a).overflow).toBe('visible')
      expect(getComputedStyle(a).maxHeight).toBe('none')
      expect(a.clientHeight).toBeGreaterThanOrEqual(a.scrollHeight - 1)

      // Simulate YouTube hover color write then unhover clear via style.cssText
      a.style.cssText = 'color: rgba(221, 236, 253, 1)'
      expect(getComputedStyle(a).overflow).toBe('visible')
      expect(getComputedStyle(a).maxHeight).toBe('none')
      expect(a.clientHeight).toBeGreaterThanOrEqual(a.scrollHeight - 1)
      expect(font.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        a.getBoundingClientRect().bottom + 1,
      )

      a.style.cssText = ''
      expect(getComputedStyle(a).overflow).toBe('visible')
      expect(getComputedStyle(a).maxHeight).toBe('none')
      expect(a.clientHeight).toBeGreaterThanOrEqual(a.scrollHeight - 1)
      expect(font.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        a.getBoundingClientRect().bottom + 1,
      )

      // Restoring original page removes our overrides so native clamping returns
      clearTranslations(document.body)
      expect(getComputedStyle(a).overflow).toBe('hidden')
      expect(getComputedStyle(a).maxHeight).toBe('44px')
    } finally {
      style.remove()
    }
  })

  it('overrides max-height on the block element itself when element === target and survives style.cssText reset', () => {
    const style = document.createElement('style')
    style.textContent = `
      .direct-clamped {
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        max-height: 44px;
        line-height: 22px;
        font-size: 16px;
        width: 240px;
      }
    `
    document.head.appendChild(style)
    document.body.innerHTML = `
      <div class="direct-clamped">This is a two-line title directly inside the clamped element without an inner span</div>
    `
    try {
      const div = document.querySelector<HTMLElement>('.direct-clamped')!
      const text = div.textContent!.trim()
      const blocks: TranslatableBlock[] = [{ element: div, text }]
      injectLoading(blocks)
      replaceWithTranslation(blocks, ['这是一个直接放在限高容器内的中文长标题译文，用来验证高度不会被裁切'])

      expect(getComputedStyle(div).overflow).toBe('visible')
      expect(getComputedStyle(div).maxHeight).toBe('none')
      expect(div.clientHeight).toBeGreaterThanOrEqual(div.scrollHeight - 1)

      div.style.cssText = ''
      expect(getComputedStyle(div).overflow).toBe('visible')
      expect(getComputedStyle(div).maxHeight).toBe('none')
      expect(div.clientHeight).toBeGreaterThanOrEqual(div.scrollHeight - 1)
    } finally {
      style.remove()
    }
  })

  it('should not inject duplicate loadings when same element appears twice in batch', () => {
    document.body.innerHTML = `<p>Hello world</p>`
    const p = document.querySelector('p')! as HTMLElement
    const blocks: TranslatableBlock[] = [
      { element: p, text: 'Hello world' },
      { element: p, text: 'Hello world' },
    ]
    injectLoading(blocks)
    const loadings = p.querySelectorAll('.imp-translate-loading')
    expect(loadings).toHaveLength(1)
  })

  it('should not produce duplicate translations when parent and child are both extracted', () => {
    // Simulates: parent <span> and child <strong> both added in the same
    // mutation batch (e.g. Google search re-render), causing extractBlocks
    // to return both as separate blocks before markTranslated runs.
    document.body.innerHTML = `
      <div>
        <span class="desc"><strong>Enable Popup Persistence</strong>:</span>
      </div>
    `
    const span = document.querySelector('span.desc')! as HTMLElement
    const strong = span.querySelector('strong')! as HTMLElement

    const blocks: TranslatableBlock[] = [
      { element: span, text: 'Enable Popup Persistence:' },
      { element: strong, text: 'Enable Popup Persistence' },
    ]

    // translateBlocks marks all blocks before calling injectLoading
    for (const b of blocks) {
      markTranslated(b.element)
      b.element.setAttribute('data-imp-text', b.text)
    }

    injectLoading(blocks)

    // Only the parent should get a loading indicator, not the nested child
    const results = span.querySelectorAll('font.imp-translate-result')
    expect(results).toHaveLength(1)
    expect(results[0].parentElement).toBe(span)
  })

  it('injectLoading adopts styles only into the shadow root that receives a translation', () => {
    document.body.innerHTML = `
      <div id="host-a"></div>
      <div id="host-b"></div>
      <p id="light">Light DOM paragraph with enough text to be a block.</p>
    `
    const hostA = document.getElementById('host-a')!
    const hostB = document.getElementById('host-b')!
    const rootA = hostA.attachShadow({ mode: 'open' })
    const rootB = hostB.attachShadow({ mode: 'open' })
    rootA.innerHTML = '<p id="a">Shadow paragraph A with enough text to be a block.</p>'
    rootB.innerHTML = '<p id="b">Shadow paragraph B with enough text to be a block.</p>'

    const hasOurStyles = (root: ShadowRoot) =>
      root.adoptedStyleSheets.length > 0 || root.querySelector('#imp-translate-style') !== null

    // Only the root that gets a translation injected receives the styles.
    // (The eager per-shadow-root injection that used to live in the content
    // script's onShadowRoot callback is covered by e2e/content.spec.ts.)
    const pA = rootA.getElementById('a') as HTMLElement
    injectLoading([{ element: pA, text: pA.textContent!.trim() }])
    expect(hasOurStyles(rootA)).toBe(true)
    expect(hasOurStyles(rootB)).toBe(false)

    // Light-DOM injection never touches shadow roots.
    const light = document.getElementById('light') as HTMLElement
    injectLoading([{ element: light, text: light.textContent!.trim() }])
    expect(hasOurStyles(rootB)).toBe(false)
    expect(document.getElementById('imp-translate-style')).not.toBeNull()
  })
})

describe('toast bar', () => {
  afterEach(() => {
    document.getElementById('imp-translate-toast')?.remove()
    document.querySelectorAll('style[data-test-page-css]').forEach((n) => n.remove())
  })

  // The bar is built inside a shadow root, so the tests have to reach through
  // it — that is also the barrier the page cannot cross.
  function toastRoot(): ShadowRoot {
    const host = document.getElementById('imp-translate-toast')
    expect(host).not.toBeNull()
    expect(host!.shadowRoot).not.toBeNull()
    return host!.shadowRoot!
  }
  function toastQuery<T extends Element>(selector: string): T {
    const el = toastRoot().querySelector<T>(selector)
    expect(el).not.toBeNull()
    return el!
  }
  function pageCss(css: string) {
    const style = document.createElement('style')
    style.dataset.testPageCss = ''
    style.textContent = css
    document.head.appendChild(style)
  }

  function baseOptions(overrides: Partial<ToastBarOptions> = {}): ToastBarOptions {
    return {
      currentLang: 'zh',
      translating: true,
      onRestore: vi.fn(),
      onTranslate: vi.fn(),
      onSettings: vi.fn(),
      onLangChange: vi.fn(),
      ...overrides,
    }
  }

  it('shows "Show Original" and calls onRestore while translating', () => {
    const onRestore = vi.fn()
    const onTranslate = vi.fn()
    showToastBar(baseOptions({ translating: true, onRestore, onTranslate }))

    const btn = toastQuery<HTMLButtonElement>('.imp-toast-restore')
    expect(btn.textContent).toBe('Show Original')
    btn.click()
    expect(onRestore).toHaveBeenCalledOnce()
    expect(onTranslate).not.toHaveBeenCalled()
  })

  // The mobile toolbar icon now stops translation before re-opening the
  // panel (see openPanelForActiveTab in entrypoints/background.ts). The
  // restored panel must still offer a way back in ("Translate") and
  // keep the settings/language controls — it must not just be a bare
  // "translation was restored" notice.
  it('shows "Translate" and calls onTranslate once restored', () => {
    const onRestore = vi.fn()
    const onTranslate = vi.fn()
    showToastBar(baseOptions({ translating: false, onRestore, onTranslate }))

    const btn = toastQuery<HTMLButtonElement>('.imp-toast-restore')
    expect(btn.textContent).toBe('Translate')
    btn.click()
    expect(onTranslate).toHaveBeenCalledOnce()
    expect(onRestore).not.toHaveBeenCalled()
  })

  it('keeps the language select and settings button in the restored state', () => {
    showToastBar(baseOptions({ translating: false, currentLang: 'ja' }))

    const select = toastQuery<HTMLSelectElement>('.imp-toast-lang')
    expect(select.value).toBe('ja')
    expect(toastRoot().querySelector('.imp-toast-settings')).not.toBeNull()
  })

  // showToastBar is re-invoked whenever the panel's mode may have changed
  // (translating → restored, or vice versa). It must rebuild in place rather
  // than no-op on an already-mounted bar, or the stale button/handler from
  // the previous mode would stick around.
  it('rebuilds in place when called again with a different mode', () => {
    showToastBar(baseOptions({ translating: true }))
    expect(document.querySelectorAll('#imp-translate-toast')).toHaveLength(1)
    expect(toastQuery('.imp-toast-restore').textContent).toBe('Show Original')

    showToastBar(baseOptions({ translating: false }))
    expect(document.querySelectorAll('#imp-translate-toast')).toHaveLength(1)
    expect(toastQuery('.imp-toast-restore').textContent).toBe('Translate')
  })

  it('rebuilds in place even mid dismiss-animation (no stale bar left behind)', async () => {
    showToastBar(baseOptions({ translating: true }))
    hideToastBar()
    // The exit animation is async (fires on `animationend`), so right after
    // calling hideToastBar the old bar is still in the DOM, mid-animation.
    expect(document.getElementById('imp-translate-toast')).not.toBeNull()

    showToastBar(baseOptions({ translating: false }))
    expect(document.querySelectorAll('#imp-translate-toast')).toHaveLength(1)
    expect(toastQuery('.imp-toast-restore').textContent).toBe('Translate')

    // The dismissed bar's fallback removal timer must not take the rebuilt
    // one with it.
    await new Promise((r) => setTimeout(r, 500))
    expect(document.querySelectorAll('#imp-translate-toast')).toHaveLength(1)
    expect(toastQuery('.imp-toast-restore').textContent).toBe('Translate')
  })

  // Isolation is the whole point of the shadow root. A regression here shows
  // up as an unclickable panel on some site's mobile skin, which desktop CI
  // would never see, so it is asserted against hostile page CSS.
  it('is immune to page CSS on the controls and on the host', () => {
    pageCss(`
      select { vertical-align: text-top; width: 100%; min-width: 10.5em; }
      button { height: 1.286em; line-height: 1.286; box-sizing: content-box; }
      body { text-transform: uppercase; }
      imp-translate-toast { display: none !important; width: 50px !important; }
      * { font-size: 30px !important; letter-spacing: 3px !important; }
    `)
    // Sanity-check that the hostile rules are actually live in this document.
    const probe = document.createElement('div')
    probe.style.width = '300px'
    probe.innerHTML = '<select></select>'
    document.body.appendChild(probe)
    const probeSelect = probe.querySelector('select')! as HTMLSelectElement
    expect(probeSelect.getBoundingClientRect().width).toBeGreaterThanOrEqual(300)
    expect(getComputedStyle(probeSelect).fontSize).toBe('30px')
    probe.remove()

    showToastBar(baseOptions({ translating: true }))

    const host = document.getElementById('imp-translate-toast')!
    const hostStyle = getComputedStyle(host)
    expect(hostStyle.display).toBe('block')
    expect(hostStyle.position).toBe('fixed')
    expect(Math.round(host.getBoundingClientRect().width)).toBe(window.innerWidth)

    const bar = toastQuery<HTMLElement>('.imp-toast-bar')
    const barStyle = getComputedStyle(bar)
    expect(barStyle.fontSize).toBe('14px')
    expect(barStyle.letterSpacing).toBe('normal')
    expect(barStyle.textTransform).toBe('none')

    // The language select keeps its own width instead of the page's 100%.
    const select = toastQuery<HTMLSelectElement>('.imp-toast-lang')
    expect(select.getBoundingClientRect().width).toBeLessThan(bar.clientWidth / 2)

    // …and both buttons stay inside the viewport, which is what the leaked
    // `select { width: 100% }` used to break on AO3.
    for (const sel of ['.imp-toast-restore', '.imp-toast-settings']) {
      const rect = toastQuery<HTMLElement>(sel).getBoundingClientRect()
      expect(rect.right).toBeLessThanOrEqual(window.innerWidth)
      expect(rect.width).toBeGreaterThan(0)
    }
  })
})

describe('injectRunLoading', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  function runBlock() {
    document.body.innerHTML =
      '<div id="c">Intro <em>text</em> here<p>Para graph</p>Tail <b>run</b></div>'
    const c = document.getElementById('c')!
    const [run] = extractBlocks(document.body, { noStructuralWrites: true })
    return { c, run, children: Array.from(c.childNodes), html: c.innerHTML }
  }

  it('only inserts after the run, and clearTranslations removes exactly that', () => {
    const { c, run, children, html } = runBlock()
    const last = run.nodes![run.nodes!.length - 1]
    const long = 'A long enough paragraph text to need its own line here.'
    const { inserted, wrapper } = injectRunLoading(c, last, long)
    expect(inserted.map((n) => n.className)).toEqual([
      'imp-translate-br',
      'imp-translate-result imp-translate-loading',
    ])
    expect(inserted[1]).toBe(wrapper)
    expect(last.nextSibling).toBe(inserted[0])
    expect(inserted[1].nextSibling).toBe(c.querySelector('p'))
    // The page's own nodes are untouched and in order.
    expect(Array.from(c.childNodes).filter((n) => !inserted.includes(n as HTMLElement))).toEqual(
      children,
    )

    clearTranslations(document.body)
    expect(c.innerHTML).toBe(html)
    expect(Array.from(c.childNodes)).toEqual(children)
  })

  it('short text gets no <br>', () => {
    const { c, run } = runBlock()
    const { inserted } = injectRunLoading(c, run.nodes![run.nodes!.length - 1], 'Intro text here')
    expect(inserted).toHaveLength(1)
    expect(inserted[0].classList.contains('imp-translate-result')).toBe(true)
  })

  it('short multi-line pre-wrap text gets a <br> instead of an inline space', () => {
    document.body.innerHTML = `<div id="tweet" style="white-space: pre-wrap"><span>&gt;Wake up\n&gt;Code\n&gt;Sleep</span></div>`
    const div = document.getElementById('tweet')! as HTMLElement
    const text = '>Wake up\n>Code\n>Sleep'
    const blocks: TranslatableBlock[] = [{ element: div, text }]

    injectLoading(blocks)
    replaceWithTranslation(blocks, ['>醒来\n>写代码\n>睡觉'])

    expect(div.querySelector('br.imp-translate-br')).not.toBeNull()
    const font = div.querySelector<HTMLElement>('font.imp-translate-result')!
    expect(font.textContent).toBe('>醒来\n>写代码\n>睡觉')
    expect(getComputedStyle(font).whiteSpace).toBe('pre-wrap')
  })

  it('applies white-space: pre-wrap on result when only an inner child preserved newlines', () => {
    document.body.innerHTML = `<div id="wrap"><span style="white-space: pre-wrap">Line 1\nLine 2</span> <a href="#">@user</a></div>`
    const div = document.getElementById('wrap')! as HTMLElement
    const text = 'Line 1\nLine 2 @user'
    const blocks: TranslatableBlock[] = [{ element: div, text }]

    injectLoading(blocks)
    replaceWithTranslation(blocks, ['第一行\n第二行 @user'])

    const font = div.querySelector<HTMLElement>('font.imp-translate-result')!
    expect(getComputedStyle(font).whiteSpace).toBe('pre-wrap')
    expect(font.textContent).toBe('第一行\n第二行 @user')
  })

  it('treats whitespace-collapsed match on normal HTML block as noop', () => {
    document.body.innerHTML = `<p id="p">src\n  code</p>`
    const p = document.getElementById('p')! as HTMLElement
    const blocks: TranslatableBlock[] = [{ element: p, text: 'src\n  code' }]

    injectLoading(blocks)
    replaceWithTranslation(blocks, ['src code'])

    expect(p.querySelector('font.imp-translate-result')).toBeNull()
    expect(p.hasAttribute('data-imp-noop')).toBe(true)
  })

  // Regression: new X (2026-12) renders @handles inside a narrow flex slot with
  // `line-clamp-1 wrap-break-word`. When an element with line-clamp/overflow
  // clipping turns out to be a no-op (unchanged or empty translation), keeping
  // data-imp-unclamp/data-imp-unclip active permanently breaks single-line
  // truncation even though no translation was rendered.
  it('restores line-clamp, overflow, and max-height when a block resolves to noop', () => {
    const style = document.createElement('style')
    style.textContent = `
      .narrow-row { overflow: hidden; max-height: 20px; width: 28px; }
      .handle-clamp {
        display: -webkit-box;
        -webkit-line-clamp: 1;
        -webkit-box-orient: vertical;
        overflow: hidden;
        overflow-wrap: break-word;
      }
    `
    document.head.appendChild(style)
    document.body.innerHTML = `
      <div class="narrow-row">
        <span class="handle-clamp">@BHolmesDev</span>
      </div>
    `
    try {
      const row = document.querySelector<HTMLElement>('.narrow-row')!
      const handle = document.querySelector<HTMLElement>('.handle-clamp')!
      const blocks: TranslatableBlock[] = [{ element: handle, text: '@BHolmesDev' }]

      injectLoading(blocks)
      expect(getComputedStyle(handle).webkitLineClamp).toBe('none')
      expect(getComputedStyle(row).overflow).toBe('visible')
      expect(getComputedStyle(row).maxHeight).toBe('none')

      replaceWithTranslation(blocks, ['@BHolmesDev'])

      expect(handle.hasAttribute('data-imp-noop')).toBe(true)
      expect(handle.hasAttribute('data-imp-unclamp')).toBe(false)
      expect(getComputedStyle(handle).webkitLineClamp).toBe('1')
      expect(getComputedStyle(handle).overflow).toBe('hidden')
      expect(getComputedStyle(row).overflow).toBe('hidden')
      expect(getComputedStyle(row).maxHeight).toBe('20px')
    } finally {
      style.remove()
    }
  })

  it('keeps a shared clipping ancestor unclipped when one sibling is noop and another translates', () => {
    document.body.innerHTML = `
      <div id="shared" style="overflow: hidden; max-height: 40px;">
        <div id="a" style="display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden;">Alpha</div>
        <div id="b" style="display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden;">Beta title</div>
      </div>
    `
    const shared = document.getElementById('shared')! as HTMLElement
    const a = document.getElementById('a')! as HTMLElement
    const b = document.getElementById('b')! as HTMLElement
    const blocks: TranslatableBlock[] = [
      { element: a, text: 'Alpha' },
      { element: b, text: 'Beta title' },
    ]

    injectLoading(blocks)
    replaceWithTranslation([blocks[0]], ['Alpha'])
    replaceWithTranslation([blocks[1]], ['贝塔标题'])

    // No-op sibling snaps back to native clamp, while translated sibling and
    // shared ancestor stay unclipped.
    expect(getComputedStyle(a).webkitLineClamp).toBe('1')
    expect(getComputedStyle(a).overflow).toBe('hidden')
    expect(getComputedStyle(b).webkitLineClamp).toBe('none')
    expect(getComputedStyle(b).overflow).toBe('visible')
    expect(getComputedStyle(shared).overflow).toBe('visible')
    expect(getComputedStyle(shared).maxHeight).toBe('none')
  })
})
