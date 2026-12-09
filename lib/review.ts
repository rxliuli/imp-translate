import { createReviewPrompt, type StoreReviewUrls } from '@extport/sdk/review'

export const FEEDBACK_URL = 'https://discord.gg/gFhKUthc88'

export const STORE_REVIEW_URLS: StoreReviewUrls = {
  chrome:
    'https://chromewebstore.google.com/detail/imp-translate-bilingual-a/nmbcckfgobecechfdamananmfnnjbbbd/reviews',
  edge: 'https://microsoftedge.microsoft.com/addons/detail/imp-translate/fdmigggpfhlaimjhbjfdohbbbcdnepbo',
  firefox: 'https://addons.mozilla.org/firefox/addon/imp-translate/reviews/',
  safari: 'https://apps.apple.com/app/imp-translate/id6764317525?action=write-review',
}

// Default thresholds: 7 install days + 15 explicit page translations.
export const reviewPrompt = createReviewPrompt({
  urls: STORE_REVIEW_URLS,
})
