import { useReviewPrompt } from '@extport/sdk/react'
import { Star, X } from 'lucide-react'
import { browser } from 'wxt/browser'

import { Button } from '@/components/ui/button'
import { FEEDBACK_URL, reviewPrompt } from '@/lib/review'

async function openExternalUrl(url: string): Promise<void> {
  if (typeof browser !== 'undefined' && browser.tabs?.create) {
    await browser.tabs.create({ url })
    return
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}

export function ReviewPrompt() {
  const { visible, reviewUrl } = useReviewPrompt(reviewPrompt)

  if (!visible || !reviewUrl) {
    return null
  }

  async function handleRate() {
    // Persist before opening the tab — in browser popups, browser.tabs.create
    // focuses the new tab and immediately tears down the popup context.
    await reviewPrompt.markReviewed()
    try {
      await openExternalUrl(reviewUrl!)
    } catch (error) {
      console.error('[imp-translate] failed to open store review URL:', error)
    }
  }

  async function handleFeedback() {
    try {
      await openExternalUrl(FEEDBACK_URL)
    } catch (error) {
      console.error('[imp-translate] failed to open feedback URL:', error)
    }
  }

  return (
    <div className="@container w-full">
      <div
        role="region"
        aria-label="Review Imp Translate"
        className="bg-card text-card-foreground relative flex flex-col gap-2.5 rounded-lg border p-3 @sm:gap-3 @sm:px-4 @sm:py-3.5"
      >
        <div className="flex items-start gap-2.5 pr-8 pointer-coarse:pr-9 @sm:gap-3">
          <Star
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-amber-500 @sm:size-5"
          />
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="text-sm font-medium leading-tight">
              Enjoying Imp Translate?
            </p>
            <p className="text-muted-foreground text-xs leading-relaxed @sm:text-sm">
              Built by an indie dev. If it helps you read across languages, a
              quick store review really helps!
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 @sm:pl-8">
          <Button
            size="sm"
            className="h-7 px-2.5 text-xs pointer-coarse:h-9 pointer-coarse:px-3 @sm:h-8 @sm:px-3 @sm:text-sm touch-manipulation"
            onClick={() => void handleRate()}
          >
            Leave a Review
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-xs pointer-coarse:h-9 pointer-coarse:px-3 @sm:h-8 @sm:px-3 @sm:text-sm touch-manipulation"
            onClick={() => void handleFeedback()}
          >
            Feedback
          </Button>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => void reviewPrompt.snooze()}
          aria-label="Close review prompt"
          title="Close"
          className="absolute top-1.5 right-1.5 size-7 pointer-coarse:size-8 @sm:top-2 @sm:right-2 @sm:size-8 touch-manipulation"
        >
          <X className="size-3.5 @sm:size-4" />
        </Button>
      </div>
    </div>
  )
}
