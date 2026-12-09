import { describe, expect, it } from 'vitest'
import { FEEDBACK_URL, STORE_REVIEW_URLS } from './review'

describe('review prompt config', () => {
  it('configures valid HTTPS review URLs for all four store targets', () => {
    expect(STORE_REVIEW_URLS.chrome).toMatch(
      /^https:\/\/chromewebstore\.google\.com\/detail\/.+\/reviews$/,
    )
    expect(STORE_REVIEW_URLS.edge).toMatch(
      /^https:\/\/microsoftedge\.microsoft\.com\/addons\/detail\/.+\/[a-p]{32}$/,
    )
    expect(STORE_REVIEW_URLS.firefox).toMatch(
      /^https:\/\/addons\.mozilla\.org\/firefox\/addon\/.+\/reviews\/$/,
    )
    expect(STORE_REVIEW_URLS.safari).toMatch(
      /^https:\/\/apps\.apple\.com\/app\/.+\?action=write-review$/,
    )
    expect(FEEDBACK_URL).toMatch(/^https:\/\//)
  })
})
