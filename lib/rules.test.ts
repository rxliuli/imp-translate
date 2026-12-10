import { describe, expect, it } from 'vitest'
import builtinRulesRaw from '@/lib/rules.txt?raw'
import { extractBlocks } from './dom'
import {
  parseRules,
  matchRulesForUrl,
  matchRulesForHostname,
  selectorsForPath,
} from './rules'

describe('parseRules', () => {
  it('parses exclude rules', () => {
    const rules = parseRules('reddit.com##[id="expand-search-button"]')
    expect(rules).toEqual([
      {
        domain: 'reddit.com',
        selector: '[id="expand-search-button"]',
        type: 'exclude',
        pathPattern: null,
      },
    ])
  })

  it('parses include rules', () => {
    const rules = parseRules('x.com#+#[data-testid="tweetText"]')
    expect(rules).toEqual([
      {
        domain: 'x.com',
        selector: '[data-testid="tweetText"]',
        type: 'include',
        pathPattern: null,
      },
    ])
  })

  it('parses mixed include and exclude rules', () => {
    const raw = `
reddit.com##.search-btn
reddit.com#+#[slot="text-body"]
`
    const rules = parseRules(raw)
    expect(rules).toHaveLength(2)
    expect(rules[0].type).toBe('exclude')
    expect(rules[1].type).toBe('include')
  })

  it('ignores comments and empty lines', () => {
    const raw = `
! This is a comment
reddit.com##.search-btn

! Another comment
twitter.com##[data-testid="tweetButton"]
`
    const rules = parseRules(raw)
    expect(rules).toHaveLength(2)
    expect(rules[0].domain).toBe('reddit.com')
    expect(rules[1].domain).toBe('twitter.com')
  })

  it('ignores lines without separator', () => {
    const rules = parseRules('not a valid rule\nreddit.com##.btn')
    expect(rules).toHaveLength(1)
  })
})

describe('matchRulesForUrl', () => {
  const rules = parseRules(`
reddit.com##.search-btn
reddit.com#+#[slot="text-body"]
reddit.com#+#[slot="title"]
twitter.com##.tweet-btn
`)

  it('separates skip and include selectors', () => {
    const matched = matchRulesForUrl(rules, 'reddit.com')
    expect(matched.skipSelectors).toEqual(['.search-btn'])
    expect(matched.includeSelectors).toEqual(['[slot="text-body"]', '[slot="title"]'])
  })

  it('does not match www subdomain for bare domain rule', () => {
    const matched = matchRulesForUrl(rules, 'www.reddit.com')
    expect(matched.skipSelectors).toHaveLength(0)
    expect(matched.includeSelectors).toHaveLength(0)
  })

  it('returns empty arrays for unmatched domain', () => {
    const matched = matchRulesForUrl(rules, 'example.com')
    expect(matched.skipSelectors).toHaveLength(0)
    expect(matched.includeSelectors).toHaveLength(0)
  })

  it('does not match different TLD when rule is exact', () => {
    const matched = matchRulesForUrl(rules, 'reddit.com.hk')
    expect(matched.skipSelectors).toHaveLength(0)
  })
})

describe('entity matching with .*', () => {
  const rules = parseRules(`
google.*##[role="navigation"]
google.*#+#[id="rcnt"]
mail.google.*##.gmail-toolbar
`)

  it('matches the same entity across TLDs', () => {
    expect(matchRulesForUrl(rules, 'google.com').skipSelectors).toContain('[role="navigation"]')
    expect(matchRulesForUrl(rules, 'google.com.hk').skipSelectors).toContain('[role="navigation"]')
    expect(matchRulesForUrl(rules, 'google.co.uk').skipSelectors).toContain('[role="navigation"]')
    expect(matchRulesForUrl(rules, 'google.de').skipSelectors).toContain('[role="navigation"]')
  })

  it('entity pattern does not match subdomains', () => {
    expect(matchRulesForUrl(rules, 'www.google.com').skipSelectors).not.toContain('[role="navigation"]')
    expect(matchRulesForUrl(rules, 'www.google.com.hk').skipSelectors).not.toContain('[role="navigation"]')
    expect(matchRulesForUrl(rules, 'mail.google.de').skipSelectors).not.toContain('[role="navigation"]')
  })

  it('does not match unrelated entity that contains the same name', () => {
    expect(matchRulesForUrl(rules, 'google.evil.com').skipSelectors).toHaveLength(0)
    expect(matchRulesForUrl(rules, 'evilgoogle.com').skipSelectors).toHaveLength(0)
  })

  it('respects subdomain prefix in pattern', () => {
    expect(matchRulesForUrl(rules, 'mail.google.com').skipSelectors).toContain('.gmail-toolbar')
    expect(matchRulesForUrl(rules, 'mail.google.com.hk').skipSelectors).toContain('.gmail-toolbar')
    expect(matchRulesForUrl(rules, 'www.google.com').skipSelectors).not.toContain('.gmail-toolbar')
    // Deeper subdomain ending in "mail" still matches
    expect(matchRulesForUrl(rules, 'inbox.mail.google.com').skipSelectors).toContain('.gmail-toolbar')
  })

  it('combines include and exclude rules from entity patterns', () => {
    const matched = matchRulesForUrl(rules, 'google.com.hk')
    expect(matched.skipSelectors).toEqual(['[role="navigation"]'])
    expect(matched.includeSelectors).toEqual(['[id="rcnt"]'])
  })

  // Without the www. prefix, search-specific include rules would fire on
  // Gmail / Drive / Docs and (because they lack #rcnt) suppress translation
  // of the entire page. www.google.* scopes the rules to Search's host, and
  // the :matches-path(/^\/search/) gate stops them leaking into same-host
  // products — Maps/Flights/Finance share www.google.com, and an active
  // include set that matches nothing on those pages suppresses the whole
  // page (uBO isolate semantics).
  it('www.google.* does not leak to other Google products', () => {
    const searchRules = parseRules(
      'www.google.*#+#:matches-path(/^\\/search/) [id="rcnt"]',
    )
    expect(matchRulesForUrl(searchRules, 'www.google.com', '/search').includeSelectors).toEqual(['[id="rcnt"]'])
    expect(matchRulesForUrl(searchRules, 'www.google.com.hk', '/search?q=test').includeSelectors).toEqual(['[id="rcnt"]'])
    // Same-host products share www.google.com — only the path gate separates them.
    expect(matchRulesForUrl(searchRules, 'www.google.com', '/maps').includeSelectors).toHaveLength(0)
    expect(matchRulesForUrl(searchRules, 'www.google.com', '/maps/place/xyz').includeSelectors).toHaveLength(0)
    expect(matchRulesForUrl(searchRules, 'www.google.com', '/flights').includeSelectors).toHaveLength(0)
    expect(matchRulesForUrl(searchRules, 'www.google.com', '/').includeSelectors).toHaveLength(0)
    // Subdomain products never match in the first place.
    expect(matchRulesForUrl(searchRules, 'mail.google.com').includeSelectors).toHaveLength(0)
    expect(matchRulesForUrl(searchRules, 'drive.google.com').includeSelectors).toHaveLength(0)
    expect(matchRulesForUrl(searchRules, 'docs.google.com').includeSelectors).toHaveLength(0)
  })
})

describe('builtin rules.txt — Google Search scoped to /search', () => {
  // The real regression guard, parsing the actual rules.txt (not an inline
  // snippet): every www.google.* rule must stay path-gated, so the search
  // excludes never leak into same-host products (Maps, Flights, ...).
  const builtinRules = parseRules(builtinRulesRaw)

  it('every www.google.* rule is path-gated to /search', () => {
    const googleRules = builtinRules.filter((r) => r.domain === 'www.google.*')
    expect(googleRules.length).toBeGreaterThan(0)
    for (const r of googleRules) {
      expect(r.pathPattern).toBe('/^\\/search/')
    }
  })

  it('runs in exclude mode: search pages get excludes, same-host products get nothing', () => {
    const onSearch = matchRulesForUrl(builtinRules, 'www.google.com', '/search?q=test')
    expect(onSearch.includeSelectors).toEqual([])
    expect(onSearch.skipSelectors).toContain('[role="navigation"]')
    for (const path of ['/maps', '/maps/place/xyz', '/flights', '/']) {
      const m = matchRulesForUrl(builtinRules, 'www.google.com', path)
      expect(m.includeSelectors).toHaveLength(0)
      expect(m.skipSelectors).toHaveLength(0)
    }
  })
})

describe('builtin rules.txt — old.reddit.com runs in exclude mode', () => {
  // old.reddit.com used to carry its own include pair (a.title, .md). That
  // pair missed surfaces like search results, so the classic DOM now runs in
  // exclude mode against its long-lived chrome classes.
  const builtinRules = parseRules(builtinRulesRaw)

  it.each(['/', '/r/programming/', '/r/x/comments/y/z/', '/search'])(
    'old.reddit.com%s has no include selectors',
    (path) => {
      expect(matchRulesForUrl(builtinRules, 'old.reddit.com', path).includeSelectors).toEqual([])
    },
  )

  it('skips classic chrome (header, taglines, button rows)', () => {
    const { skipSelectors } = matchRulesForUrl(builtinRules, 'old.reddit.com', '/r/programming/')
    expect(skipSelectors).toEqual(
      expect.arrayContaining(['#header', '.tagline', '.flat-list.buttons']),
    )
  })
})

describe('builtin rules.txt — X runs in exclude mode', () => {
  const builtinRules = parseRules(builtinRulesRaw)

  it.each(['/home', '/x', '/x/followers', '/explore', '/search', '/i/grok', '/i/chat/123'])(
    'x.com%s has no include selectors',
    (path) => {
      expect(matchRulesForUrl(builtinRules, 'x.com', path).includeSelectors).toEqual([])
    },
  )

  it('keeps UserCell rows walkable so follower bios translate', () => {
    const { skipSelectors } = matchRulesForUrl(builtinRules, 'x.com', '/x/followers')
    expect(skipSelectors).toContain('button:not([data-testid="UserCell"])')
    expect(skipSelectors).not.toContain('button')
  })

  it('every x.com rule is a valid CSS selector', () => {
    const xRules = builtinRules.filter((r) => r.domain === 'x.com')
    expect(xRules.length).toBeGreaterThan(0)
    for (const r of xRules) {
      expect(() => document.querySelectorAll(r.selector), r.selector).not.toThrow()
    }
  })

  it('skips new X (XDS) tweet chrome while extracting tweet, quote, link card headline, and user bio', () => {
    const { skipSelectors } = matchRulesForUrl(builtinRules, 'x.com', '/home')
    document.body.innerHTML = `
      <nav aria-label="Primary"><a href="/home">Home</a><a href="/explore">Explore</a></nav>
      <a id="sidebar-compose-post" href="/compose/post">Post</a>
      <main>
        <header class="x-page-header-surface">
          <a data-slot="xds-button" href="/i/premium_sign_up">Subscribe</a>
          <div role="tablist"><button role="tab">For you</button><button role="tab">Following</button></div>
        </header>
        <article>
          <div><span><svg data-icon="icon-repost-fill"></svg></span><span>X reposted</span></div>
          <div>
            <div>
              <div class="x-middot-group">
                <div data-anchor-to-hovered-child="">
                  <a href="/BHolmesDev"><div class="x-avatar"></div></a>
                  <div>
                    <a href="/BHolmesDev"><div dir="auto">Ben Holmes</div></a>
                    <a href="/BHolmesDev"><span dir="ltr">@BHolmesDev</span></a>
                  </div>
                </div>
                <span><a data-base-ui-tooltip-trigger="" href="/BHolmesDev/status/1">Dec 9</a></span>
              </div>
              <div><a href="/BHolmesDev">Ad</a><button type="button" data-slot="xds-menu-trigger">More</button></div>
            </div>
            <div>Replying to <a class="x-link" href="/someone"><span dir="ltr">@someone</span></a></div>
            <div>
              <div>
                <span><svg data-icon="icon-logo-grok"></svg></span>
                <span>Translated from Japanese</span>
                <button type="button"><span>Show original</span></button>
              </div>
              <button data-slot="xds-button" aria-label="About automatic translation" type="button"><span><svg data-icon="icon-settings"></svg></span></button>
            </div>
            <div class="letterforms-chirp" lang="en" dir="auto"><span>I hope Google never removes Gemini Argon.</span></div>
            <div>
              <span role="status">Rate this translation:</span>
              <button data-slot="xds-button" aria-label="easy to understand" type="button"><span><svg data-icon="icon-thumbs-up"></svg></span></button>
            </div>
            <div>
              <a href="https://t.co/abc"><img alt="" src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs="><div>Headline Inside Link Card</div></a>
              <a href="https://t.co/abc"><div>From nytimes.com</div></a>
            </div>
            <div data-slot="embedded-tweet-frame" role="link" data-href="/other/status/2">
              <article>
                <div class="x-middot-group">
                  <div data-anchor-to-hovered-child="">
                    <a href="/other"><div>Other Author</div></a>
                    <a href="/other"><span dir="ltr">@other</span></a>
                  </div>
                  <span><a data-base-ui-tooltip-trigger="" href="/other/status/2">1h</a></span>
                </div>
                <div>
                  <div>
                    <span><svg data-icon="icon-logo-grok"></svg></span>
                    <button type="button"><span>Show translation</span></button>
                  </div>
                  <button data-slot="xds-button" aria-label="About automatic translation" type="button"></button>
                </div>
                <div class="letterforms-chirp" lang="en" dir="auto"><span>Quoted tweet body text here.</span></div>
              </article>
            </div>
            <div data-media-upload-dropzone="">
              <form>
                <div>Replying to <span dir="ltr">@BHolmesDev</span></div>
              </form>
            </div>
            <div role="group">
              <button type="button">19</button>
              <a href="/BHolmesDev/status/1/analytics">303</a>
            </div>
          </div>
        </article>
        <div role="link" data-href="/nodejs">
          <div>
            <div><svg data-icon="icon-person-fill"></svg><span>Evan You follows</span></div>
            <div>
              <a href="/nodejs"><div class="x-avatar"></div></a>
              <div>
                <div>
                  <div>
                    <a href="/nodejs"><div>Node.js</div></a>
                    <a href="/nodejs"><span dir="ltr">@nodejs</span></a>
                  </div>
                  <button type="button">Follow</button>
                </div>
                <div dir="auto">The Node.js JavaScript Runtime.</div>
              </div>
            </div>
          </div>
        </div>
      </main>
      <aside>
        <section><h2>Subscribe to Premium</h2><p>Get rid of ads.</p><a href="/i/premium_sign_up">Subscribe</a></section>
        <section>
          <h2>What’s happening</h2>
          <div class="x-middot-group"><span>Trending in Thailand</span></div>
          <div>Global Developer Conference</div>
          <a href="/explore">Show more</a>
        </section>
        <section>
          <h2>Who to follow</h2>
          <div data-who-to-follow=""><div><a href="/voidzerodev">VoidZero</a></div></div>
        </section>
      </aside>
    `
    const blocks = extractBlocks(document.body, { skipSelectors })
    expect(blocks.map((b) => b.text)).toEqual([
      'I hope Google never removes Gemini Argon.',
      'Headline Inside Link Card',
      'Quoted tweet body text here.',
      'The Node.js JavaScript Runtime.',
      'Global Developer Conference',
    ])
  })

  it('skips new X (XDS) profile header chrome while translating profile bio', () => {
    const { skipSelectors } = matchRulesForUrl(builtinRules, 'x.com', '/x')
    document.body.innerHTML = `
      <main>
        <div>
          <button type="button"><span><svg data-icon="icon-arrow-left"></svg></span></button>
          <div><div>X</div><div>15.7K posts</div></div>
        </div>
        <div>
          <div>
            <div><a href="/X/photo"><div class="x-avatar"></div></a></div>
            <div><h1>X</h1><span dir="ltr">@X</span></div>
          </div>
          <div dir="auto"><span>what's happening?!</span></div>
          <div>
            <div><svg data-icon="icon-briefcase"></svg><button type="button">Technology Company</button></div>
            <div><svg data-icon="icon-location-pin"></svg><div>everywhere</div></div>
            <div><svg data-icon="icon-calendar"></svg><a href="/X/about">Joined February 2007</a></div>
          </div>
          <div>
            <a href="/X/following"><span>1</span> <span>Following</span></a>
            <a href="/X/verified_followers"><span>60.5M</span> <span>Followers</span></a>
          </div>
          <a href="/X/followers_you_follow"><span>Followed by Cloudflare</span></a>
        </div>
      </main>
    `
    const blocks = extractBlocks(document.body, { skipSelectors })
    expect(blocks.map((b) => b.text)).toEqual(["what's happening?!"])
  })

  it('skips new X (XDS) status detail Grok translation bar, rating status, and reply composer', () => {
    const { skipSelectors } = matchRulesForUrl(
      builtinRules,
      'x.com',
      '/kenn/status/2130626071494312395',
    )
    document.body.innerHTML = `
      <main>
        <article>
          <div data-anchor-to-hovered-child="">
            <a href="/kenn"><div class="x-avatar"></div></a>
            <div><a href="/kenn"><div>Kenn Ejima</div></a><a href="/kenn"><span dir="ltr">@kenn</span></a></div>
          </div>
          <div>
            <div>
              <span><svg data-icon="icon-logo-grok"></svg></span>
              <span>Translated from Japanese</span>
              <button type="button"><span>Show original</span></button>
            </div>
            <button data-slot="xds-button" aria-label="About automatic translation" type="button">
              <span><svg data-icon="icon-settings"></svg></span>
            </button>
          </div>
          <div class="letterforms-chirp" dir="auto"><span>Folders to exclude from Spotlight and backups</span></div>
          <div>
            <span role="status">Rate this translation:</span>
            <button data-slot="xds-button" aria-label="easy to understand" type="button"><span><svg data-icon="icon-thumbs-up"></svg></span></button>
            <button data-slot="xds-button" aria-label="confusing or unclear" type="button"><span><svg data-icon="icon-thumbs-down"></svg></span></button>
          </div>
          <div><span role="status">Thanks for your feedback!</span></div>
          <div><span><a href="/kenn/status/2130626071494312395" data-base-ui-tooltip-trigger="">7:10 PM · Dec 9, 2026</a></span><span>395K Views</span></div>
          <a href="/kenn/status/2130626071494312395/quotes">View quotes</a>
          <div data-media-upload-dropzone="">
            <form>
              <div inert=""><div>Replying to <span dir="ltr">@kenn</span></div></div>
              <button type="submit">Reply</button>
            </form>
          </div>
        </article>
        <article>
          <div class="x-middot-group">
            <a href="/kenn"><div>Kenn Ejima</div></a>
            <a href="/kenn"><span dir="ltr">@kenn</span></a>
            <span><a href="/kenn/status/2130626071494312396" data-base-ui-tooltip-trigger="">2h</a></span>
          </div>
          <div>
            <div>
              <span><svg data-icon="icon-logo-grok"></svg></span>
              <button type="button"><span>Show translation</span></button>
            </div>
            <button data-slot="xds-button" aria-label="About automatic translation" type="button"></button>
          </div>
          <div class="letterforms-chirp" dir="auto"><span>Exclude dot folders and git repositories instead.</span></div>
        </article>
      </main>
    `
    const blocks = extractBlocks(document.body, { skipSelectors })
    expect(blocks.map((b) => b.text)).toEqual([
      'Folders to exclude from Spotlight and backups',
      'Exclude dot folders and git repositories instead.',
    ])
  })
})

describe('builtin rules.txt — new Reddit runs in exclude mode', () => {
  const builtinRules = parseRules(builtinRulesRaw)

  it.each(['/', '/r/programming/', '/r/x/comments/y/z/', '/search/', '/user/x/', '/notifications', '/chat/'])(
    'www.reddit.com%s has no include selectors',
    (path) => {
      expect(matchRulesForUrl(builtinRules, 'www.reddit.com', path).includeSelectors).toEqual([])
    },
  )
})

describe('builtin rules.txt — GitHub runs in exclude mode', () => {
  // GitHub's include set was a one-way ratchet: every rebuilt surface (issues
  // list, dashboard, commit history) left its page untranslated until someone
  // noticed. Exclude mode translates by default and skips chrome instead.
  const builtinRules = parseRules(builtinRulesRaw)

  it.each([
    '/',
    '/majd/ipatool/commits/main/',
    '/rxliuli/AppDowngrader/issues',
    '/vercel/next.js/pulls',
    '/nicepkg/gpt-runner/issues/39',
    '/rxliuli/imp-translate',
  ])('%s has no include selectors', (path) => {
    expect(matchRulesForUrl(builtinRules, 'github.com', path).includeSelectors).toEqual([])
  })

  it('skips the global header but not page-layout <header>s', () => {
    const { skipSelectors } = matchRulesForUrl(builtinRules, 'github.com', '/')
    expect(skipSelectors).toEqual(expect.arrayContaining(['.GlobalNav', 'button']))
    expect(skipSelectors).not.toContain('header')
  })
})

describe('bare domain only matches bare + www', () => {
  const rules = parseRules(`
x.com#+#[data-testid="tweetText"]
`)

  it('matches bare domain', () => {
    expect(matchRulesForUrl(rules, 'x.com').includeSelectors).toHaveLength(1)
  })

  it('does not match any subdomain', () => {
    expect(matchRulesForUrl(rules, 'www.x.com').includeSelectors).toHaveLength(0)
    expect(matchRulesForUrl(rules, 'devcommunity.x.com').includeSelectors).toHaveLength(0)
    expect(matchRulesForUrl(rules, 'developer.x.com').includeSelectors).toHaveLength(0)
  })
})

describe('wildcard subdomain *.domain', () => {
  const rules = parseRules(`
*.wikipedia.org##.mw-editsection
`)

  it('matches any subdomain', () => {
    expect(matchRulesForUrl(rules, 'en.wikipedia.org').skipSelectors).toContain('.mw-editsection')
    expect(matchRulesForUrl(rules, 'fr.wikipedia.org').skipSelectors).toContain('.mw-editsection')
    expect(matchRulesForUrl(rules, 'zh.wikipedia.org').skipSelectors).toContain('.mw-editsection')
  })

  it('matches bare and www too', () => {
    expect(matchRulesForUrl(rules, 'wikipedia.org').skipSelectors).toContain('.mw-editsection')
    expect(matchRulesForUrl(rules, 'www.wikipedia.org').skipSelectors).toContain('.mw-editsection')
  })

  it('does not match different domain', () => {
    expect(matchRulesForUrl(rules, 'en.wikimedia.org').skipSelectors).toHaveLength(0)
  })
})

describe(':matches-path()', () => {
  it('parses the path pattern off the front of an include selector', () => {
    const rules = parseRules('chatgpt.com#+#:matches-path(/^\\/c\\//) [data-message-author-role]')
    expect(rules).toEqual([
      {
        domain: 'chatgpt.com',
        selector: '[data-message-author-role]',
        type: 'include',
        pathPattern: '/^\\/c\\//',
      },
    ])
  })

  it('parses the path pattern off the front of an exclude selector', () => {
    const rules = parseRules('x.com##:matches-path(/explore) .ad')
    expect(rules[0]).toMatchObject({
      type: 'exclude',
      selector: '.ad',
      pathPattern: '/explore',
    })
  })

  it('treats a bare :matches-path() with no trailing selector as universal', () => {
    const rules = parseRules('example.com##:matches-path(/login)')
    expect(rules[0]).toMatchObject({
      selector: '*',
      pathPattern: '/login',
    })
  })

  it('handles parentheses inside the path pattern (regex with alternations)', () => {
    const rules = parseRules('example.com#+#:matches-path(/^\\/(a|b)\\//) main')
    expect(rules[0].pathPattern).toBe('/^\\/(a|b)\\//')
    expect(rules[0].selector).toBe('main')
  })

  it('regex form (slash-delimited) tests against pathname', () => {
    const rules = parseRules('chatgpt.com#+#:matches-path(/^\\/c\\//) [data-message-author-role]')
    expect(matchRulesForUrl(rules, 'chatgpt.com', '/c/abc-123').includeSelectors).toEqual([
      '[data-message-author-role]',
    ])
    expect(matchRulesForUrl(rules, 'chatgpt.com', '/library').includeSelectors).toHaveLength(0)
    expect(matchRulesForUrl(rules, 'chatgpt.com', '/').includeSelectors).toHaveLength(0)
  })

  it('plain form (no slash delimiters) does substring match', () => {
    const rules = parseRules('web.telegram.org#+#:matches-path(/k/) .bubble .message')
    expect(matchRulesForUrl(rules, 'web.telegram.org', '/k/').includeSelectors).toEqual([
      '.bubble .message',
    ])
    expect(matchRulesForUrl(rules, 'web.telegram.org', '/k/#chat=123').includeSelectors).toEqual([
      '.bubble .message',
    ])
    expect(matchRulesForUrl(rules, 'web.telegram.org', '/a/').includeSelectors).toHaveLength(0)
  })

  it('rules without :matches-path() match any pathname', () => {
    const rules = parseRules('reddit.com#+#[slot="title"]')
    expect(matchRulesForUrl(rules, 'reddit.com', '/').includeSelectors).toEqual(['[slot="title"]'])
    expect(matchRulesForUrl(rules, 'reddit.com', '/r/x/comments/y').includeSelectors).toEqual([
      '[slot="title"]',
    ])
  })

  it('combines path-gated and ungated rules under the same hostname', () => {
    const rules = parseRules(`
chatgpt.com#+#:matches-path(/^\\/c\\//) [data-message-author-role]
chatgpt.com##header
`)
    const onConv = matchRulesForUrl(rules, 'chatgpt.com', '/c/abc')
    expect(onConv.includeSelectors).toEqual(['[data-message-author-role]'])
    expect(onConv.skipSelectors).toEqual(['header'])

    const onLibrary = matchRulesForUrl(rules, 'chatgpt.com', '/library')
    expect(onLibrary.includeSelectors).toHaveLength(0)
    expect(onLibrary.skipSelectors).toEqual(['header'])
  })

  it('invalid regex pattern fails closed (rule does not match)', () => {
    const rules = parseRules('example.com#+#:matches-path(/[unclosed/) main')
    expect(matchRulesForUrl(rules, 'example.com', '/anything').includeSelectors).toHaveLength(0)
  })

  it('defaults pathname to "/" when omitted', () => {
    const rules = parseRules('example.com#+#:matches-path(/^\\/$/) main')
    expect(matchRulesForUrl(rules, 'example.com').includeSelectors).toEqual(['main'])
  })
})

describe('matchRulesForHostname / selectorsForPath', () => {
  // The two-step API mirrors the architecture: background hands the content
  // script the host-matched rule set once, and the content script filters by
  // pathname locally on every walk. This avoids an IPC round-trip on SPA
  // navigation, which would otherwise race against MutationObserver.
  const allRules = parseRules(`
chatgpt.com#+#:matches-path(/^\\/c\\//) [data-message-author-role]
chatgpt.com##header
example.com#+#main
`)

  it('matchRulesForHostname returns full rules including pathPattern', () => {
    const hostRules = matchRulesForHostname(allRules, 'chatgpt.com')
    expect(hostRules).toHaveLength(2)
    expect(hostRules[0]).toMatchObject({
      pathPattern: '/^\\/c\\//',
      selector: '[data-message-author-role]',
      type: 'include',
    })
    expect(hostRules[1]).toMatchObject({ pathPattern: null, selector: 'header', type: 'exclude' })
  })

  it('matchRulesForHostname does not leak rules from other hostnames', () => {
    expect(matchRulesForHostname(allRules, 'chatgpt.com')).toHaveLength(2)
    expect(matchRulesForHostname(allRules, 'example.com')).toHaveLength(1)
  })

  it('selectorsForPath filters host-matched rules by pathname', () => {
    const hostRules = matchRulesForHostname(allRules, 'chatgpt.com')

    const onConv = selectorsForPath(hostRules, '/c/abc')
    expect(onConv.includeSelectors).toEqual(['[data-message-author-role]'])
    expect(onConv.skipSelectors).toEqual(['header'])

    const onLibrary = selectorsForPath(hostRules, '/library')
    expect(onLibrary.includeSelectors).toHaveLength(0)
    expect(onLibrary.skipSelectors).toEqual(['header'])
  })

  it('matchRulesForUrl is the composition of the two', () => {
    const a = matchRulesForUrl(allRules, 'chatgpt.com', '/c/abc')
    const b = selectorsForPath(matchRulesForHostname(allRules, 'chatgpt.com'), '/c/abc')
    expect(a).toEqual(b)
  })
})
