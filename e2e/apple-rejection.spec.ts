import { test, expect } from './fixtures'
import {
  configureMockProvider,
  setDisplayMode,
  startTranslation,
  stopTranslation,
} from './helpers'

// Apple App Store Connect rejection emails place paragraphs as raw text
// nodes between <br><br> separators inside a single container — no <p>
// wrappers. Same shape appears in many email clients and CMS templates.
//
// E2E sibling to lib/dom.fixtures.test.ts: the unit test verifies
// extractBlocks() output shape; this verifies the user-visible result —
// translations actually injected into a real extension build, structure
// preserved, original page intact, wrap tag is <font> not <span>.
test('Apple-rejection-br: each <br><br> paragraph becomes its own translation', async ({
  context,
  baseURL,
}) => {
  const page = await context.newPage()
  await page.goto(`${baseURL}/apple-rejection-br`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  await expect(
    page.locator('.imp-translate-result:not(.imp-translate-loading)').first(),
  ).toBeVisible({ timeout: 15000 })
  // Let any in-flight chunks settle before counting
  await expect
    .poll(
      async () => page.locator('.imp-translate-result.imp-translate-loading').count(),
      { timeout: 15000 },
    )
    .toBe(0)

  const results = page.locator('.imp-translate-result')
  const texts = await results.allTextContents()

  // 1. Per-paragraph segmentation: many short blocks, not one megablock.
  //    Mirrors lib/dom.fixtures.test.ts bound (>=8) but on the live extension.
  expect(texts.length).toBeGreaterThanOrEqual(8)

  // 2. Wrap tag — translation result element is <font>, not <span>.
  const tagNames = await results.evaluateAll((els) => els.map((el) => el.tagName))
  for (const t of tagNames) expect(t).toBe('FONT')

  // 3. Mock provider prefixes [翻译] — every block went through translation.
  for (const t of texts) expect(t).toContain('[翻译]')

  // 4. No megablock: largest translation stays bounded.
  //    Unit test caps original block text at <800; +[翻译] prefix → <900.
  const maxLen = Math.max(...texts.map((t) => t.length))
  expect(maxLen).toBeLessThan(900)

  // 5. Headings (the <b> tags between <br><br>) land as their own short
  //    blocks, NOT merged with the prose paragraph that follows.
  for (const heading of ['Issue Description', 'Next Steps', 'Resources']) {
    const block = texts.find((t) => t.includes(heading))
    expect(block, `missing translation for "${heading}"`).toBeDefined()
    expect(
      block!.length,
      `"${heading}" merged into a larger block: ${JSON.stringify(block)}`,
    ).toBeLessThan(40)
  }

  // 6. Original page intact — text and link href preserved alongside translations.
  const bodyText = await page.locator('body').innerText()
  expect(bodyText).toContain('Issue Description')
  expect(bodyText).toContain('Next Steps')
  expect(bodyText).toContain('Guideline 2.3.10')
  const linkHref = await page
    .locator('a[href*="developer.apple.com"]')
    .getAttribute('href')
  expect(linkHref).toContain('app-store-connect')
})

// Apple App Store Connect compliance emails wrap the core body in a <pre>
// styled with Helvetica sans-serif + white-space: pre-wrap to preserve \n\n
// paragraph breaks. Verify bilingual translation, clean restore, replace mode,
// and that real <pre><code> blocks stay skipped.
test('Apple-compliance-pre: bilingual mode translates prose <pre> paragraphs and skips code <pre>', async ({
  context,
  baseURL,
}) => {
  const page = await context.newPage()
  await page.goto(`${baseURL}/apple-compliance-pre`)
  await page.waitForLoadState('domcontentloaded')

  await configureMockProvider(page, baseURL)
  await startTranslation(page)

  await expect
    .poll(
      async () => page.locator('.a3s pre .imp-translate-result:not(.imp-translate-loading)').count(),
      { timeout: 15000 },
    )
    .toBe(3)
  await expect
    .poll(
      async () => page.locator('.imp-translate-result.imp-translate-loading').count(),
      { timeout: 15000 },
    )
    .toBe(0)

  const preResults = await page.locator('.a3s pre .imp-translate-result').allTextContents()
  expect(preResults).toHaveLength(3)
  expect(preResults[0]).toContain('[翻译]')
  expect(preResults[0]).toContain('complete compliance check')
  expect(preResults[1]).toContain('Make sure:')
  expect(preResults[2]).toContain('appleid.apple.com')
  expect(preResults[2]).toContain('The photo or scan is straight')

  // Greeting/closing <p> paragraphs also translated, while code <pre> stayed skipped.
  const allResults = await page.locator('.imp-translate-result').allTextContents()
  expect(allResults.some((t) => t.includes('Dear Jane Doe,'))).toBe(true)
  expect(allResults.some((t) => t.includes('The App Store Team'))).toBe(true)
  expect(await page.locator('#code-sample').textContent()).toBe(
    'const shouldNotTranslate = "keep untouched";',
  )
  expect(await page.locator('#code-sample .imp-translate-result').count()).toBe(0)

  // Original link inside <pre> stays intact.
  expect(await page.locator('.a3s pre a').getAttribute('href')).toBe('https://appleid.apple.com')

  // Stopping translation cleanly removes injections and restores original text.
  await stopTranslation(page)
  await expect(page.locator('.imp-translate-result')).toHaveCount(0)
  await expect(page.locator('[data-imp-wrap]')).toHaveCount(0)
  expect(await page.locator('.a3s pre').textContent()).toContain(
    'The information or attachments you provided were not sufficient enough',
  )
})

test('Apple-compliance-pre: replace mode translates prose <pre> in place and restores cleanly', async ({
  context,
  baseURL,
}) => {
  const page = await context.newPage()
  await page.goto(`${baseURL}/apple-compliance-pre`)
  await page.waitForLoadState('domcontentloaded')

  const originalPreText = await page.locator('.a3s pre').textContent()

  await configureMockProvider(page, baseURL)
  await setDisplayMode(context, 'replace')
  await startTranslation(page)

  await expect
    .poll(async () => (await page.locator('.a3s pre').textContent()) ?? '', { timeout: 15000 })
    .toContain('[翻译]')

  const replacedPreText = (await page.locator('.a3s pre').textContent()) ?? ''
  expect(replacedPreText).toContain('complete compliance check')
  expect(replacedPreText).toContain('appleid.apple.com')
  expect(await page.locator('.a3s pre a').getAttribute('href')).toBe('https://appleid.apple.com')
  expect(await page.locator('#code-sample').textContent()).toBe(
    'const shouldNotTranslate = "keep untouched";',
  )

  await stopTranslation(page)
  await expect
    .poll(async () => await page.locator('.a3s pre').textContent(), { timeout: 10000 })
    .toBe(originalPreText)
})
