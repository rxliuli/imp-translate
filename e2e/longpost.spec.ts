import { test, expect } from './fixtures'
import { startTranslation, configureMockProvider, setCustomRules } from './helpers'

// x.com long-form posts render the entire body as ONE flat div with
// white-space:pre-wrap and only inline children — paragraph breaks are
// literal \n\n characters inside span text, with some spans crossing
// paragraph boundaries. The walker must segment on those blank lines and
// translate per paragraph (bilingual interleaving), instead of extracting
// the whole post as a single giant block whose translation lands in one
// blob at the bottom.
test('pre-wrap long post is translated per paragraph', async ({ context, baseURL }) => {
  const page = await context.newPage()
  await page.goto(`${baseURL}/x-longpost`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  // Four paragraphs → four interleaved translations, in document order:
  //   1. the heading span
  //   2. the "first stitch" paragraph (inside a span crossing boundaries)
  //   3. the paragraph containing the inline link
  //   4. the closing paragraph (two lines joined by a single soft \n)
  const results = page.locator('#longpost .imp-translate-result:not(.imp-translate-loading)')
  await expect(results).toHaveCount(4, { timeout: 15000 })

  await expect(results.nth(0)).toContainText('staging ground')
  await expect(results.nth(1)).toContainText('first stitch')
  await expect(results.nth(2)).toContainText('too cautious')
  await expect(results.nth(2)).toContainText('example.com/article')
  // A single \n is a soft line break — both lines stay in one block.
  await expect(results.nth(3)).toContainText('Line one of the closing paragraph')
  await expect(results.nth(3)).toContainText('Line two stays in the same block')

  // Regression guard: the first translation must be just the heading, not
  // the whole post translated as one block.
  await expect(results.nth(0)).not.toContainText('Line two')

  // The original text must remain intact alongside the translations.
  await expect(page.locator('#longpost')).toContainText(
    'The Manila week was not a summit, it was a staging ground for the chronology.',
  )
  await expect(page.locator('#post-link')).toHaveAttribute('href', 'https://example.com/article')
})

// After the collapsed tweet is translated, "Show more" swaps the lead span's
// text for the full post. The rescan must re-split it, translate the new
// paragraphs, keep the lead's translation with the lead, and drop the stale
// clone left over from the collapsed render (React never removes it).
test('paragraphs revealed by "Show more" are translated after the split', async ({ context, baseURL }) => {
  const page = await context.newPage()
  await page.goto(`${baseURL}/x-showmore`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  const done = '.imp-translate-result:not(.imp-translate-loading)'
  await expect(page.locator(`#tweet ${done}`)).toHaveCount(2, { timeout: 15000 })
  await expect(page.locator(`#lead ${done}`)).toContainText('Opening paragraph')

  await page.click('#show-more')

  await expect(page.locator(`#tweet ${done}`)).toHaveCount(3, { timeout: 15000 })
  const texts = await page.locator(`#tweet ${done}`).allTextContents()
  // Document order: lead, tail (full), third.
  expect(texts.map((t) => t.replace(/^\[翻译\]\s*/, '').slice(0, 9))).toEqual([
    'Opening p', 'Collapsed', 'Third par',
  ])
  expect(texts[1]).toContain('continues here')
  // The lead keeps exactly its own translation, in place.
  await expect(page.locator(`#lead ${done}`)).toHaveCount(1)
  await expect(page.locator(`#lead ${done}`)).not.toContainText('Collapsed')
  // No stale duplicate of the collapsed tail (nor its t.co link) survives.
  const tweetText = await page.locator('#tweet').textContent()
  expect(tweetText).not.toContain('https://t.co/abc')
  expect(tweetText!.match(/Collapsed tail/g)).toHaveLength(2) // original + its translation
})

// Same, but the truncated text had no blank line, so the collapsed tweet was
// translated as ONE block with the mark on the tweetText div itself. After
// "Show more" the div's text has paragraph breaks: it must be re-segmented,
// not retranslated as a single block that lands in one blob at the bottom.
test('"Show more" on a tweet translated as one block re-segments it per paragraph', async ({ context, baseURL }) => {
  const page = await context.newPage()
  await page.goto(`${baseURL}/x-showmore-nosplit`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  const done = '.imp-translate-result:not(.imp-translate-loading)'
  await expect(page.locator(`#tweet ${done}`)).toHaveCount(1, { timeout: 15000 })
  await expect(page.locator('#tweet')).toHaveAttribute('data-imp-translated', 'true')

  await page.click('#show-more')

  await expect(page.locator(`#tweet ${done}`)).toHaveCount(3, { timeout: 15000 })
  const texts = await page.locator(`#tweet ${done}`).allTextContents()
  expect(texts.map((t) => t.replace(/^\[翻译\]\s*/, '').slice(0, 9))).toEqual([
    'Following', 'Most roya', 'They have',
  ])
  // Per-paragraph, not one blob: no single result contains two paragraphs.
  expect(texts.some((t) => t.includes('Following') && t.includes('Most royal'))).toBe(false)
  // The div is no longer the (single) marked block.
  await expect(page.locator('#tweet')).not.toHaveAttribute('data-imp-translated', 'true')
  const tweetText = await page.locator('#tweet').textContent()
  expect(tweetText).not.toContain('https://t.co/xyz')
})

// X's XDS redesign unmounts the collapsed lead <span> and <button>Show more</button>
// and appends a fresh expanded <span>. The orphaned \n\n separator and tail clone
// left from the collapsed split must be removed so the expanded post neither
// starts with stray blank lines nor glues the first paragraph onto the old tail.
test('"Show more" remounting a fresh span drops orphaned split clones and translates cleanly', async ({
  context,
  baseURL,
}) => {
  const page = await context.newPage()
  await page.goto(`${baseURL}/x-showmore-remount`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  const done = '.imp-translate-result:not(.imp-translate-loading)'
  await expect(page.locator(`#tweet ${done}`).first()).toBeVisible({ timeout: 15000 })

  await page.click('#show-more')

  await expect(page.locator('#expanded')).toBeVisible({ timeout: 5000 })
  await expect
    .poll(async () => (await page.locator(`#tweet ${done}`).allTextContents()).join('\n'), {
      timeout: 15000,
    })
    .toContain('Write frequency matters even more')

  const tweetText = (await page.locator('#tweet').textContent()) ?? ''
  // No orphaned leading blank lines and no stale clone concatenated before the new span.
  expect(tweetText.startsWith('\n')).toBe(false)
  expect(tweetText).not.toContain('~/.grokFolders')
  // Paths block appears once (not duplicated by an orphaned collapsed clone).
  expect(tweetText.match(/~\/Library\/Caches/g)).toHaveLength(2) // original + mock [翻译]
  // Clean per-paragraph splits without reparenting React's text node in <font data-imp-wrap>.
  await expect(page.locator('#tweet [data-imp-wrap]')).toHaveCount(0)

  // Clicking "Show original" remounts the expanded span a second time — chained
  // split clones from the first expansion must also be cleaned up cleanly.
  await page.click('#toggle-original')
  await expect(page.locator('#original-expanded')).toBeVisible({ timeout: 5000 })
  await expect
    .poll(async () => (await page.locator(`#tweet ${done}`).allTextContents()).join('\n'), {
      timeout: 15000,
    })
    .toContain('Original closing paragraph about SSD writes')

  const toggledText = (await page.locator('#tweet').textContent()) ?? ''
  expect(toggledText.startsWith('\n')).toBe(false)
  expect(toggledText).not.toContain('Write frequency matters')
  expect(toggledText.match(/~\/Library\/Caches/g)).toHaveLength(2)
  await expect(page.locator('#tweet [data-imp-wrap]')).toHaveCount(0)
})

// Same remount flow under an X-like button-skip rule (`imp.test##button`), where
// the collapsed tail clone sits directly under #tweet instead of inside a wrap.
test('"Show more" remount under button-skip rule drops direct-child split clones cleanly', async ({
  context,
  baseURL,
}) => {
  const impBase = baseURL.replace('127.0.0.1', 'imp.test')
  const page = await context.newPage()
  await page.goto(`${impBase}/x-showmore-remount`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await setCustomRules(context, 'imp.test##button')
  await startTranslation(page)

  const done = '.imp-translate-result:not(.imp-translate-loading)'
  await expect(page.locator(`#tweet ${done}`)).toHaveCount(2, { timeout: 15000 })
  await expect(page.locator('#tweet [data-imp-wrap]')).toHaveCount(0)

  await page.click('#show-more')
  await expect(page.locator('#expanded')).toBeVisible({ timeout: 5000 })
  await expect(page.locator(`#tweet ${done}`)).toHaveCount(3, { timeout: 15000 })

  const tweetText = (await page.locator('#tweet').textContent()) ?? ''
  expect(tweetText.startsWith('\n')).toBe(false)
  expect(tweetText).not.toContain('~/.grokFolders')
  expect(tweetText.match(/~\/Library\/Caches/g)).toHaveLength(2)
  await expect(page.locator('#tweet [data-imp-wrap]')).toHaveCount(0)
})

// Single-newline pre-wrap posts (e.g. X greentext lists) stay one block and
// must preserve every line break through translation — both in the translated
// text and in rendered layout — while ordinary HTML formatting newlines in a
// white-space:normal <p> collapse before reaching the translator.
test('multi-line pre-wrap tweet preserves line breaks and separates short multi-line blocks with <br>', async ({
  context,
  baseURL,
}) => {
  const page = await context.newPage()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${baseURL}/x-multiline`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  const done = '.imp-translate-result:not(.imp-translate-loading)'
  await expect(page.locator(`#tweet ${done}`)).toHaveCount(1, { timeout: 15000 })
  await expect(page.locator(`#short-multiline ${done}`)).toHaveCount(1, { timeout: 15000 })
  await expect(page.locator(`#formatted-html ${done}`)).toHaveCount(1, { timeout: 15000 })

  const tweetResult = page.locator(`#tweet ${done}`)
  const tweetText = await tweetResult.textContent()
  expect(tweetText?.split('\n')).toHaveLength(7)
  // Rendered box must span at least 7 lines (7 * 24px = 168px), proving the
  // line breaks actually lay out on separate lines rather than collapsing.
  const tweetHeight = await tweetResult.evaluate((el) => el.getBoundingClientRect().height)
  expect(tweetHeight).toBeGreaterThanOrEqual(7 * 20)

  // Short (<= 40 char) multi-line pre-wrap block still gets a <br> separator.
  await expect(page.locator('#short-multiline br.imp-translate-br')).toHaveCount(1)
  const shortText = await page.locator(`#short-multiline ${done}`).textContent()
  expect(shortText?.split('\n')).toHaveLength(3)

  // Ordinary white-space:normal <p> collapses source-formatting newlines before
  // translation so translators never split a wrapped sentence mid-line.
  const normalText = await page.locator(`#formatted-html ${done}`).textContent()
  expect(normalText).not.toContain('\n')
  expect(normalText).toBe('[翻译] This ordinary paragraph wraps across two lines in source HTML.')
})
