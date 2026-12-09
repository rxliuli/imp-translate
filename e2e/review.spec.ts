import type { BrowserContext, Page } from '@playwright/test'
import { test, expect } from './fixtures'
import {
  configureMockProvider,
  getServiceWorker,
  openBackgroundPopup,
} from './helpers'

const DAY_MS = 24 * 60 * 60 * 1000
const USAGE_KEY = 'extport-review-usage'
const STATE_KEY = 'extport-review-state'
const TRANSLATED = '.imp-translate-result:not(.imp-translate-loading)'

async function waitForInitialUsage(context: BrowserContext) {
  const sw = await getServiceWorker(context)
  await sw.evaluate(async (key) => {
    const deadline = Date.now() + 3000
    while (Date.now() < deadline) {
      const existing = (await chrome.storage.local.get(key))[key]
      if (existing) return
      await new Promise((r) => setTimeout(r, 25))
    }
  }, USAGE_KEY)
}

async function seedReviewStorage(
  context: BrowserContext,
  usage: { installedAt: number; actions: number; activeDays?: string[] } | null,
  state?: { status: 'reviewed' | 'dismissed' | 'snoozed'; snoozedUntil?: number; snoozeCount?: number } | null,
) {
  // Wait for onInstalled's async ensureInstalled() write to settle so it
  // cannot clobber our seeded record right after context launch.
  await waitForInitialUsage(context)
  const sw = await getServiceWorker(context)
  await sw.evaluate(
    async ({ usage, state, USAGE_KEY, STATE_KEY }) => {
      if (usage === null) {
        await chrome.storage.local.remove([USAGE_KEY])
      } else {
        await chrome.storage.local.set({
          [USAGE_KEY]: { activeDays: [], ...usage },
        })
      }
      if (state === null) {
        await chrome.storage.sync.remove([STATE_KEY])
        await chrome.storage.local.remove([STATE_KEY])
      } else if (state !== undefined) {
        await chrome.storage.sync.set({ [STATE_KEY]: state })
      }
    },
    { usage, state, USAGE_KEY, STATE_KEY },
  )
}

async function assertCleanResponsiveLayout(page: Page, viewportWidth: number) {
  const region = page.getByRole('region', { name: 'Review Imp Translate' })
  await expect(region).toBeVisible()

  const metrics = await page.evaluate(() => {
    const region = document.querySelector('[role="region"][aria-label="Review Imp Translate"]')!
    const rateBtn = Array.from(region.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Leave a Review',
    )!
    const feedbackBtn = Array.from(region.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Feedback',
    )!
    const closeBtn = region.querySelector('button[aria-label="Close review prompt"]')!
    const heading = region.querySelector('p')!

    const rRegion = region.getBoundingClientRect()
    const rRate = rateBtn.getBoundingClientRect()
    const rFeedback = feedbackBtn.getBoundingClientRect()
    const rClose = closeBtn.getBoundingClientRect()
    const rHeading = heading.getBoundingClientRect()

    const overlap = !(
      rClose.right <= rHeading.left ||
      rClose.left >= rHeading.right ||
      rClose.bottom <= rHeading.top ||
      rClose.top >= rHeading.bottom
    )

    return {
      docScrollWidth: document.documentElement.scrollWidth,
      docClientWidth: document.documentElement.clientWidth,
      regionRight: rRegion.right,
      rateTop: rRate.top,
      feedbackTop: rFeedback.top,
      rateRight: rRate.right,
      feedbackRight: rFeedback.right,
      closeRight: rClose.right,
      headingCloseOverlap: overlap,
    }
  })

  expect(metrics.docScrollWidth).toBeLessThanOrEqual(metrics.docClientWidth + 1)
  expect(metrics.regionRight).toBeLessThanOrEqual(viewportWidth + 1)
  expect(metrics.rateRight).toBeLessThanOrEqual(viewportWidth + 1)
  expect(metrics.feedbackRight).toBeLessThanOrEqual(viewportWidth + 1)
  expect(metrics.closeRight).toBeLessThanOrEqual(viewportWidth + 1)
  // Both action buttons sit on one horizontal row without wrapping.
  expect(Math.abs(metrics.rateTop - metrics.feedbackTop)).toBeLessThanOrEqual(2)
  expect(metrics.headingCloseOverlap).toBe(false)
}

test('review prompt stays hidden on fresh install, ignores auto-continue nav, and appears on the 15th explicit translation', async ({
  context,
  baseURL,
  extensionId,
}) => {
  const options = await context.newPage()
  await options.goto(`chrome-extension://${extensionId}/options.html`)
  await expect(options.getByRole('heading', { name: 'Imp Translate' })).toBeVisible()
  await expect(options.getByRole('region', { name: 'Review Imp Translate' })).toHaveCount(0)

  // Seed 8 days installed and 13 actions — two explicit translations away from showing.
  await seedReviewStorage(context, { installedAt: Date.now() - 8 * DAY_MS, actions: 13 }, null)
  await expect(options.getByRole('region', { name: 'Review Imp Translate' })).toHaveCount(0)

  // Open a real page (active tab) and trigger translation through the popup's
  // background startTab -> startTranslationForTab path (action #14).
  const tab = await context.newPage()
  await tab.goto(baseURL)
  await tab.waitForLoadState('domcontentloaded')
  await configureMockProvider(tab, baseURL)

  const popup = await openBackgroundPopup(context, extensionId)
  await expect(popup.getByRole('region', { name: 'Review Imp Translate' })).toHaveCount(0)
  await popup.getByRole('button', { name: 'Translate Page' }).click()
  await expect(tab.locator(TRANSLATED).first()).toBeVisible({ timeout: 15000 })
  await expect(popup.getByRole('button', { name: 'Show Original' })).toBeVisible({ timeout: 5000 })

  const sw = await getServiceWorker(context)
  await expect
    .poll(
      () => sw.evaluate(async (k) => (await chrome.storage.local.get(k))[k]?.actions, USAGE_KEY),
      { timeout: 5000 },
    )
    .toBe(14)
  await expect(popup.getByRole('region', { name: 'Review Imp Translate' })).toHaveCount(0)
  await expect(options.getByRole('region', { name: 'Review Imp Translate' })).toHaveCount(0)

  // Link navigation auto-continues translation via onDOMContentLoaded — must NOT count as a new user action.
  await tab.click('#link-page2')
  await tab.waitForURL('**/page2')
  await expect(tab.locator(TRANSLATED).first()).toBeVisible({ timeout: 15000 })
  const actionsAfterAutoContinue = await sw.evaluate(
    async (k) => (await chrome.storage.local.get(k))[k]?.actions,
    USAGE_KEY,
  )
  expect(actionsAfterAutoContinue).toBe(14)
  await expect(popup.getByRole('region', { name: 'Review Imp Translate' })).toHaveCount(0)
  await expect(options.getByRole('region', { name: 'Review Imp Translate' })).toHaveCount(0)

  // Restore and explicitly translate again — action #15 pushes usage over the threshold
  // and reactively reveals the card in both open popup and options views.
  await popup.getByRole('button', { name: 'Show Original' }).click()
  await expect(popup.getByRole('button', { name: 'Translate Page' })).toBeVisible({ timeout: 5000 })
  await popup.getByRole('button', { name: 'Translate Page' }).click()

  await expect(popup.getByRole('region', { name: 'Review Imp Translate' })).toBeVisible({
    timeout: 5000,
  })
  await expect(options.getByRole('region', { name: 'Review Imp Translate' })).toBeVisible({
    timeout: 5000,
  })
})

test('close-as-snooze hides both popup and options on 1st close and permanently dismisses on 2nd', async ({
  context,
  extensionId,
}) => {
  await seedReviewStorage(context, { installedAt: Date.now() - 10 * DAY_MS, actions: 15 }, null)

  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${extensionId}/popup.html`)
  const options = await context.newPage()
  await options.goto(`chrome-extension://${extensionId}/options.html`)

  const popupRegion = popup.getByRole('region', { name: 'Review Imp Translate' })
  const optionsRegion = options.getByRole('region', { name: 'Review Imp Translate' })
  await expect(popupRegion).toBeVisible()
  await expect(optionsRegion).toBeVisible()

  // First close snoozes for 14 days and hides both contexts via storage.onChanged.
  await popupRegion.getByRole('button', { name: 'Close review prompt' }).click()
  await expect(popupRegion).toHaveCount(0)
  await expect(optionsRegion).toHaveCount(0)

  const sw = await getServiceWorker(context)
  const afterFirst = await sw.evaluate(
    async (key) => (await chrome.storage.sync.get(key))[key] ?? (await chrome.storage.local.get(key))[key],
    STATE_KEY,
  )
  expect(afterFirst.status).toBe('snoozed')
  expect(afterFirst.snoozeCount).toBe(1)

  // Expire the snooze window; the prompt comes back and 2nd close dismisses permanently.
  await seedReviewStorage(
    context,
    { installedAt: Date.now() - 25 * DAY_MS, actions: 15 },
    { status: 'snoozed', snoozedUntil: Date.now() - 1000, snoozeCount: 1 },
  )
  await expect(optionsRegion).toBeVisible({ timeout: 5000 })

  await optionsRegion.getByRole('button', { name: 'Close review prompt' }).click()
  await expect(optionsRegion).toHaveCount(0)

  const afterSecond = await sw.evaluate(
    async (key) => (await chrome.storage.sync.get(key))[key] ?? (await chrome.storage.local.get(key))[key],
    STATE_KEY,
  )
  expect(afterSecond.status).toBe('dismissed')
})

test('clicking Feedback opens Discord without hiding, and Leave a Review persists reviewed state and opens CWS', async ({
  context,
  extensionId,
}) => {
  await seedReviewStorage(context, { installedAt: Date.now() - 10 * DAY_MS, actions: 15 }, null)

  const options = await context.newPage()
  await options.goto(`chrome-extension://${extensionId}/options.html`)
  const region = options.getByRole('region', { name: 'Review Imp Translate' })
  await expect(region).toBeVisible()

  const [feedbackTab] = await Promise.all([
    context.waitForEvent('page'),
    region.getByRole('button', { name: 'Feedback' }).click(),
  ])
  await expect(feedbackTab).toHaveURL(/discord\.(gg|com\/invite)\/gFhKUthc88/)
  await feedbackTab.close()
  await expect(region).toBeVisible()

  const [reviewTab] = await Promise.all([
    context.waitForEvent('page'),
    region.getByRole('button', { name: 'Leave a Review' }).click(),
  ])

  await expect(region).toHaveCount(0)
  await expect(reviewTab).toHaveURL(
    /chromewebstore\.google\.com\/detail\/imp-translate-bilingual-a\/nmbcckfgobecechfdamananmfnnjbbbd\/reviews/,
  )
  await reviewTab.close()

  const sw = await getServiceWorker(context)
  const state = await sw.evaluate(
    async (key) => (await chrome.storage.sync.get(key))[key] ?? (await chrome.storage.local.get(key))[key],
    STATE_KEY,
  )
  expect(state.status).toBe('reviewed')
})

test('review prompt layout stays single-row with no overflow on narrow popup and mobile options viewports', async ({
  context,
  extensionId,
}) => {
  await seedReviewStorage(context, { installedAt: Date.now() - 10 * DAY_MS, actions: 15 }, null)

  // Narrow desktop popup (288px)
  const popup = await context.newPage()
  await popup.setViewportSize({ width: 288, height: 420 })
  await popup.goto(`chrome-extension://${extensionId}/popup.html`)
  await assertCleanResponsiveLayout(popup, 288)

  // Mobile options page: iPhone SE (320px), iPhone mini (375px), iPhone (390px), desktop (1024px)
  const options = await context.newPage()
  await options.goto(`chrome-extension://${extensionId}/options.html`)
  for (const width of [320, 375, 390, 1024]) {
    await options.setViewportSize({ width, height: 740 })
    await assertCleanResponsiveLayout(options, width)
  }
})
