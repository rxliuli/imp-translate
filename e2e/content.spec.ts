import { test, expect } from './fixtures'
import { startTranslation, stopTranslation, configureMockProvider } from './helpers'

test('content script translates page', async ({ context, baseURL }) => {
  const page = await context.newPage()
  await page.goto(baseURL)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  const translatedEl = page.locator('.imp-translate-result:not(.imp-translate-loading)').first()
  await expect(translatedEl).toBeVisible({ timeout: 15000 })

  const text = await translatedEl.textContent()
  expect(text).toBeTruthy()
  expect(text).toContain('[翻译]')

  await expect(page.locator('h1').first()).toContainText('Home Page')
})

test('translates content revealed by inner container scroll', async ({ context, baseURL }) => {
  const page = await context.newPage()
  await page.goto(`${baseURL}/inner-scroll`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  await expect(page.locator('.imp-translate-result:not(.imp-translate-loading)').first()).toBeVisible({
    timeout: 15000,
  })

  const bottomMsg = page.locator('#bottom-msg')
  await expect(bottomMsg.locator('.imp-translate-result')).toHaveCount(0)

  await page.evaluate(() => {
    const container = document.getElementById('scroll-container')!
    container.scrollTop = container.scrollHeight
  })

  const bottomTranslation = bottomMsg.locator('.imp-translate-result:not(.imp-translate-loading)')
  await expect(bottomTranslation).toBeVisible({ timeout: 15000 })
  await expect(bottomTranslation).toContainText('[翻译]')
})

test('re-translates when text content changes dynamically', async ({ context, baseURL }) => {
  const page = await context.newPage()
  await page.goto(`${baseURL}/dynamic-text`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  const tweet = page.locator('#tweet')
  const result = tweet.locator('.imp-translate-result:not(.imp-translate-loading)')
  await expect(result).toBeVisible({ timeout: 15000 })

  const firstTranslation = await result.textContent()
  expect(firstTranslation).toContain('[翻译] This is a truncated message')

  await page.waitForTimeout(1000)
  await page.click('#show-more')

  await expect(result).toContainText('after expanding', { timeout: 15000 })
})

test('does not flicker when element is redrawn with same text', async ({ context, baseURL }) => {
  const page = await context.newPage()
  await page.goto(baseURL)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  const result = page.locator('.imp-translate-result:not(.imp-translate-loading)').first()
  await expect(result).toBeVisible({ timeout: 15000 })
  const translation = await result.textContent()

  // Simulate framework redraw: replace element innerHTML then restore (same text)
  await page.evaluate(() => {
    const p = document.querySelector('p')!
    const text = p.childNodes[0].textContent!
    p.childNodes[0].textContent = text
  })

  // Wait for debounce to settle
  await page.waitForTimeout(500)

  // Translation should still be present and unchanged — no loading flash
  await expect(result).toBeVisible()
  await expect(result).toHaveText(translation!)
  await expect(page.locator('.imp-translate-loading')).toHaveCount(0)
})

test('SPA navigation preserves existing translations', async ({ context, baseURL }) => {
  const page = await context.newPage()
  await page.goto(baseURL)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  const h1Result = page.locator('h1 .imp-translate-result:not(.imp-translate-loading)')
  await expect(h1Result).toBeVisible({ timeout: 15000 })
  const h1Translation = await h1Result.textContent()

  // SPA navigate — h1 keeps same text, p gets new text
  await page.evaluate(() => {
    history.pushState(null, '', '/new-page')
    document.querySelector('p')!.textContent = 'Brand new paragraph after navigation.'
  })

  // h1 translation should stay (no flicker)
  await expect(h1Result).toBeVisible()
  await expect(h1Result).toHaveText(h1Translation!)

  // new p should get translated
  const pResult = page.locator('p .imp-translate-result:not(.imp-translate-loading)')
  await expect(pResult).toContainText('Brand new paragraph', { timeout: 15000 })
})

// Reddit wraps details content in a height-animator that hides content when collapsed.
// Native <details> children still report offsetHeight>0 in Chromium (content-visibility),
// so this test uses display:none which is the reliable way to hide content from isHidden.
// TV Tropes folder pattern: clicking a label toggles a CSS class, and a CSS
// rule unhides sibling content. No DOM mutation, no <details> toggle event,
// no inline style change on the content itself — purely class-driven. The
// global click listener catches this by triggering a delayed rescan.
test('class-toggle expanded content is translated', async ({ context, baseURL }) => {
  const page = await context.newPage()
  await page.goto(`${baseURL}/folder-class-toggle`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  // Intro paragraph translates immediately
  await expect(
    page.locator('.imp-translate-result:not(.imp-translate-loading)').first(),
  ).toBeVisible({ timeout: 15000 })

  // Hidden content has no translation yet
  const hidden = page.locator('#hidden-text')
  await expect(hidden.locator('.imp-translate-result')).toHaveCount(0)

  // Click label — only a class flips, no other mutation
  await page.locator('#label').click()

  const contentTranslation = hidden.locator(
    '.imp-translate-result:not(.imp-translate-loading)',
  )
  await expect(contentTranslation).toBeVisible({ timeout: 15000 })
  await expect(contentTranslation).toContainText('[翻译]')
})

test('details element content is translated when expanded', async ({ context, baseURL }) => {
  const page = await context.newPage()
  await page.goto(`${baseURL}/details`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  await expect(page.locator('.imp-translate-result:not(.imp-translate-loading)').first()).toBeVisible({
    timeout: 15000,
  })

  const ruleText = page.locator('#rule-text')
  await expect(ruleText.locator('.imp-translate-result')).toHaveCount(0)

  await page.locator('summary').click()

  const contentTranslation = ruleText.locator('.imp-translate-result:not(.imp-translate-loading)')
  await expect(contentTranslation).toBeVisible({ timeout: 15000 })
  await expect(contentTranslation).toContainText('[翻译]')
})

// Twitter timeline scenario: translate first, then click "Show more" which
// appends an @mention link as a sibling of the originally-truncated <span>.
// findInjectionPoint drilled into the span at translation time, so the <font>
// would be stuck before the new link unless retranslateElement repositions it.
// Regression test for the case demonstrated on
// https://x.com/MarioNawfal/status/2049040672083345418 viewed via T3chFalcon's timeline.
test('repositions translation when block gains new siblings after translation', async ({ context, baseURL }) => {
  const page = await context.newPage()
  await page.goto(`${baseURL}/sibling-after-translate`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  const block = page.locator('#block')
  const result = block.locator('.imp-translate-result:not(.imp-translate-loading)')
  await expect(result).toBeVisible({ timeout: 15000 })

  // Initial: findInjectionPoint drilled into the only child span
  const initialParentId = await result.evaluate((el) => el.parentElement?.id)
  expect(initialParentId).toBe('text')

  // Append a sibling div — simulates "Show more" expanding a tweet
  await page.click('#add-mention')

  // Recheck retranslates with new text including @user
  await expect(result).toContainText('@user', { timeout: 15000 })

  // After repositioning: <font> must be a direct child of #block
  const finalParentId = await result.evaluate((el) => el.parentElement?.id)
  expect(finalParentId).toBe('block')

  // And it must come after the new mention wrapper
  const order = await page.evaluate(() => {
    const block = document.getElementById('block')!
    const children = Array.from(block.children)
    const mentionIndex = children.findIndex((c) => c.id === 'mention-wrapper')
    const fontIndex = children.findIndex((c) => c.classList.contains('imp-translate-result'))
    return { mentionIndex, fontIndex }
  })
  expect(order.fontIndex).toBeGreaterThan(order.mentionIndex)

  // The originally-injected separator inside the span must be cleaned up
  const leftoverBr = await page.locator('#text br.imp-translate-br').count()
  expect(leftoverBr).toBe(0)
})

test('translates content that renders after being added to DOM', async ({ context, baseURL }) => {
  const page = await context.newPage()
  await page.goto(`${baseURL}/delayed-render`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  await expect(page.locator('.imp-translate-result:not(.imp-translate-loading)').first()).toBeVisible({
    timeout: 15000,
  })

  const lazyText = page.locator('#lazy-text')
  await expect(lazyText).toHaveCount(0)

  await page.click('#load-content')

  const lazyTranslation = lazyText.locator('.imp-translate-result:not(.imp-translate-loading)')
  await expect(lazyTranslation).toBeVisible({ timeout: 15000 })
  await expect(lazyTranslation).toContainText('[翻译]')
})

test('content script restores original page', async ({ context, baseURL }) => {
  const page = await context.newPage()
  await page.goto(baseURL)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)
  await expect(page.locator('.imp-translate-result:not(.imp-translate-loading)').first()).toBeVisible({
    timeout: 15000,
  })

  await stopTranslation(page)

  await expect(page.locator('.imp-translate-result')).toHaveCount(0)
  await expect(page.locator('h1')).toContainText('Home Page')
})

test('re-translates after language switch (stop + start)', async ({ context, baseURL }) => {
  const page = await context.newPage()
  await page.goto(baseURL)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  // Wait for first translation to appear
  const translated = page.locator('.imp-translate-result:not(.imp-translate-loading)').first()
  await expect(translated).toBeVisible({ timeout: 15000 })
  await expect(translated).toContainText('[翻译]')

  // Simulate language switch: stop then start with a different language.
  // This mirrors what popup's langChangeMutation does on language change
  // (helpers do the same steps the background's start/stopTranslationForTab do).
  await stopTranslation(page)
  await startTranslation(page, 'ja')

  // After language switch, translations should still be visible
  // (regression guard: stop + start should not leave the page untranslated)
  await expect(translated).toBeVisible({ timeout: 15000 })
  await expect(translated).toContainText('[翻译]')
})

// Regression: SPA frameworks (React, Reddit's Lit components) hydrate
// progressively — elements exist in the DOM but start with display:none,
// then become visible once rendering completes. The initial extractBlocks
// skips them (isHidden returns true). Changing style.display is an
// attribute mutation, which MutationObserver (childList/characterData only)
// doesn't observe, so without a delayed rescan the element is never found.
test('translates elements hidden during initial scan that become visible later', async ({ context, baseURL }) => {
  const page = await context.newPage()
  await page.goto(`${baseURL}/deferred-visible`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  // Sanity: visible content translates normally
  await expect(
    page.locator('.imp-translate-result:not(.imp-translate-loading)').first(),
  ).toBeVisible({ timeout: 15000 })

  // Hidden content must NOT be translated yet
  const deferredText = page.locator('#deferred-text')
  await expect(deferredText.locator('.imp-translate-result')).toHaveCount(0)

  // Simulate SPA hydration: make element visible via style change.
  // This is a pure attribute mutation — MutationObserver (childList +
  // characterData only) won't fire, so only a proactive rescan can find it.
  await page.evaluate(() => {
    document.getElementById('deferred')!.style.display = 'block'
  })

  // The delayed rescan (setTimeout 1000ms in startTranslation) should
  // discover the newly-visible content and translate it.
  const deferredTranslation = deferredText.locator('.imp-translate-result:not(.imp-translate-loading)')
  await expect(deferredTranslation).toBeVisible({ timeout: 15000 })
  await expect(deferredTranslation).toContainText('[翻译]')
})

test('does not adopt stylesheets into shadow roots that receive no translation', async ({ context, baseURL }) => {
  const page = await context.newPage()
  await page.goto(`${baseURL}/shadow-roots`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  // Wait until the light-DOM paragraph, the slotted host text and the shadow
  // paragraph are all translated, so every injection path has run.
  const done = '.imp-translate-result:not(.imp-translate-loading)'
  await expect(page.locator(`p ${done}`).first()).toBeVisible({ timeout: 15000 })
  await expect(page.locator(`#frag ${done}`)).toBeVisible({ timeout: 15000 })
  await expect(page.locator(`#card #inner ${done}`)).toBeVisible({ timeout: 15000 })

  const styles = await page.evaluate(() => {
    const has = (id: string) => {
      const root = document.getElementById(id)!.shadowRoot!
      return root.adoptedStyleSheets.length > 0 || root.querySelector('#imp-translate-style') !== null
    }
    return { tip1: has('tip1'), tip2: has('tip2'), frag: has('frag'), card: has('card') }
  })
  // Roots that get no translation *inside them* must be left untouched (the
  // <x-frag> translation is slotted light DOM, styled by the document sheet).
  // Dark Reader watches adoptedStyleSheets on every shadow root and re-renders
  // on each change — GitHub has ~200 such hosts.
  expect(styles).toEqual({ tip1: false, tip2: false, frag: false, card: true })
})

// Regression: YouTube homepage titles use `-webkit-line-clamp: 2; overflow: hidden; max-height: 4.4rem`
// and overwrite `el.style.cssText` on card hover/leave. Inline style overrides
// get wiped out, clipping the translation below `max-height: 44px`.
test('translation stays unclipped when page overwrites style.cssText on hover', async ({
  context,
  baseURL,
}) => {
  const page = await context.newPage()
  await page.goto(`${baseURL}/style-csstext-clamped`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  const title = page.locator('#video-title')
  const result = title.locator('.imp-translate-result:not(.imp-translate-loading)')
  await expect(result).toBeVisible({ timeout: 15000 })

  const checkUnclipped = async () =>
    await page.evaluate(() => {
      const a = document.getElementById('video-title')!
      const font = a.querySelector<HTMLElement>('.imp-translate-result')!
      const cs = getComputedStyle(a)
      const aRect = a.getBoundingClientRect()
      const fRect = font.getBoundingClientRect()
      return {
        overflow: cs.overflow,
        maxHeight: cs.maxHeight,
        clipped: a.scrollHeight > a.clientHeight + 1,
        fontInsideBox: fRect.bottom <= aRect.bottom + 1,
      }
    })

  expect(await checkUnclipped()).toEqual({
    overflow: 'visible',
    maxHeight: 'none',
    clipped: false,
    fontInsideBox: true,
  })

  // Hover card → triggers `title.style.cssText = 'color: ...'`
  await page.locator('#video-card').hover()
  expect(await checkUnclipped()).toEqual({
    overflow: 'visible',
    maxHeight: 'none',
    clipped: false,
    fontInsideBox: true,
  })

  // Move pointer away → triggers `title.style.cssText = ''`
  await page.mouse.move(0, 0)
  expect(await checkUnclipped()).toEqual({
    overflow: 'visible',
    maxHeight: 'none',
    clipped: false,
    fontInsideBox: true,
  })

  // Restoring original page cleanly restores native clipping
  await stopTranslation(page)
  const restored = await page.evaluate(() => {
    const a = document.getElementById('video-title')!
    const cs = getComputedStyle(a)
    return { overflow: cs.overflow, maxHeight: cs.maxHeight }
  })
  expect(restored).toEqual({ overflow: 'hidden', maxHeight: '44px' })
})

// Regression: YouTube's Polymer ShadyDOM <yt-formatted-string> tracks only its
// own text nodes, not extension-injected <br>/<font>. On SPA navigation into a
// video (or switching videos), ShadyDOM removes the old text node and appends a
// new text node at the end, leaving <br><font> stranded before the original text.
test('repositions translation after original text when ShadyDOM rewrites text node in same parent', async ({
  context,
  baseURL,
}) => {
  const page = await context.newPage()
  await page.goto(`${baseURL}/shady-text-rewrite`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  const title = page.locator('#video-title')
  const result = title.locator('.imp-translate-result:not(.imp-translate-loading)')
  await expect(result).toBeVisible({ timeout: 15000 })
  await expect(result).toContainText('My Little Pony')

  const getOrder = async () =>
    await page.evaluate(() => {
      const el = document.getElementById('video-title')!
      const nodes = Array.from(el.childNodes)
      const textIdx = nodes.findIndex((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())
      const brIdx = nodes.findIndex(
        (n) => n.nodeType === Node.ELEMENT_NODE && (n as Element).classList.contains('imp-translate-br'),
      )
      const fontIdx = nodes.findIndex(
        (n) => n.nodeType === Node.ELEMENT_NODE && (n as Element).classList.contains('imp-translate-result'),
      )
      return { textIdx, brIdx, fontIdx, brCount: el.querySelectorAll('br.imp-translate-br').length }
    })

  expect(await getOrder()).toEqual({ textIdx: 0, brIdx: 1, fontIdx: 2, brCount: 1 })

  // Case 1: SPA navigation refreshes the same title via ShadyDOM textContent rewrite.
  await page.click('#rewrite-same')
  await expect
    .poll(getOrder, { timeout: 5000 })
    .toEqual({ textIdx: 0, brIdx: 1, fontIdx: 2, brCount: 1 })
  await expect(result).toContainText('My Little Pony')

  // Case 2: SPA navigation switches to a different video reusing <yt-formatted-string>.
  await page.click('#rewrite-different')
  await expect(result).toContainText('Building a Fast Browser Extension', { timeout: 15000 })
  await expect
    .poll(getOrder, { timeout: 5000 })
    .toEqual({ textIdx: 0, brIdx: 1, fontIdx: 2, brCount: 1 })
})

// Regression: Google Calendar's Soy / Incremental DOM agenda list re-patches
// the whole [role="main"] subtree in place when clicking a task — reusing every
// host element (so data-imp-translated / data-imp-text stay intact) while
// clearing all trailing non-template child nodes (<br>, ' ', <font>).
test('recovers bilingual translations stripped by Incremental DOM re-render', async ({
  context,
  baseURL,
}) => {
  const page = await context.newPage()
  await page.goto(`${baseURL}/incremental-dom`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  const headerResult = page.locator('#header-range .imp-translate-result:not(.imp-translate-loading)')
  const alldayResult = page.locator('#allday-1 .imp-translate-result:not(.imp-translate-loading)')
  const task1Result = page.locator('#task-1 .imp-translate-result:not(.imp-translate-loading)')
  const task2Result = page.locator('#task-2 .imp-translate-result:not(.imp-translate-loading)')
  const lookMoreResult = page.locator('#look-more-wrap .imp-translate-result:not(.imp-translate-loading)')

  await expect(headerResult).toContainText('[翻译]', { timeout: 15000 })
  await expect(alldayResult).toContainText('[翻译] All day')
  await expect(task1Result).toContainText('[翻译] [SEO] 2-week check')
  await expect(task2Result).toContainText('[翻译] Review twitter-filter')
  await expect(lookMoreResult).toContainText('[翻译] Look for more')
  // Chinese text skipped by language detection stays untouched.
  await expect(page.locator('#lunar-1 .imp-translate-result')).toHaveCount(0)

  const logBefore = (await (await page.request.get(`${baseURL}/mock/log`)).json()).length

  // Click task 1: Incremental DOM strips every injected <br>/<font> inside
  // #agenda while opening #task-dialog.
  await page.click('#task-1')

  await expect(
    page.locator('#dialog-body .imp-translate-result:not(.imp-translate-loading)'),
  ).toContainText('[翻译] Task details view number 1', { timeout: 15000 })
  await expect(alldayResult).toContainText('[翻译] All day', { timeout: 5000 })
  await expect(task1Result).toContainText('[翻译] [SEO] 2-week check', { timeout: 5000 })
  await expect(task2Result).toContainText('[翻译] Review twitter-filter', { timeout: 5000 })
  await expect(lookMoreResult).toContainText('[翻译] Look for more', { timeout: 5000 })
  await expect(page.locator('#lunar-1 .imp-translate-result')).toHaveCount(0)
  // No duplicate <br> nodes left behind after recovery.
  await expect(page.locator('#task-1 br.imp-translate-br')).toHaveCount(1)

  // Stripped #agenda blocks must recover from memory without extra translate requests.
  const logAfterFirst = (await (await page.request.get(`${baseURL}/mock/log`)).json()) as {
    texts: string[]
  }[]
  const agendaTextsReRequested = logAfterFirst
    .slice(logBefore)
    .flatMap((entry) => entry.texts)
    .filter((t) => t.includes('All day') || t.includes('2-week check') || t.includes('twitter-filter'))
  expect(agendaTextsReRequested).toEqual([])

  // Clicking a second task strips and recovers cleanly again.
  await page.click('#task-2')
  await expect(
    page.locator('#dialog-body .imp-translate-result:not(.imp-translate-loading)'),
  ).toContainText('[翻译] Task details view number 2', { timeout: 15000 })
  await expect(task1Result).toContainText('[翻译] [SEO] 2-week check', { timeout: 5000 })
  await expect(task2Result).toContainText('[翻译] Review twitter-filter', { timeout: 5000 })
  await expect(alldayResult).toContainText('[翻译] All day', { timeout: 5000 })

  await stopTranslation(page)
  await expect(page.locator('.imp-translate-result')).toHaveCount(0)
})

test('gives up when a hostile page continuously strips bilingual translations', async ({
  context,
  baseURL,
}) => {
  const page = await context.newPage()
  const debugLogs: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'debug') debugLogs.push(msg.text())
  })
  await page.goto(`${baseURL}/incremental-dom-loop`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  await expect
    .poll(
      () =>
        debugLogs.find((w) =>
          w.includes('translation keeps being removed by the page'),
        ),
      { timeout: 15000 },
    )
    .toBeTruthy()
  // Once it gives up, it stops fighting the page and logs only once.
  await page.waitForTimeout(1000)
  expect(
    debugLogs.filter((w) => w.includes('translation keeps being removed by the page')),
  ).toHaveLength(1)
  await expect(page.locator('#strip-loop .imp-translate-result')).toHaveCount(0)
})
