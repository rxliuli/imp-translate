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

  it('skips new X (XDS) notifications chrome (names, actions, timestamps, Show all) while keeping post previews and replies', () => {
    const { skipSelectors } = matchRulesForUrl(builtinRules, 'x.com', '/notifications')
    document.body.innerHTML = `
      <main>
        <div role="tablist"><button role="tab">All</button><button role="tab">Priority</button><button role="tab">Mentions</button></div>
        <article aria-labelledby="n1 n2">
          <div>
            <div><svg data-icon="icon-heart-fill"></svg></div>
            <div>
              <div>
                <div>
                  <div style="--facepile-face-size: 32px"><a href="/Chickie"><div class="x-avatar"></div></a></div>
                </div>
                <div dir="auto">
                  <span id="n1"><a href="/Chickie"><span dir="auto">Chickie Kiki</span></a><span> liked your post</span></span>
                  <span aria-hidden="true">·</span>
                  <span><span>30m</span></span>
                </div>
                <div class="letterforms-chirp" dir="auto" lang="en"><span>My English post preview in notifications.</span></div>
                <a href="/i/timeline?notification_id=abc123&title=Liked">Show all</a>
              </div>
            </div>
          </div>
        </article>
        <article aria-labelledby="n3">
          <div>
            <div><svg data-icon="icon-person-fill"></svg></div>
            <div>
              <div>
                <div>
                  <div style="--facepile-face-size: 32px"><a href="/Nicole"><div class="x-avatar"></div></a></div>
                </div>
                <div dir="auto">
                  <span id="n3"><a href="/Nicole"><span>Nicole Bailey</span></a><span> and 5 others followed you</span></span>
                  <span aria-hidden="true">·</span>
                  <span><span>Dec 8</span></span>
                </div>
              </div>
            </div>
          </div>
        </article>
        <article>
          <div>
            <div class="x-middot-group">
              <a href="/replyer"><div>Reply Author</div></a>
              <a href="/replyer"><span dir="ltr">@replyer</span></a>
              <span><a href="/replyer/status/9" data-base-ui-tooltip-trigger="">2h</a></span>
            </div>
          </div>
          <div>Replying to <a class="x-link" href="/rxliuli"><span dir="ltr">@rxliuli</span></a></div>
          <div class="letterforms-chirp" dir="auto"><span>A real reply inside notifications.</span></div>
        </article>
      </main>
    `
    const blocks = extractBlocks(document.body, { skipSelectors })
    expect(blocks.map((b) => b.text)).toEqual([
      'My English post preview in notifications.',
      'A real reply inside notifications.',
    ])
  })

  it('skips new X (XDS) follower bio Grok bar, subpage back headers, and Grok composer placeholder/splash heading', () => {
    const followersSkip = matchRulesForUrl(builtinRules, 'x.com', '/x/followers').skipSelectors
    document.body.innerHTML = `
      <main>
        <div>
          <div>
            <div><button type="button" aria-label="Back"><span><svg data-icon="icon-arrow-left"></svg></span></button></div>
            <h2>Post activity</h2>
            <div><button type="button">Sort</button></div>
          </div>
        </div>
        <div role="link" data-href="/someone">
          <div>
            <a href="/someone"><div class="x-avatar"></div></a>
            <div>
              <div>
                <div><a href="/someone"><div>Some Author</div></a><a href="/someone"><span dir="ltr">@someone</span></a></div>
                <button type="button">Follow</button>
              </div>
              <div><span><svg data-icon="icon-logo-grok"></svg></span><span>Translated from Japanese</span></div>
              <div dir="auto"><span>A tiny witness in a translated bio.</span></div>
            </div>
          </div>
        </div>
      </main>
    `
    expect(extractBlocks(document.body, { skipSelectors: followersSkip }).map((b) => b.text)).toEqual([
      'A tiny witness in a translated bio.',
    ])

    const grokSkip = matchRulesForUrl(builtinRules, 'x.com', '/i/grok').skipSelectors
    document.body.innerHTML = `
      <main>
        <h1><span><span aria-hidden="true"><span>What</span><span class="grok-rolling-swap"><span> should we explore?</span></span></span><span>What should we explore?</span></span></h1>
        <div>
          <div contenteditable="true" data-lexical-editor="true" role="textbox"></div>
          <div aria-hidden="true"><p>Ask anything</p></div>
        </div>
        <div class="grok-answer"><p>Here is Grok's actual response paragraph.</p></div>
      </main>
    `
    expect(extractBlocks(document.body, { skipSelectors: grokSkip }).map((b) => b.text)).toEqual([
      "Here is Grok's actual response paragraph.",
    ])
  })

  it('skips new X (XDS) Grok embedded post card header/date, thinking trace rows, live ticker/shimmer status, inline citation chips, and Sources domain badge', () => {
    const skip = matchRulesForUrl(builtinRules, 'x.com', '/i/grok/c/example-conversation').skipSelectors
    document.body.innerHTML = `
      <main>
        <div role="region" aria-label="Conversation">
          <a class="x-link" href="/syhily/status/2130435740513583538">
            <div class="flex min-w-0 items-center gap-2">
              <div class="x-avatar"><img alt="Yufan Sheng profile picture"></div>
              <div class="flex min-w-0 flex-wrap items-center gap-1">
                <div dir="auto">Yufan Sheng</div>
                <span dir="ltr">@syhily</span>
                <div>· Dec 9</div>
              </div>
            </div>
            <div dir="auto">Embedded post body that should still translate.</div>
          </a>
          <div data-quotable-message="msg1">
            <div aria-label="Waiting for reply" role="status">
              <span class="grok-shimmer-text">Thinking<span class="grok-shimmer-text-veil" aria-hidden="true"></span></span>
            </div>
            <div class="grok-trace-soft-enter">
              <ul class="grok-trace-ticker">
                <li aria-hidden="false" class="grok-trace-ticker-row">
                  <span class="grok-shimmer-text">Browsing <span>https://github.com/stencil-hq/tern</span></span>
                  <span>github.com</span>
                </li>
                <li aria-hidden="true" class="grok-trace-ticker-row">
                  <span>View X Video</span>
                </li>
                <li aria-hidden="true" class="grok-trace-ticker-row">
                  <span>Reading thread <span>2134555148286632428</span></span>
                </li>
              </ul>
            </div>
            <button type="button"><span>Thought for 9s</span></button>
            <div class="grok-trace-row-enter"><p>Thinking about your request</p></div>
            <div class="grok-trace-row-enter"><p><span>Reading thread <span>2130435740513583538</span></span></p></div>
            <div class="grok-trace-row-enter"><p><span>Searched X for “query”</span><span><span>x.com</span></span></p></div>
            <div class="grok-trace-soft-enter">
              <p>Grok answer paragraph with inline citation.<a class="x-link" href="https://github.com/stencil-hq/tern" rel="noopener noreferrer nofollow" data-base-ui-click-trigger="">GitHub</a></p>
              <ul><li data-streamdown="list-item">Grok answer summary bullet that should translate.</li></ul>
            </div>
          </div>
          <p role="status">This chat won't appear in your history.</p>
        </div>
        <aside aria-label="Sources">
          <div><h2>Sources</h2><button type="button" aria-label="Close"></button></div>
          <a class="x-link" href="https://example.com/article" target="_blank" rel="noopener noreferrer nofollow">
            <span><span><img alt=""></span><span>Example</span></span>
            <span dir="auto">Example article headline</span>
            <span dir="auto">Example snippet description.</span>
          </a>
        </aside>
      </main>
    `
    expect(extractBlocks(document.body, { skipSelectors: skip }).map((b) => b.text)).toEqual([
      'Embedded post body that should still translate.',
      'Grok answer paragraph with inline citation.',
      'Grok answer summary bullet that should translate.',
      'Example article headline\n            Example snippet description.',
    ])
  })

  it('skips new X (XDS) Grok Usage and History modals while keeping Reply modal tweet content translatable', () => {
    const skip = matchRulesForUrl(builtinRules, 'x.com', '/i/grok').skipSelectors
    document.body.innerHTML = `
      <div data-base-ui-portal="">
        <div role="dialog" data-slot="xds-modal-surface">
          <div data-slot="xds-modal-scroller">
            <div data-slot="xds-modal-header"><h2>Usage</h2><button type="button" aria-label="Close"></button></div>
            <div data-slot="xds-modal-body">
              <div class="x-commerce">
                <div>Weekly limit</div>
                <div>0% used</div>
                <div>Resets Dec 24, 7:06 PM</div>
                <div>Extra usage credits</div>
                <div>$0.00 remaining</div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div data-base-ui-portal="">
        <div role="dialog" data-slot="xds-modal-surface">
          <div data-slot="xds-modal-scroller">
            <div data-slot="xds-modal-header"><h2>History</h2><button type="button" aria-label="Close"></button></div>
            <p data-slot="xds-modal-description" class="sr-only">Search your Grok conversations, or browse your images.</p>
            <div role="tablist"><button role="tab">Chats</button><button role="tab">Media</button></div>
            <ul>
              <li><h2>Today</h2></li>
              <li><a href="/i/grok/c/123"><span>Previous conversation title</span></a><span>3 minutes ago</span></li>
              <li><h2>Older</h2></li>
              <li><a href="/i/grok/c/456"><span>Older conversation title</span></a><span>Sep 28</span></li>
            </ul>
          </div>
        </div>
      </div>
      <div data-base-ui-portal="">
        <div role="dialog" data-slot="xds-modal-surface">
          <div data-slot="xds-modal-scroller">
            <div data-slot="xds-modal-header"><h2>Create post</h2><button type="button" aria-label="Close"></button></div>
            <article>
              <div class="x-middot-group"><a href="/author"><div>Author</div></a><a href="/author"><span dir="ltr">@author</span></a></div>
              <div class="letterforms-chirp" lang="en" dir="auto"><span>Original post inside reply modal must still translate.</span></div>
            </article>
          </div>
        </div>
      </div>
    `
    expect(extractBlocks(document.body, { skipSelectors: skip }).map((b) => b.text)).toEqual([
      'Original post inside reply modal must still translate.',
    ])
  })

  it('skips hover card display name and @handle while translating hover card bio', () => {
    const { skipSelectors } = matchRulesForUrl(builtinRules, 'x.com', '/home')
    document.body.innerHTML = `
      <div data-base-ui-portal="">
        <div class="flex flex-col gap-3 px-4 pb-4">
          <div class="flex flex-col gap-4">
            <div class="flex items-end justify-between gap-2">
              <div><a href="/handle"><div class="x-avatar"></div></a></div>
              <button type="button">Follow</button>
            </div>
            <div class="min-w-0 flex flex-col items-start">
              <span><a href="/handle"><div>Display Name</div></a></span>
              <span><a href="/handle"><span dir="ltr">@handle</span></a></span>
            </div>
          </div>
          <div>Building open-source developer tools.</div>
        </div>
      </div>
    `
    expect(extractBlocks(document.body, { skipSelectors }).map((b) => b.text)).toEqual([
      'Building open-source developer tools.',
    ])
  })

  it('skips dropdown/context menus, search autocomplete listboxes, and tooltips in portals while keeping hover card bios and tweet bodies', () => {
    const { skipSelectors } = matchRulesForUrl(builtinRules, 'x.com', '/home')
    document.body.innerHTML = `
      <main>
        <article>
          <div class="letterforms-chirp" lang="en" dir="auto"><span>A regular post that should translate.</span></div>
        </article>
      </main>
      <div data-base-ui-portal="">
        <div role="presentation">
          <div role="menu" data-slot="xds-menu-content">
            <div role="menuitem" data-slot="xds-menu-item"><div>Not interested in this post</div></div>
            <div role="menuitem" data-slot="xds-menu-item"><div>Follow @oldfatfox</div></div>
            <div role="menuitem" data-slot="xds-menu-item"><div>Add/remove from Lists</div></div>
            <div role="menuitem" data-slot="xds-menu-item"><div>Mute @oldfatfox</div></div>
            <div role="menuitem" data-slot="xds-menu-item"><div>Embed post</div></div>
            <div role="menuitem" data-slot="xds-menu-item"><div>Report post</div></div>
          </div>
        </div>
      </div>
      <div data-base-ui-portal="">
        <div role="presentation" data-slot="xds-combobox-content">
          <div role="listbox" data-slot="xds-combobox-list" aria-label="Search results">
            <div><p>Try searching for people, lists, or keywords</p></div>
            <div role="option" data-slot="xds-combobox-item"><div>JavaScript Daily</div></div>
          </div>
        </div>
      </div>
      <div data-base-ui-portal="">
        <div role="presentation">
          <div class="rounded-[14px] bg-(--x-tooltip-bg) text-(--x-tooltip-fg)">Explain this post</div>
        </div>
      </div>
      <div role="tooltip">Legacy tooltip text</div>
      <div id="layers">
        <div role="menu" data-testid="Dropdown">
          <div role="menuitem"><span>Not interested in this post</span></div>
          <div role="menuitem"><span>Report post</span></div>
        </div>
      </div>
      <div data-base-ui-portal="">
        <div class="flex flex-col gap-3 px-4 pb-4">
          <div class="flex flex-col gap-4">
            <div><div><a href="/handle"><div class="x-avatar"></div></a></div><button type="button">Follow</button></div>
            <div><span><a href="/handle"><div>Display Name</div></a></span><span><a href="/handle"><span dir="ltr">@handle</span></a></span></div>
          </div>
          <div>Hover card bio must still translate.</div>
        </div>
      </div>
    `
    expect(extractBlocks(document.body, { skipSelectors }).map((b) => b.text)).toEqual([
      'A regular post that should translate.',
      'Hover card bio must still translate.',
    ])
  })

  it('skips post-header account labels (Parody account, Automated by, Paid partnership) and subsequent Replying to rows while translating tweet text', () => {
    const { skipSelectors } = matchRulesForUrl(builtinRules, 'x.com', '/home')
    document.body.innerHTML = `
      <main>
        <article>
          <div class="flex flex-col gap-0.5">
            <div>
              <div class="x-middot-group">
                <a href="/parody"><div>Parody User</div></a>
                <a href="/parody"><span dir="ltr">@parody</span></a>
              </div>
            </div>
            <div class="text-body text-secondary flex min-w-0 items-start gap-1">
              <span><svg data-icon="icon-parody-account"></svg></span>
              <a href="https://help.x.com/rules-and-policies/authenticity">Parody account</a>
            </div>
            <div>Replying to <a class="x-link" href="/someone"><span dir="ltr">@someone</span></a></div>
            <div class="letterforms-chirp" lang="en" dir="auto"><span>Satirical tweet mentioning <a class="x-link" href="/someone"><span dir="ltr">@someone</span></a>.</span></div>
            <div data-slot="embedded-tweet-frame" role="link" data-href="/quoted/status/1">
              <article>
                <div class="x-middot-group">
                  <a href="/quoted"><div>Quoted User</div></a>
                  <a href="/quoted"><span dir="ltr">@quoted</span></a>
                </div>
                <div class="letterforms-chirp" lang="en" dir="auto"><span>Quoted tweet with <a class="x-link" href="/someone"><span dir="ltr">@someone</span></a> still translates.</span></div>
              </article>
            </div>
          </div>
        </article>
        <article>
          <div class="flex flex-col gap-0.5">
            <div>
              <div class="x-middot-group">
                <a href="/bot"><div>Helpful Bot</div></a>
                <a href="/bot"><span dir="ltr">@helpfulbot</span></a>
              </div>
            </div>
            <div>Automated by <a class="x-link" href="/owner"><span dir="ltr">@owner</span></a></div>
            <div>Replying to <a class="x-link" href="/target"><span dir="ltr">@target</span></a></div>
            <div class="letterforms-chirp" lang="en" dir="auto"><span>Automated status update body.</span></div>
          </div>
        </article>
        <article>
          <div data-anchor-to-hovered-child="">
            <a href="/creator"><div>Creator</div></a>
            <a href="/creator"><span dir="ltr">@creator</span></a>
          </div>
          <div class="letterforms-chirp" lang="en" dir="auto"><span>Sponsored post body still translates.</span></div>
          <div><a href="https://help.x.com/rules-and-policies/paid-partnerships-policy">Paid partnership</a></div>
        </article>
      </main>
    `
    expect(extractBlocks(document.body, { skipSelectors }).map((b) => b.text)).toEqual([
      'Satirical tweet mentioning @someone.',
      'Quoted tweet with @someone still translates.',
      'Automated status update body.',
      'Sponsored post body still translates.',
    ])
  })

  it('skips profile sticky back bar without over-matching main column bio/posts, and still skips subpage wrapped back bar', () => {
    const profileSkip = matchRulesForUrl(builtinRules, 'x.com', '/x').skipSelectors
    document.body.innerHTML = `
      <main>
        <div class="flex grow flex-col">
          <div class="sticky">
            <button type="button"><span><svg data-icon="icon-arrow-left"></svg></span></button>
            <div><div>X</div><div>15.7K posts</div></div>
          </div>
          <div class="bio" dir="auto"><span>Profile bio text still translates.</span></div>
          <div role="tablist"><button role="tab">Posts</button><button role="tab">Replies</button></div>
          <article>
            <div>
              <div class="x-middot-group">
                <a href="/X"><div>X</div></a>
                <a href="/X"><span dir="ltr">@X</span></a>
              </div>
            </div>
            <div class="letterforms-chirp" lang="en" dir="auto"><span>Profile timeline post still translates.</span></div>
          </article>
        </div>
      </main>
    `
    expect(extractBlocks(document.body, { skipSelectors: profileSkip }).map((b) => b.text)).toEqual([
      'Profile bio text still translates.',
      'Profile timeline post still translates.',
    ])

    const subpageSkip = matchRulesForUrl(builtinRules, 'x.com', '/x/followers').skipSelectors
    document.body.innerHTML = `
      <main>
        <div class="flex grow flex-col">
          <div class="sticky">
            <div><button type="button" aria-label="Back"><span><svg data-icon="icon-arrow-left"></svg></span></button></div>
            <div><div>X</div><div>@X</div></div>
          </div>
          <div class="sticky">
            <div><button type="button" aria-label="Back"><span><svg data-icon="icon-chevron-left-md"></svg></span></button></div>
            <h2>Post activity</h2>
          </div>
          <div role="link" data-href="/follower1">
            <div>
              <a href="/follower1"><div class="x-avatar"></div></a>
              <div>
                <div>
                  <div><a href="/follower1"><div>Follower One</div></a><a href="/follower1"><span dir="ltr">@follower1</span></a></div>
                  <button type="button">Follow</button>
                </div>
                <div dir="auto"><span>Follower bio still translates.</span></div>
              </div>
            </div>
          </div>
        </div>
      </main>
    `
    expect(extractBlocks(document.body, { skipSelectors: subpageSkip }).map((b) => b.text)).toEqual([
      'Follower bio still translates.',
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
    expect(skipSelectors).toEqual(expect.arrayContaining(['header[role="banner"]', '.GlobalNav', 'button']))
    expect(skipSelectors).not.toContain('header')

    document.body.innerHTML = `
      <header role="banner" class="HeaderMktg header-logged-out">
        <a href="/login">Sign in</a>
        <a href="/signup">Sign up</a>
      </header>
      <header data-component="SplitPageLayout.Header">
        <div>Commit message header that should still translate.</div>
      </header>
    `
    expect(extractBlocks(document.body, { skipSelectors }).map((b) => b.text)).toEqual([
      'Commit message header that should still translate.',
    ])
  })

  it('skips code blob lines, file tree sidebar, sticky header, size banner, and commit metadata while keeping commit message translatable', () => {
    const { skipSelectors } = matchRulesForUrl(builtinRules, 'github.com', '/org/repo/blob/main/src/app.ts')
    document.body.innerHTML = `
      <main>
        <div id="repos-file-tree-sidebar">
          <h2>Files</h2>
          <div role="tree"><div role="treeitem">smoke.blood</div></div>
        </div>
        <div id="repos-split-pane-content">
          <div data-testid="breadcrumbs-filename">/smoke.blood</div>
          <div data-testid="latest-commit">
            <div data-testid="author-avatar">kitlangton</div>
            <div data-testid="latest-commit-html">refactor(ui): migrate remaining callers</div>
          </div>
          <div data-testid="latest-commit-details">
            <a href="/org/repo/commit/2415b3b">2415b3b</a>
            <relative-time>5 days ago</relative-time>
          </div>
          <div class="react-code-size-details-banner">
            <div data-testid="blob-size">303 lines (279 loc) · 12.9 KB</div>
          </div>
          <div id="repos-sticky-header" class="react-blob-view-header-sticky">
            <button type="button">Code</button>
            <button type="button">Blame</button>
            <div data-testid="blob-size">303 lines (279 loc) · 12.9 KB</div>
          </div>
          <div class="codeBlobWrapper__v-bhvc">
            <div class="react-code-file-contents codeFileContents__8OkEdf">
              <div class="react-line-numbers-no-virtualization">
                <div class="react-line-number react-code-text">1</div>
              </div>
              <div class="react-code-lines codeLines__kMKxeW">
                <div id="LC1" class="react-code-text react-file-line">/// Cross-platform native GUI showcase</div>
                <div id="LC2" class="react-code-text react-file-line">pub const W: u64 = 640u64</div>
              </div>
            </div>
          </div>
        </div>
      </main>
    `
    expect(extractBlocks(document.body, { skipSelectors }).map((b) => b.text)).toEqual([
      'refactor(ui): migrate remaining callers',
    ])
  })

  it('skips blame code lines and blame gutter while translating rendered Markdown blob previews', () => {
    const blameSkip = matchRulesForUrl(builtinRules, 'github.com', '/org/repo/blame/main/src/app.ts').skipSelectors
    document.body.innerHTML = `
      <main>
        <div class="codeBlobWrapper__v-bhvc">
          <div class="virtualBlameWrapper__eESMn0">
            <div class="blameSegmentWrapper__N8xYS8">
              <div class="blameForRange__ZztvUL">Release 0.0.19</div>
              <div class="lineCodePairs__eWZ-Y7">
                <div class="react-code-text react-code-line-contents">
                  <div id="LC1" class="react-file-line" data-testid="code-cell">/// Cross-platform native GUI showcase</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
    `
    expect(extractBlocks(document.body, { skipSelectors: blameSkip })).toEqual([])

    const mdSkip = matchRulesForUrl(builtinRules, 'github.com', '/org/repo/blob/main/README.md').skipSelectors
    document.body.innerHTML = `
      <main>
        <div id="repos-file-tree-sidebar"><h2>Files</h2></div>
        <div class="react-code-size-details-banner"><div data-testid="blob-size">42 lines · 2.1 KB</div></div>
        <div id="repos-sticky-header"><button type="button">Preview</button><button type="button">Code</button></div>
        <section class="blobContentSection__g1-z7P blobContentSectionMarkdown__5cydiO">
          <div class="markdownBlob__6s-Qd9">
            <article class="markdown-body">
              <h1>Project Overview</h1>
              <p>An open-source browser extension for bilingual translation.</p>
            </article>
          </div>
        </section>
      </main>
    `
    expect(extractBlocks(document.body, { skipSelectors: mdSkip }).map((b) => b.text)).toEqual([
      'Project Overview',
      'An open-source browser extension for bilingual translation.',
    ])
  })

  it('skips repo home file table, branch counters, and non-description sidebar items while translating About description and README', () => {
    const { skipSelectors } = matchRulesForUrl(builtinRules, 'github.com', '/rxliuli/imp-translate')
    document.body.innerHTML = `
      <main>
        <div id="repo-title-component">imp-translate</div>
        <div class="Box_4__lMmroC">
          <a href="/rxliuli/imp-translate/branches">1 Branch</a>
          <a href="/rxliuli/imp-translate/tags">96 Tags</a>
        </div>
        <div data-testid="directory-content">
          <table><tbody><tr><td>lib/rules.txt</td><td>update rules</td></tr></tbody></table>
        </div>
        <article class="markdown-body">
          <p>README paragraph that should translate.</p>
        </article>
        <div class="sidebarSection__oqw6Y8">
          <h2 class="sectionHeading__4n11uG">About</h2>
          <p class="description__ej4leF">An open-source extension for bilingual translation.</p>
          <div class="mt-2">GPL-3.0 license</div>
          <div class="insights__9SON7y">23 stars</div>
        </div>
        <div class="sidebarSection__oqw6Y8">
          <h2 class="sectionHeading__4n11uG">Languages</h2>
          <ul class="languageList__0mbjU5"><li>TypeScript 90%</li></ul>
        </div>
      </main>
    `
    expect(extractBlocks(document.body, { skipSelectors }).map((b) => b.text)).toEqual([
      'README paragraph that should translate.',
      'An open-source extension for bilingual translation.',
    ])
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
