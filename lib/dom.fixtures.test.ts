import { describe, expect, it, beforeEach } from 'vitest'
import { extractBlocks } from './dom'
import npmVistaReadme from './__fixtures__/npm-vista-readme.html?raw'
import appleRejectionBr from './__fixtures__/apple-rejection-br.html?raw'
import appleRejectionNewlines from './__fixtures__/apple-rejection-newlines.html?raw'
import appleCompliancePreEmail from './__fixtures__/apple-compliance-pre-email.html?raw'
import grokResponseParagraphs from './__fixtures__/grok-response-paragraphs.html?raw'
import redditNotifications from './__fixtures__/reddit-notifications.html?raw'
import githubIssuesList from './__fixtures__/github-issues-list.html?raw'
import githubDashboard from './__fixtures__/github-dashboard.html?raw'
import builtinRulesRaw from '@/lib/rules.txt?raw'
import { matchRulesForUrl, parseRules } from './rules'

// Count net Elements inserted into a subtree by running fn().
// Catches "extractBlocks created 100x more nodes than blocks" regressions —
// the failure mode that turns into runaway mutation observer loops on real
// pages. We assert mutation count is bounded by block count.
function nodeCountDelta(root: Element, fn: () => void): number {
  const before = root.querySelectorAll('*').length
  fn()
  const after = root.querySelectorAll('*').length
  return after - before
}

// Count getComputedStyle calls during fn(). Each call may force a sync style
// recalc when DOM mutations are pending — the exact mechanism that pinned
// CPU at 100% on Twitter when newline preprocessing was naive. This counter
// catches any new code path that introduces O(N) getComputedStyle calls in
// the walker hot path.
//
// Note: only valid in vitest browser mode (no isolated world). In a real
// extension build, our content script would have its own getComputedStyle
// in the isolated world's globals, but the same code path runs.
function withGcsCounter<T>(fn: () => T): { result: T; calls: number } {
  let calls = 0
  const orig = window.getComputedStyle
  window.getComputedStyle = function (
    this: Window,
    ...args: Parameters<typeof orig>
  ) {
    calls++
    return orig.apply(this, args)
  } as typeof window.getComputedStyle
  try {
    const result = fn()
    return { result, calls }
  } finally {
    window.getComputedStyle = orig
  }
}

// Real-world DOM regression fixtures captured from live sites.
// When a bug is found in production, copy the offending outerHTML here
// rather than hand-writing a simplified case — production DOMs have
// shapes our imagination doesn't.

describe('npm.com /package/vista', () => {
  // Captured from https://www.npmjs.com/package/vista on 2026-04-29.
  // The bug: outer <div._6620a4fd> contains two <span> siblings,
  // first span wraps <section #tabpanel-readme> with the entire readme
  // inside. walkMixed grouped both spans into one inline run, wrapped
  // them in a synthesized <span data-imp-wrap>, and extracted the
  // entire 10k-char readme as a single translation block.
  const npmOuterStructure = `
    <div class="_6620a4fd mw8-l mw-100 w-100 w-two-thirds-l ph3-m pt2 pl0-ns pl2">
      <span>
        <section class="e22ba268" id="tabpanel-readme">
          <div><article>${npmVistaReadme}</article></div>
        </section>
        <section id="tabpanel-explore"></section>
        <section id="tabpanel-admin"></section>
        <section id="tabpanel-dependencies"></section>
        <section id="tabpanel-dependents"></section>
        <section id="tabpanel-versions"></section>
      </span>
      <span aria-live="polite"></span>
    </div>
  `

  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('extracts readme as many small blocks, not one wrapped megablock', () => {
    document.body.innerHTML = npmOuterStructure
    const blocks = extractBlocks(document.body)

    expect(blocks.length).toBeGreaterThan(30)

    const maxBlockChars = Math.max(...blocks.map((b) => b.text.length))
    expect(maxBlockChars).toBeLessThan(2000)

    const wrappers = document.querySelectorAll('[data-imp-wrap]')
    for (const w of wrappers) {
      expect(w.textContent!.length).toBeLessThan(2000)
    }
  })

  it('extracts representative readme content', () => {
    document.body.innerHTML = npmOuterStructure
    const blocks = extractBlocks(document.body)
    const allText = blocks.map((b) => b.text).join('\n')

    expect(allText).toContain('Vista uses generated CSS')
    expect(allText).toContain('A Quick Example')
    expect(allText).toContain('Getting Started')
  })

  it('mutation count is bounded by block count', () => {
    document.body.innerHTML = npmOuterStructure
    let blockCount = 0
    const inserted = nodeCountDelta(document.body, () => {
      blockCount = extractBlocks(document.body).length
    })
    // We synthesize at most one wrapper per block. Anything more would mean
    // we're inserting nodes that aren't translation containers — likely a bug.
    expect(inserted).toBeLessThanOrEqual(blockCount)
  })

  it('getComputedStyle calls stay within budget', () => {
    // Baseline after isInlineish display check: 786 elements, ~240 gcs calls.
    // The inline-tag display check adds ~1 gcs per span/a/em/… visited by
    // walkMixed; cost is negligible (cached style reads). Bound set ~30% above.
    document.body.innerHTML = npmOuterStructure
    const { calls } = withGcsCounter(() => extractBlocks(document.body))
    expect(calls).toBeLessThan(320)
  })
})

// Apple App Store Connect rejection emails. Two forms in the wild:
//   1. <br><br>-separated paragraphs (older style, br-br segmenter handles)
//   2. \n\n-separated paragraphs in white-space: pre-wrap container (newer
//      style, no <br> elements; current walker treats it as one giant block)
// Document both shapes so we notice when behavior changes.
describe('App Store Connect rejection emails', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('br-paragraph form: segments into per-paragraph blocks', () => {
    document.body.innerHTML = appleRejectionBr
    const blocks = extractBlocks(document.body)

    // 1 h3 + ~3 <b> headers as single-element blocks + ~7 prose paragraphs
    expect(blocks.length).toBeGreaterThanOrEqual(8)
    expect(blocks.length).toBeLessThan(20)

    // No paragraph block should approach the size of the whole rejection
    const maxLen = Math.max(...blocks.map((b) => b.text.length))
    expect(maxLen).toBeLessThan(800)

    // Block headers should land as their own blocks (not merged into prose)
    const texts = blocks.map((b) => b.text)
    expect(texts).toContain('Issue Description')
    expect(texts).toContain('Next Steps')
    expect(texts).toContain('Resources')
  })

  it('br-paragraph form: mutation count is bounded by block count', () => {
    document.body.innerHTML = appleRejectionBr
    let blockCount = 0
    const inserted = nodeCountDelta(document.body, () => {
      blockCount = extractBlocks(document.body).length
    })
    expect(inserted).toBeLessThanOrEqual(blockCount)
  })

  it('newline-paragraph form: extracts without crashing (current behavior)', () => {
    // No <br> elements, no preprocessing — the body collapses into a single
    // large block (after the leading <h3>). This documents the current state;
    // when we revisit \n\n preprocessing, this assertion will need updating.
    document.body.innerHTML = appleRejectionNewlines
    const blocks = extractBlocks(document.body)
    expect(blocks.length).toBeGreaterThanOrEqual(1)
    // Should at least extract the heading
    const texts = blocks.map((b) => b.text)
    expect(
      texts.some((t) => t.includes('Guideline 2.1 - Information Needed')),
    ).toBe(true)
  })

  it('newline-paragraph form: mutation count is bounded by block count', () => {
    document.body.innerHTML = appleRejectionNewlines
    let blockCount = 0
    const inserted = nodeCountDelta(document.body, () => {
      blockCount = extractBlocks(document.body).length
    })
    expect(inserted).toBeLessThanOrEqual(blockCount)
  })

  it('br-paragraph form: getComputedStyle calls stay within budget', () => {
    // Baseline after isInlineish display check: 31 elements, ~48 gcs calls.
    // Extra calls from inline-tag display checks in walkMixed (br-segmented
    // runs have many text/b/a nodes). Bound set ~30% above.
    document.body.innerHTML = appleRejectionBr
    const { calls } = withGcsCounter(() => extractBlocks(document.body))
    expect(calls).toBeLessThan(65)
  })

  it('newline-paragraph form: getComputedStyle calls stay within budget', () => {
    // Baseline after isInlineish display check: 12 elements, ~26 gcs calls.
    document.body.innerHTML = appleRejectionNewlines
    const { calls } = withGcsCounter(() => extractBlocks(document.body))
    expect(calls).toBeLessThan(35)
  })

  // Captured from Gmail rendering an Apple App Store Connect compliance notice
  // (2026-12-20): greeting/closing use <p>, while the core message body sits in
  // a <pre> styled with Helvetica sans-serif + white-space: pre-wrap purely to
  // preserve \n\n breaks. Previously SKIP_TAGS skipped the entire <pre> body.
  it('pre-paragraph email form: translates prose <pre> paragraphs alongside <p> greeting/closing', () => {
    document.body.innerHTML = appleCompliancePreEmail
    const blocks = extractBlocks(document.body)
    const texts = blocks.map((b) => b.text)

    expect(texts).toContain('Dear Jane Doe,')
    expect(
      texts.some((t) =>
        t.startsWith('The information or attachments you provided were not sufficient enough'),
      ),
    ).toBe(true)
    expect(texts).toContain('Make sure:')
    expect(
      texts.some(
        (t) =>
          t.includes('appleid.apple.com') &&
          t.includes('\nThe information on the ID you provided') &&
          t.includes('\nThe photo or scan is straight'),
      ),
    ).toBe(true)
    expect(texts).toContain('If you have any questions, contact us.')
    expect(texts).toContain('Regards,')
    expect(texts).toContain('The App Store Team')

    // Paragraphs inside <pre> must be segmented on blank lines, not merged.
    expect(
      texts.some(
        (t) =>
          t.includes('complete compliance check') && t.includes('appleid.apple.com'),
      ),
    ).toBe(false)
    expect(blocks.length).toBe(9)
  })

  it('pre-paragraph email form: mutation count and getComputedStyle stay within budget', () => {
    document.body.innerHTML = appleCompliancePreEmail
    let blockCount = 0
    const inserted = nodeCountDelta(document.body, () => {
      blockCount = extractBlocks(document.body).length
    })
    expect(inserted).toBeLessThanOrEqual(blockCount)

    document.body.innerHTML = appleCompliancePreEmail
    const { calls } = withGcsCounter(() => extractBlocks(document.body))
    expect(calls).toBeLessThan(65)
  })
})

// Quora answer body. The container <div class="q-text"> wraps content in
// TWO levels of <span> before reaching the actual <p> paragraphs. With the
// previous 1-level grandchild peek, hasBlockChild missed the <p>s entirely
// and the walker extracted the whole answer (4 paragraphs) as a single
// translation block. Fix: hasBlockChild now recurses through inline-tag
// chains, so any depth of inline wrapping still surfaces block descendants.
describe('Quora answer with nested inline wrappers', () => {
  const quoraAnswer = `
    <div class="q-text">
      <span>
        <span class="q-box qu-userSelect--text">
          <p class="q-text">
            <span>I suppose that foul language is found elsewhere in the world, but since we are speaking about Britain I wouldn't disagree with you on this point.</span>
          </p>
          <p class="q-text">
            <span>Why is it there? Because the society as a whole has been induced to tolerate, not only foul language, but often a general lack of respect as well.</span>
          </p>
          <p class="q-text">
            <span>Little is censured or disapproved of today, probably in the name of a (too?) liberal democracy.</span>
          </p>
          <p class="q-text">
            <span>But I often feel that ours may be just a passing phase.</span>
          </p>
        </span>
      </span>
    </div>
  `

  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('extracts each <p> as its own block, not the whole answer as one', () => {
    document.body.innerHTML = quoraAnswer
    const blocks = extractBlocks(document.body)

    expect(blocks.length).toBe(4)

    const texts = blocks.map((b) => b.text)
    expect(texts[0]).toContain('foul language is found elsewhere')
    expect(texts[3]).toContain('passing phase')

    // No block should hold more than one paragraph
    for (const t of texts) {
      expect(t).not.toContain('passing phase' + 'I suppose')
    }
  })
})

// Google search "Questions & answers" carousel. The outer container has
// overflow-x:auto for horizontal scroll, and its single child div is set
// to display:inline-block so it can extend wider than the parent. Without
// recursion through inline-displayed block-tag wrappers, hasBlockChild
// skipped that inline-block div outright (block-tag check passes, but the
// `if (isDisplayInline(child)) continue` branch returned without looking
// inside) — so the walker extracted the whole carousel (both cards) as
// one megablock.
describe('Google carousel with inline-block wrapper', () => {
  const googleCarousel = `
    <div style="overflow-x: auto;">
      <div style="display: inline-block;">
        <div class="card-row">
          <div class="card">
            <a>
              <span>Reddit</span>
              <span>Why do people get so offended by swear words?</span>
            </a>
          </div>
          <div class="card">
            <a>
              <span>Quora</span>
              <span>Why do some people like using foul language?</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  `

  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('does not merge both cards into a single megablock', () => {
    document.body.innerHTML = googleCarousel
    const blocks = extractBlocks(document.body)

    expect(blocks.length).toBeGreaterThanOrEqual(2)

    const merged = blocks.some(
      (b) => b.text.includes('Reddit') && b.text.includes('Quora'),
    )
    expect(merged).toBe(false)
  })
})

// Grok (x.com) response body. React Native for Web renders paragraphs as
// <span class="r-1adg3ll" style="display:block"> instead of <p> or <div>.
// Without the isInlineish computed-display check, the walker treated these
// block-displayed spans as inline, merging multiple paragraphs into one
// giant translation block.
// Captured from https://x.com/i/grok?conversation=2054159567563727178
describe('Grok response with display:block spans', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('extracts each paragraph as its own block, not merged', () => {
    document.body.innerHTML = grokResponseParagraphs
    const blocks = extractBlocks(document.body)
    const texts = blocks.map((b) => b.text)

    expect(texts.some((t) => t.includes('Ah, got it'))).toBe(true)
    expect(texts.some((t) => t.includes('The actual post from'))).toBe(true)
    expect(texts.some((t) => t.includes('Why this comes up a lot'))).toBe(true)

    // Paragraphs must NOT be merged — no single block should contain text
    // from two different paragraphs
    const merged = texts.some(
      (t) => t.includes('Ah, got it') && t.includes('The actual post from'),
    )
    expect(merged).toBe(false)
  })

  it('extracts list items as individual blocks', () => {
    document.body.innerHTML = grokResponseParagraphs
    const blocks = extractBlocks(document.body)
    const texts = blocks.map((b) => b.text)

    expect(texts.some((t) => t.includes('"Found family" vs. parental role'))).toBe(true)
    expect(texts.some((t) => t.includes('recurring debate'))).toBe(true)
    expect(texts.some((t) => t.includes('gacha/game protagonists'))).toBe(true)
  })

  it('mutation count is bounded by block count', () => {
    document.body.innerHTML = grokResponseParagraphs
    let blockCount = 0
    const inserted = nodeCountDelta(document.body, () => {
      blockCount = extractBlocks(document.body).length
    })
    expect(inserted).toBeLessThanOrEqual(blockCount)
  })
})

// Reddit notifications inbox. The 2026-10 redesign replaced the legacy
// <notification-item> Web Component with the RPL row <rpl-inbox-row> (inside
// <notification-announcement>). Under the old include rules the legacy-only
// include matched nothing and suppressed the whole page silently; Reddit now
// runs in exclude mode and only the templated title/timestamp are skipped.
// Captured from https://www.reddit.com/notifications on 2026-10-24.
describe('Reddit notifications inbox (rpl-inbox-row)', () => {
  const selectors = () =>
    matchRulesForUrl(
      parseRules(builtinRulesRaw),
      'www.reddit.com',
      '/notifications',
    )

  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('runs in exclude mode (no include set to go stale)', () => {
    expect(selectors().includeSelectors).toEqual([])
  })

  it('extracts the body text of each row', () => {
    document.body.innerHTML = redditNotifications
    const blocks = extractBlocks(document.body, selectors())
    const texts = blocks.map((b) => b.text)

    expect(texts.some((t) => t.includes('Take this quick survey'))).toBe(true)
    expect(texts.some((t) => t.includes('im_trying_to_learn_chinese'))).toBe(
      true,
    )
  })

  it('skips the templated title and the timestamp', () => {
    document.body.innerHTML = redditNotifications
    const blocks = extractBlocks(document.body, selectors())
    const joined = blocks.map((b) => b.text).join('\n')

    expect(joined).not.toContain('Take part in Reddit research')
    expect(joined).not.toContain('Please select a user flair')
    expect(joined).not.toContain('4d ago')
    expect(joined).not.toContain('3mo ago')
  })
})

// GitHub's rebuilt issues/pulls list (the "issues-list-surface" React app).
// GitHub runs in exclude mode: the include set kept going stale (this list's
// title testid changed and the whole page went untranslated, silently). Rows
// are ListView items; everything but the title container is chrome.
// Captured from https://github.com/rxliuli/AppDowngrader/issues on 2026-10-23.
describe('GitHub issues list (ListView rows)', () => {
  const selectors = () =>
    matchRulesForUrl(parseRules(builtinRulesRaw), 'github.com', '/rxliuli/AppDowngrader/issues')

  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('runs in exclude mode (no include set to go stale)', () => {
    expect(selectors().includeSelectors).toEqual([])
  })

  it('extracts the issue title', () => {
    document.body.innerHTML = githubIssuesList
    const texts = extractBlocks(document.body, selectors()).map((b) => b.text)
    expect(texts.some((t) => t.includes('login not possible'))).toBe(true)
  })

  it('does not pull in row chrome (repo slug, author, timestamp)', () => {
    document.body.innerHTML = githubIssuesList
    const joined = extractBlocks(document.body, selectors())
      .map((b) => b.text)
      .join('\n')

    expect(joined).not.toContain('rxliuli/AppDowngrader#3')
    expect(joined).not.toContain('KapitainNemo')
    expect(joined).not.toContain('Oct 20, 2026')
  })
})

// GitHub's logged-in homepage (React dashboard, div#dashboard.dashboard). Under
// the old include rules a layout switch left the whole page untranslated; in
// exclude mode the content translates and only chrome is skipped.
// Captured from https://github.com/ on 2026-10-26.
describe('GitHub React dashboard (#dashboard)', () => {
  const selectors = () => matchRulesForUrl(parseRules(builtinRulesRaw), 'github.com', '/')

  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('runs in exclude mode (no include set to go stale)', () => {
    expect(selectors().includeSelectors).toEqual([])
  })

  it('does not suppress the page (isolate gate opens)', () => {
    document.body.innerHTML = githubDashboard
    const texts = extractBlocks(document.body, selectors()).map((b) => b.text)
    // The regression produced zero blocks — every assertion below rides on this.
    expect(texts.length).toBeGreaterThan(0)
  })

  it('extracts the copilot greeting and card headings, not the command pills', () => {
    document.body.innerHTML = githubDashboard
    const joined = extractBlocks(document.body, selectors())
      .map((b) => b.text)
      .join('\n')

    expect(joined).toContain('Good afternoon, rxliuli!')
    expect(joined).toContain('Pull requests')
    expect(joined).toContain('Issues')
    // The pills are <button>s — app chrome under the exclude rules.
    for (const pill of ['Debug', 'Write code']) {
      expect(joined).not.toContain(pill)
    }
  })

  it('skips the card row descriptions (repo#number, author, timestamp)', () => {
    document.body.innerHTML = githubDashboard
    const joined = extractBlocks(document.body, selectors())
      .map((b) => b.text)
      .join('\n')

    expect(joined).not.toContain('liuli-moe/to-the-stars#253')
    expect(joined).not.toContain('Opened by')
  })

  it('extracts pull request and issue card titles', () => {
    document.body.innerHTML = githubDashboard
    const joined = extractBlocks(document.body, selectors())
      .map((b) => b.text)
      .join('\n')

    expect(joined).toContain('feat(ch76): scaffold translation draft (WIP, planning)')
    expect(joined).toContain('login not possible')
    expect(joined).toContain(
      '[feat]: Should the init command consider supporting the wxt framework',
    )
  })

  // The "Explore" rail is a sibling of #dashboard, not a descendant, so covering
  // #dashboard alone left the Universe promo and the changelog card in English.
  it('extracts the Explore rail (promo card + changelog)', () => {
    document.body.innerHTML = githubDashboard
    const joined = extractBlocks(document.body, selectors())
      .map((b) => b.text)
      .join('\n')

    expect(joined).toContain('Join Universe virtually, from anywhere.')
    expect(joined).toContain('Save your seat')
    expect(joined).toContain('Latest from our changelog')
    expect(joined).toContain('Usage metrics API adds usage from tools like OpenCode')
    expect(joined).toContain('Turn notifications into code with GitHub Copilot in Teams')
    expect(joined).toContain('View changelog')
  })

  it('skips the repo-name nav', () => {
    // .dashboard-sidebar (global nav: Home/Feed/Top repositories, repo slugs)
    // is an exclude rule; the fixture does not carry it.
    const { skipSelectors } = selectors()
    expect(skipSelectors).toContain('.dashboard-sidebar')
  })
})
