# Site End-to-End Audit Checklists

When adding or updating rules in `lib/rules.txt` for a website, walk **every surface and interactive state** listed under that site in a real browser with the built extension loaded — do not stop after verifying only the single URL from a bug report.

## How to run an audit

1. Build the extension (`pnpm build` or `pnpm exec wxt build --mode development`) and load/reload it in Chrome (disable the store version if both are installed so only one instance runs).
2. Walk every row in the target site's checklist below, enabling translation on each page and checking both **desktop** and **mobile (`390×844`)** viewports where applicable.
3. For each page, inspect every `[data-imp-translated]` element (and visually spot-check mobile/complex layouts):
   - **Must skip**: navigation, headers, tabs, usernames/handles, timestamps/dates, counters, buttons, translation badges, composer placeholders, and transient status rows.
   - **Must translate**: actual user content (posts, replies, quotes, bios, titles, descriptions, answers, comments, messages).
4. Add or update rules in `lib/rules.txt` using structural/semantic selectors (avoid English-only `aria-label` when a structural hook exists), add regression tests in `lib/rules.test.ts`, and re-verify every modified surface live.
5. Keep URLs in this file and in `lib/rules.txt` **public or generic** — never commit private conversation UUIDs or personal-only links.

---

## Twitter / X (`x.com`)

> Supports both legacy `data-testid` DOM and the 2026-12 XDS (Tailwind + Base UI) redesign.

| Surface | URL / Repro | Viewports | Interactive states to trigger | Must skip | Must translate |
| --- | --- | --- | --- | --- | --- |
| Home timeline | `https://x.com/home` | Desktop + Mobile `390×844` | Scroll ~4000px to load dynamic posts; click `Show more` on a long post; switch `For you` / `Following`; open post `...` / Repost / Share / left-nav `More` / account switcher menus; focus/type in search box; hover action buttons/timestamps for tooltips; hover any username to open a user hover card (desktop) | Left nav, top header/tabs (`[data-top-chrome]`), author row (`.x-middot-group`: name, `@handle`, timestamp), `Ad` / `Paid partnership` / `Parody account` / `Automated by @user` / `Replying to @user` labels, `X reposted` / `Pinned`, dropdown/context menus (`[role="menu"]`), search combobox (`[role="listbox"]`), hover tooltips (`[role="tooltip"]`, XDS `x-tooltip-bg`), hover card display name + `@handle`, action bar, buttons, right-rail headings/filters | Tweet text, long-post paragraphs after `Show more`, quoted tweets, link-card headlines, hover card bio |
| Post detail | `https://x.com/kenn/status/2130626071494312395` (or any non-English post with Grok translation) | Desktop + Mobile `390×844` | Open a post showing built-in Grok translation; inspect inline reply box | Sticky `Post` back header, focal author block, timestamp + views row, `View quotes`, `Translated from …` / `Show original`, `Rate this translation:`, inline `Replying to @user` composer | Focal post body, replies, quoted posts |
| Post activity (Quotes / Reposts) | `https://x.com/kenn/status/2130626071494312395/quotes` & `/retweets` | Desktop | Switch tabs between Quotes / Reposts / Likes | Sticky `Post activity` back header (wrapped back button), tablist, author rows | Quote tweet bodies and quoted post content |
| Notifications | `https://x.com/notifications` | Desktop + Mobile `390×844` | Switch across `All`, `Priority`, `Mentions`; click into a grouped `Show all` (`/i/timeline?notification_id=...`) | Top `Notifications` header & tabs, event header lines (actor display names, `liked your post` / `reposted your reply` / `followed you` / `and N others`, `· 30m` timestamps), `Show all` link, subpage `Liked` back header | Post preview snippets (`.letterforms-chirp`) below notification headers, mention/reply bodies |
| Search | `https://x.com/search?q=javascript&src=typed_query` | Desktop | Check `Top` and `People` (`&f=user`) tabs | Search box/filters, tablist, `"Is this post relevant…"` callout, user name/`@handle`/Follow buttons | Matching posts, user bios |
| Profile | `https://x.com/x`, `https://x.com/kenn` | Desktop + Mobile `390×844` | Check `Posts`, `Replies`, `Media`, `Likes` tabs; verify sticky back bar does not suppress bio or timeline posts | Sticky profile back header, display name + `@handle`, metadata row (joined/location/category), follower/following counts, `Followed by …`, buttons | Profile bio, pinned & timeline posts |
| Followers / Following | `https://x.com/x/followers` | Desktop | Scroll to a user whose bio has a Grok `Translated from …` bar | Back header, user display name/`@handle`, `Follows you`, `Follow` button, non-article `Translated from …` bio bar | User bios |
| Bookmarks / Likes (History) | `https://x.com/i/history` | Desktop + Mobile `390×844` | Switch between Bookmarks and Likes tabs; check posts with `Parody account` / `Automated by @user` + `Replying to @user` labels | Page header, tabs, tweet chrome, post-header account labels (`Parody account`, `Automated by @user`, `Replying to @user`) | Saved / liked posts |
| Explore | `https://x.com/explore`, `https://x.com/explore/tabs/trending` | Desktop | Check visible tabs & trending cards (disable Clean Twitter if testing hidden feeds) | Tablist, section headings (`What's happening`, `Today's News`), metadata rows (`.x-middot-group`) | Trend names, news headlines |
| Grok standalone & dock | `https://x.com/i/grok` + right-rail Grok dock on `/home` | Desktop + Mobile `390×844` | Expand right-rail Grok dock (`Expand Grok`); toggle `Private`; open `Usage` and `Search chats` (`History` / `Media`) modals; check empty state | Rolling splash heading (`What should we explore?`), Lexical placeholder (`Ask anything`), `Private` notice (`role="status"`), `Usage` modal (`.x-commerce`, `[data-slot="xds-modal-header"]`), `History` modal (date groups, timestamps, chat list), model selector, buttons, left chat sidebar (`<nav>`) | — |
| Grok conversation | `https://x.com/i/grok/c/<id>` (click `Explain this post` on any post) | Desktop + Mobile `390×844` | Observe live streaming/thinking/browsing status (`Thinking`, `View X Video`, `Browsing …`, `Reading thread …`, `Searching …`); scroll to top embedded post card; expand `Thought for Ns`; click `N sources` drawer; open left sidebar (`Show sidebar`) | Embedded post card header (avatar, display name, `@handle`, `· Dec 9` date), live status & ticker/shimmer rows (`[role="status"]`, `.grok-trace-ticker`, `.grok-shimmer-text`), expanded thinking/search trace rows (`.grok-trace-row-enter`), inline source domain chips (`a[data-base-ui-click-trigger]`), `Sources` drawer heading & card favicon/domain badges, left sidebar `<nav>`, `Ask anything` | Embedded post body, user prompts, Grok answer body (`[data-streamdown]` inside `.grok-trace-soft-enter`), `Sources` card titles & snippets |

---

## Google Search (`www.google.*`, `/search` only)

| Surface | URL | Notes |
| --- | --- | --- |
| Web + AI Overview | `https://www.google.com/search?q=how+does+http+caching+work&hl=en` | Skip a11y skip links, `[role="navigation"]`, footer `#fbar`, AI Overview expand button; translate results & AI Overview |
| AI Mode | `https://www.google.com/search?q=how+does+http+caching+work&hl=en&udm=50` | Skip Google One upgrade promo link & nav; translate AI Mode answer |
| News | `https://www.google.com/search?q=rust+programming+language&hl=en&tbm=nws` | Translate headlines & snippets |

---

## YouTube (`*.youtube.com`)

| Surface | URL | Interactive states |
| --- | --- | --- |
| Home feed | `https://www.youtube.com/` | Modern `yt-lockup-view-model` cards; skip metadata/channel badges (`Mix`, `LIVE`, `New`, etc.) |
| Search results | `https://www.youtube.com/results?search_query=javascript` | Both `ytd-video-renderer` and `yt-lockup-view-model` |
| Watch page + comments | `https://www.youtube.com/watch?v=V6kJKxvbgZ0` | Expand description; expand comment replies; check related rail |
| Transcript panel | `https://www.youtube.com/watch?v=q1oh5UIun20` | Open transcript; verify timestamps (`0:00` / a11y labels) skipped and captions translated |

---

## Reddit (`*.reddit.com`, `old.reddit.com`)

| Surface | URL | Notes |
| --- | --- | --- |
| Home & Subreddit feed | `https://www.reddit.com/`, `https://www.reddit.com/r/programming/` | Skip sidebar nav, credit bars, action rows, legal footer, right-rail stats/mods; translate titles & sidebar rules/descriptions |
| Post detail & comments | `https://www.reddit.com/r/programming/comments/1xtmzs5/google_searchs_foundational_pagerank_patent_has/` | Skip `commentMeta`, comment action rows, sort dropdown |
| Search | `https://www.reddit.com/search/?q=twitter+export+followers+list&type=all&t=week` | Skip counter rows & community titles |
| Notifications | `https://www.reddit.com/notifications` | Skip notification templated titles & `sent-at`; translate bodies |
| Profile | `https://www.reddit.com/user/<username>/` | Skip display name, stats, trophies, achievements |
| Old Reddit | `https://old.reddit.com/`, `https://old.reddit.com/search?q=browser+extension+translate`, any comment thread | Skip `#header`, `.tagline`, `.flat-list.buttons`, sidebar chrome, search pane |

---

## GitHub (`github.com`)

| Surface | URL | Viewports | Interactive states / Notes |
| --- | --- | --- | --- |
| Dashboard | `https://github.com/` | Desktop | Skip `.dashboard-sidebar`, item metadata, classic feed repo links |
| Repo home & directory tree | `https://github.com/rxliuli/imp-translate`, `https://github.com/rxliuli/imp-translate/tree/main/lib` | Desktop + Mobile `390×844` | Skip file table (`[data-testid="directory-content"]`), branch/tag counters, sidebar stats/releases/contributors/languages, file tree sidebar (`#repos-file-tree-sidebar`), author & commit SHA; translate README & About description (`p[class*="description__"]`) |
| Code file (`/blob/`) | `https://github.com/rxliuli/imp-translate/blob/main/lib/dom.ts`, `https://github.com/anomalyco/blood/blob/334b7a6ceba4badaf1a3f38fdb7479b8a598c3cf/pkg/ui/examples/smoke.blood` | Desktop + Mobile `390×844` | Skip all code lines & line numbers (`.react-code-file-contents`, `.react-code-text`, `[class*="codeBlobWrapper__"]`), file tree sidebar + `Files` heading (`#repos-file-tree-sidebar`), sticky header (`#repos-sticky-header`), line/size banner (`.react-code-size-details-banner`), filename breadcrumb, author & commit SHA; commit message summary can translate |
| Markdown file (`/blob/.../README.md`) | `https://github.com/rxliuli/imp-translate/blob/main/README.md` | Desktop | Verify Preview mode translates `.markdown-body` prose while skipping file tree/sticky header/size banner; toggle `Code` (`?plain=1`) and verify raw markdown code lines are skipped |
| Blame view (`/blame/`) | `https://github.com/anomalyco/blood/blame/334b7a6ceba4badaf1a3f38fdb7479b8a598c3cf/pkg/ui/examples/smoke.blood` | Desktop | Skip code lines and blame gutter (`[class*="codeBlobWrapper__"]`, `.react-code-text`), file tree sidebar, sticky header |
| Issue / PR list & detail | `https://github.com/anomalyco/blood/issues`, `https://github.com/nicepkg/gpt-runner/issues/39` | Desktop | Skip ListView row metadata, `relative-time`, activity headers, metadata pane, comment composer; translate issue titles, bodies, and comments |
| Commit list & detail | `https://github.com/majd/ipatool/commits/main/`, `https://github.com/majd/ipatool/commit/3b02b4c55576562f2a55284cda9db9a4411d3067` | Desktop | Skip diffs (`table[data-diff-anchor]`), file tree, diff filenames, commit SHA/author/branch/files-changed header; translate commit messages |

---

## AI Chat Apps (`chatgpt.com`, `gemini.google.com`, `claude.ai`)

| Site | URL | Interactive states |
| --- | --- | --- |
| ChatGPT | `https://chatgpt.com/c/<id>` | Open a conversation with code blocks + markdown; skip sidebar `<nav>`, `<header>`, buttons, `[data-markdown-copy="exclude"]` |
| Gemini | `https://gemini.google.com/app/<id>` | Skip `bard-sidenav`, upsell/mode buttons, `.cdk-visually-hidden`, `hallucination-disclaimer` |
| Claude | `https://claude.ai/chat/<id>` | Skip `[data-testid="sidebar"]`, titlebar brand, session title, buttons, `[role="note"]` disclaimer |

---

## Telegram Web (`web.telegram.org`) & Discord (`discord.com`)

| Site | URL | Interactive states |
| --- | --- | --- |
| Telegram K & A | `https://web.telegram.org/k/`, `https://web.telegram.org/a/` | Start translation on chat list, then open a chat; skip side columns, chat header, service/date bubbles, composer, in-bubble timestamps/sender meta |
| Discord | `https://discord.com/channels/<server>/<channel>` | Check regular messages, replies, forwarded messages, channel topic bar & expanded topic modal, system messages, thread headings |

---

## Wikipedia (`*.wikipedia.org`)

| Surface | URL | Notes |
| --- | --- | --- |
| Article | `https://en.wikipedia.org/wiki/Public_Suffix_List` | Default walker translates article; skip `.mw-editsection` (`[edit]` links) |
