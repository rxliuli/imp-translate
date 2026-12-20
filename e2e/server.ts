import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { serve } from '@hono/node-server'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const appleRejectionBrFixture = readFileSync(
  resolve(__dirname, '../lib/__fixtures__/apple-rejection-br.html'),
  'utf-8',
)
const appleCompliancePreEmailFixture = readFileSync(
  resolve(__dirname, '../lib/__fixtures__/apple-compliance-pre-email.html'),
  'utf-8',
)
// React 19 page for replace-mode regressions; react-app.js is a prebuilt
// bundle of react-app.src.jsx (rebuild command in that file).
const reactAppHtml = readFileSync(resolve(__dirname, 'static/react-app.html'), 'utf-8')
const reactAppJs = readFileSync(resolve(__dirname, 'static/react-app.js'), 'utf-8')

const pages: Record<string, string> = {
  '/': `<!DOCTYPE html>
<html lang="en">
<head><title>Test Home</title></head>
<body>
  <h1>Home Page</h1>
  <p>This is the home page for testing translation.</p>
  <a href="/page2" id="link-page2">Go to Page 2</a>
  <a href="/sample.pdf" id="link-pdf">Open PDF</a>
</body>
</html>`,
  '/page2': `<!DOCTYPE html>
<html lang="en">
<head><title>Test Page 2</title></head>
<body>
  <h1>Second Page</h1>
  <p>This is the second page with different content for testing.</p>
  <a href="/" id="link-home">Back to Home</a>
</body>
</html>`,
  '/page3': `<!DOCTYPE html>
<html lang="en">
<head><title>Test Page 3</title></head>
<body>
  <h1>Third Page</h1>
  <p>Yet another page to verify navigation behavior.</p>
</body>
</html>`,
  '/dynamic-text': `<!DOCTYPE html>
<html lang="en">
<head><title>Dynamic Text</title></head>
<body>
  <div id="tweet">
    <span id="tweet-text">This is a truncated message</span>
  </div>
  <button id="show-more">Show more</button>
  <script>
    document.getElementById('show-more').addEventListener('click', function() {
      var span = document.getElementById('tweet-text');
      var textNode = span.firstChild;
      if (textNode && textNode.nodeType === 3) {
        textNode.textContent = textNode.textContent + ' that continues with much more content after expanding';
      }
    });
  </script>
</body>
</html>`,
  '/details': `<!DOCTYPE html>
<html lang="en">
<head><title>Details Toggle</title></head>
<body>
  <p>Visible paragraph above the rules.</p>
  <details id="rule">
    <summary>Rule: Be civil</summary>
    <div id="rule-animator" style="display:none">
      <p id="rule-text">Please be kind to one another. Insults will not be tolerated.</p>
    </div>
  </details>
  <script>
    document.getElementById('rule').addEventListener('toggle', function() {
      document.getElementById('rule-animator').style.display = this.open ? 'block' : 'none';
    });
  </script>
</body>
</html>`,
  '/shadow-roots': `<!DOCTYPE html>
<html lang="en">
<head><title>Shadow Roots</title></head>
<body>
  <h1>Shadow root page</h1>
  <p>This light DOM paragraph has enough words to be translated as a block.</p>
  <div id="header">
    <span>Header area</span>
    <!-- Hidden hosts, like GitHub's <tool-tip class="sr-only">: the walker
         visits them, finds nothing visible, and used to adopt styles anyway. -->
    <x-tip id="tip1" style="display:none">Dismiss alert</x-tip>
    <x-tip id="tip2" style="display:none">Close the dialog</x-tip>
    <!-- Block host with slotted light-DOM text, like <include-fragment>. -->
    <x-frag id="frag">Uh oh! There was an error while loading this fragment. Please reload the page.</x-frag>
  </div>
  <x-card id="card"></x-card>
  <script>
    for (const id of ['tip1', 'tip2']) {
      const root = document.getElementById(id).attachShadow({ mode: 'open' })
      root.innerHTML = '<style>:host { position: absolute; }</style><slot></slot>'
    }
    document.getElementById('frag').attachShadow({ mode: 'open' }).innerHTML =
      '<style>:host { display: block; }</style><slot></slot>'
    // A host whose shadow content IS translated.
    document.getElementById('card').attachShadow({ mode: 'open' }).innerHTML =
      '<p id="inner">This paragraph lives inside a shadow root and should be translated.</p>'
  </script>
</body>
</html>`,
  '/inner-scroll': `<!DOCTYPE html>
<html lang="en">
<head><title>Inner Scroll</title></head>
<body style="margin:0;overflow:hidden">
  <div id="scroll-container" style="height:200px;overflow-y:auto">
    <p>Visible message one</p>
    <p>Visible message two</p>
    <p>Visible message three</p>
    <div style="height:3000px"></div>
    <p id="bottom-msg">Hidden message at bottom</p>
  </div>
</body>
</html>`,
  '/sibling-after-translate': `<!DOCTYPE html>
<html lang="en">
<head><title>Sibling After Translate</title></head>
<body>
  <div id="block">
    <span id="text">This is a long sentence that should be translated as one block. Source:</span>
  </div>
  <button id="add-mention">Add mention</button>
  <script>
    document.getElementById('add-mention').addEventListener('click', function() {
      var block = document.getElementById('block');
      var wrapper = document.createElement('div');
      wrapper.id = 'mention-wrapper';
      wrapper.style.display = 'inline-flex';
      wrapper.innerHTML = '<a href="/user" id="mention-link">@user</a>';
      block.appendChild(wrapper);
    });
  </script>
</body>
</html>`,
  '/shady-text-rewrite': `<!DOCTYPE html>
<html lang="en">
<head><title>ShadyDOM Text Rewrite</title></head>
<body>
  <h1 style="display: flex;">
    <yt-formatted-string id="video-title" style="display: block;">My Little Pony Crystal and Sidekick's Magical Adventure! Super Toons TV - Cartoons</yt-formatted-string>
  </h1>
  <button id="rewrite-same">Rewrite same text</button>
  <button id="rewrite-different">Rewrite different text</button>
  <script>
    (function() {
      var el = document.getElementById('video-title');
      // Track only the page's own logical text node, just like YouTube's
      // Polymer ShadyDOM root does (unaware of extension-injected <br>/<font>).
      var tracked = el.firstChild;
      function shadySetText(nextText) {
        if (tracked && tracked.parentNode === el) {
          el.removeChild(tracked);
        }
        tracked = document.createTextNode(nextText);
        el.appendChild(tracked);
      }
      document.getElementById('rewrite-same').addEventListener('click', function() {
        shadySetText("My Little Pony Crystal and Sidekick's Magical Adventure! Super Toons TV - Cartoons");
      });
      document.getElementById('rewrite-different').addEventListener('click', function() {
        shadySetText("Building a Fast Browser Extension with TypeScript and Modern Web APIs");
      });
    })();
  </script>
</body>
</html>`,
  // Simulates Google Calendar's Soy / Incremental DOM agenda list: clicking any
  // task re-patches the whole [role="main"] subtree in place — reusing every
  // host element (so data-imp-translated / data-imp-text stay intact) while
  // elementClose() clears all trailing non-template child nodes (<br>, ' ',
  // <font class="imp-translate-result">) and Soy htmlToNodes swaps the #text
  // node of titles containing "&" for a fresh #text with the same source text.
  // Simultaneously opens a separate [role="dialog"] outside [role="main"].
  '/incremental-dom': `<!DOCTYPE html>
<html lang="en">
<head><title>Incremental DOM Agenda</title></head>
<body>
  <header>
    <div id="header-range">Dec 2026 - Dec 2027</div>
  </header>
  <div role="main" id="agenda">
    <div id="date-1" class="date">Dec, Thu</div>
    <div id="lunar-1" class="lunar">农历十月 ~ 十一月</div>
    <div id="allday-1" class="allday">All day</div>
    <div id="task-1" role="button" class="task">[SEO] 2-week check: store.rxliuli.com GSC &amp; indexing</div>
    <div id="task-2" role="button" class="task">Review twitter-filter metrics and cache hit rate</div>
    <div id="look-more-wrap"><button id="look-more-btn"><span id="look-more-label">Look for more</span></button></div>
  </div>
  <button id="reset-inplace-text">Reset text in place</button>
  <div id="dialog-host"></div>
  <script>
    (function() {
      var openCount = 0;
      function clearTrailing(el) {
        while (el.childNodes.length > 1) {
          el.removeChild(el.lastChild);
        }
      }
      function patchAgenda(selectedTitle) {
        // Reuse every host element (preserving data-imp-* attributes), strip
        // trailing injected children just like Incremental DOM clearUnvisitedDOM.
        clearTrailing(document.getElementById('date-1'));
        clearTrailing(document.getElementById('lunar-1'));
        clearTrailing(document.getElementById('allday-1'));
        clearTrailing(document.getElementById('task-2'));
        clearTrailing(document.getElementById('look-more-label'));

        // Titles with "&" go through Soy htmlToNodes: insert a fresh #text,
        // remove the old #text, and clear trailing injected nodes.
        var task1 = document.getElementById('task-1');
        var oldFirst = task1.firstChild;
        var fresh = document.createTextNode('[SEO] 2-week check: store.rxliuli.com GSC & indexing');
        task1.insertBefore(fresh, oldFirst);
        if (oldFirst) task1.removeChild(oldFirst);
        while (task1.childNodes.length > 1) {
          task1.removeChild(task1.lastChild);
        }

        openCount++;
        var host = document.getElementById('dialog-host');
        host.innerHTML =
          '<div role="dialog" id="task-dialog">' +
          '<h2 id="dialog-title">' + selectedTitle + '</h2>' +
          '<p id="dialog-body">Task details view number ' + openCount + ' opened from the agenda list.</p>' +
          '</div>';
      }
      document.getElementById('task-1').addEventListener('click', function() {
        patchAgenda('First task popup heading');
      });
      document.getElementById('task-2').addEventListener('click', function() {
        patchAgenda('Second task popup heading');
      });
      document.getElementById('reset-inplace-text').addEventListener('click', function() {
        var task2 = document.getElementById('task-2');
        task2.firstChild.data = 'Review twitter-filter metrics and cache hit rate';
      });
    })();
  </script>
</body>
</html>`,
  // Hostile page that immediately undoes our translation every time we insert
  // or write it: tests the sliding-window recovery guard so the extension gives
  // up instead of looping forever.
  '/incremental-dom-loop': `<!DOCTYPE html>
<html lang="en">
<head><title>Incremental DOM Strip Loop</title></head>
<body>
  <p id="strip-loop">This paragraph keeps having its translation stripped by a hostile page.</p>
  <script>
    (function() {
      var p = document.getElementById('strip-loop');
      var original = p.textContent;
      var obs = new MutationObserver(function() {
        var stripped = p.querySelectorAll('.imp-translate-result, .imp-translate-br');
        if (stripped.length > 0) {
          stripped.forEach(function(n) { n.remove(); });
        }
        if (p.firstChild && p.firstChild.nodeType === 3 && p.firstChild.data.indexOf('[翻译]') !== -1) {
          p.firstChild.data = original;
        }
      });
      obs.observe(p, { childList: true, subtree: true, characterData: true });
    })();
  </script>
</body>
</html>`,
  '/apple-rejection-br': `<!DOCTYPE html>
<html lang="en">
<head><title>Apple Rejection (br-br)</title></head>
<body>
${appleRejectionBrFixture}
</body>
</html>`,
  '/apple-compliance-pre': `<!DOCTYPE html>
<html lang="en">
<head><title>Apple Compliance Email (prose pre)</title></head>
<body>
${appleCompliancePreEmailFixture}
<pre id="code-sample"><code>const shouldNotTranslate = "keep untouched";</code></pre>
</body>
</html>`,
  '/folder-class-toggle': `<!DOCTYPE html>
<html lang="en">
<head>
  <title>Folder Class Toggle</title>
  <style>
    .folder-content { display: none; }
    .folderlabel.is-open + .folder-content { display: block; }
  </style>
</head>
<body>
  <p>Visible intro paragraph above the folder.</p>
  <div id="label" class="folderlabel">Click to expand</div>
  <div class="folder-content">
    <p id="hidden-text">This paragraph starts hidden and becomes visible only via a CSS class change.</p>
  </div>
  <script>
    document.getElementById('label').addEventListener('click', function() {
      this.classList.toggle('is-open');
    });
  </script>
</body>
</html>`,
  '/scoped': `<!DOCTYPE html>
<html lang="en">
<head><title>Scoped</title></head>
<body>
  <p data-target>This is a paragraph that the include rule should pick up.</p>
  <p>This plain paragraph sits outside the path-gated include scope.</p>
</body>
</html>`,
  '/regular': `<!DOCTYPE html>
<html lang="en">
<head><title>Regular</title></head>
<body>
  <p data-target>Pre-existing paragraph on the regular page.</p>
  <p>Plain paragraph rendered before SPA navigation occurs.</p>
</body>
</html>`,
  '/iframe-content': `<!DOCTYPE html>
<html lang="en">
<head><title>Iframe Content</title></head>
<body>
  <p>This paragraph lives inside an iframe and should be translated.</p>
</body>
</html>`,
  '/with-iframes': `<!DOCTYPE html>
<html lang="en">
<head><title>Page With Iframes</title></head>
<body>
  <h1>Main page content for translation testing.</h1>
  <iframe id="large-iframe" src="/iframe-content" width="400" height="200"></iframe>
  <iframe id="tiny-iframe" src="/iframe-content" width="1" height="1"></iframe>
  <button id="add-iframe">Add iframe</button>
  <script>
    document.getElementById('add-iframe').addEventListener('click', function() {
      var iframe = document.createElement('iframe');
      iframe.id = 'dynamic-iframe';
      iframe.src = '/iframe-content';
      iframe.width = '400';
      iframe.height = '200';
      document.body.appendChild(iframe);
    });
  </script>
</body>
</html>`,
  '/delayed-render': `<!DOCTYPE html>
<html lang="en">
<head><title>Delayed Render</title></head>
<body>
  <p>Initial content on page.</p>
  <button id="load-content">Load content</button>
  <script>
    document.getElementById('load-content').addEventListener('click', function() {
      var wrapper = document.createElement('div');
      wrapper.id = 'lazy-wrapper';
      wrapper.style.display = 'none';
      wrapper.innerHTML = '<p id="lazy-text">This content was loaded lazily after a delay.</p>';
      document.body.appendChild(wrapper);
      setTimeout(function() {
        wrapper.style.display = 'block';
      }, 300);
    });
  </script>
</body>
</html>`,
  '/deferred-visible': `<!DOCTYPE html>
<html lang="en">
<head><title>Deferred Visible</title></head>
<body>
  <p>Visible paragraph for initial translation.</p>
  <div id="deferred" style="display:none">
    <p id="deferred-text">This content was hidden during initial render but becomes visible after framework hydration completes.</p>
  </div>
</body>
</html>`,
  '/style-csstext-clamped': `<!DOCTYPE html>
<html lang="en">
<head>
  <title>Clamped Title Style Overwrite</title>
  <style>
    .card { width: 260px; padding: 12px; }
    .card-title {
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      max-height: 44px;
      line-height: 22px;
      font-size: 16px;
      text-decoration: none;
      color: #111;
    }
  </style>
</head>
<body>
  <div class="card" id="video-card">
    <a class="card-title" id="video-title" href="#watch">
      <span>This is a long video title that wraps onto two lines in a clamped card container</span>
    </a>
  </div>
  <script>
    const card = document.getElementById('video-card');
    const title = document.getElementById('video-title');
    // Mirrors YouTube's bSE.style hover ambient color handler: writes
    // style.cssText on enter and clears style.cssText on leave.
    card.addEventListener('mouseenter', function() {
      title.style.cssText = 'color: rgba(221, 236, 253, 1)';
    });
    card.addEventListener('mouseleave', function() {
      title.style.cssText = '';
    });
  </script>
</body>
</html>`,
  '/grok-stream': `<!DOCTYPE html>
<html lang="en">
<head><title>Streaming Answer</title></head>
<body>
  <ul id="answer">
    <li id="stream-li"><span><span class="chunk">This launch triggered</span></span></li>
  </ul>
  <div id="chat"></div>
</body>
</html>`,
  // Mimics an x.com long-form post: one flat div with white-space:pre-wrap,
  // only inline children, paragraph breaks as literal \\n\\n INSIDE span text
  // (some spans crossing paragraph boundaries), and an inline link mid-
  // paragraph. The div content is deliberately written without formatting
  // whitespace — every newline inside #longpost is intentional.
  // x.com "Show more": the collapsed tweet is ONE span whose text already
  // contains a blank line. Expanding makes React swap that span's text node
  // for the full post — React knows nothing about the clone our blank-line
  // split created for the collapsed tail.
  '/x-showmore': `<!DOCTYPE html>
<html lang="en">
<head><title>Show More</title></head>
<body>
<div id="tweet" style="white-space: pre-wrap"><span id="lead">Opening paragraph of the tweet text.

Collapsed tail paragraph that gets cut https://t.co/abc</span></div>
<button id="show-more">Show more</button>
<script>
  var reactTextNode = document.getElementById('lead').firstChild
  document.getElementById('show-more').addEventListener('click', function () {
    reactTextNode.nodeValue =
      'Opening paragraph of the tweet text.\\n\\nCollapsed tail paragraph that gets cut short but continues here.\\n\\nThird paragraph revealed on expand.'
  })
</script>
</body>
</html>`,
  // x.com "Show more" where the truncated text has NO blank line: the whole
  // tweetText div is translated as one block and marked. Expanding swaps the
  // text for a multi-paragraph post — it must be re-segmented, not
  // retranslated as one block on the div.
  '/x-showmore-nosplit': `<!DOCTYPE html>
<html lang="en">
<head><title>Show More (no split)</title></head>
<body>
<div id="tweet" style="white-space: pre-wrap"><span id="lead">Following the first snowfall, netizens are flocking to the palace to take pictures of the beloved royal https://t.co/xyz</span></div>
<button id="show-more">Show more</button>
<script>
  var reactTextNode = document.getElementById('lead').firstChild
  document.getElementById('show-more').addEventListener('click', function () {
    reactTextNode.nodeValue =
      'Following the first snowfall, netizens are flocking to the palace to take pictures of the beloved royal kittens.\\n\\nMost royal cats are descendants of the emperors pets and guard the library.\\n\\nThey have also been a source of revenue for the palace.'
  })
</script>
</body>
</html>`,
  // x.com (XDS redesign) "Show more": unlike legacy X (which mutates the lead
  // span's text node in place), XDS unmounts the collapsed lead span + button
  // and appends a brand-new expanded <span>. Our cloned tail span and leading
  // \n\n separator from the collapsed split must be removed instead of staying
  // orphaned in front of the new expanded span.
  '/x-showmore-remount': `<!DOCTYPE html>
<html lang="en">
<head><title>Show More (XDS remount)</title></head>
<body>
<div id="bar">
  <button id="toggle-original" type="button">Show original</button>
</div>
<div id="tweet" style="white-space: pre-wrap"><span id="lead">Folders to exclude from Spotlight and backups

~/Library/Caches
~/.grok</span> <button id="show-more" type="button">Show more</button></div>
<script>
  var expandedEl = null
  document.getElementById('show-more').addEventListener('click', function () {
    var tweet = document.getElementById('tweet')
    var lead = document.getElementById('lead')
    var btn = document.getElementById('show-more')
    if (lead) lead.remove()
    if (btn) {
      if (btn.previousSibling && btn.previousSibling.nodeType === 3 && btn.previousSibling.nodeValue === ' ') {
        btn.previousSibling.remove()
      }
      btn.remove()
    }
    expandedEl = document.createElement('span')
    expandedEl.id = 'expanded'
    expandedEl.textContent =
      'Folders to exclude from Spotlight and backups\\n\\n~/Library/Caches\\n~/.grok\\n\\nWrite frequency matters even more than size for SSD lifespan.'
    tweet.appendChild(expandedEl)
  })
  // Simulates clicking X's "Show original" after expanding (remounts the span a second time).
  document.getElementById('toggle-original').addEventListener('click', function () {
    var tweet = document.getElementById('tweet')
    if (expandedEl) expandedEl.remove()
    expandedEl = document.createElement('span')
    expandedEl.id = 'original-expanded'
    expandedEl.textContent =
      'Original headline before Grok translation\\n\\n~/Library/Caches\\n~/.grok\\n\\nOriginal closing paragraph about SSD writes.'
    tweet.appendChild(expandedEl)
  })
</script>
</body>
</html>`,
  '/react-app': reactAppHtml,
  // Replace mode: paragraphs with inline elements are translated as segments.
  '/replace-mode': `<!DOCTYPE html>
<html lang="en">
<head><title>Replace Mode</title></head>
<body>
  <nav id="nav"><a href="/login" id="login">Log in</a> <button id="save">Save</button></nav>
  <h1 id="title">Replace mode test page</h1>
  <p id="plain">This is a plain paragraph that should be replaced in place.</p>
  <p id="linked">Please read <a href="/docs" id="docs-link">the documentation</a> before you start.</p>
  <footer id="footer"><p id="footer-note">Footer notice for this page</p></footer>
</body>
</html>`,
  // Replace mode fallbacks: #rewrite gets an output that can't be poured into
  // its nodes (structural rewrite), #punct a comma segment that comes back
  // empty (node cleared). See mockTranslate.
  '/replace-rewrite': `<!DOCTYPE html>
<html lang="en">
<head><title>Replace Rewrite</title></head>
<body>
  <p id="rewrite">REWRITE: please read <a href="/guide" id="guide-link" class="g">the guide</a> carefully.</p>
  <p id="punct"><a href="/a">Apples</a>, <a href="/p">pears</a> and plums</p>
  <p id="droptags">DROPTAGS: see <a href="/notes" id="notes-link">the notes</a><sup id="cite">[1]</sup> for more.</p>
</body>
</html>`,
  // A page script that touches every rewrite of ours (appends a node to the
  // block whenever it shows a translation): replace mode must stop
  // rewriting it after a few rounds.
  '/replace-rewrite-loop': `<!DOCTYPE html>
<html lang="en">
<head><title>Replace Rewrite Loop</title></head>
<body>
  <p id="loop">REWRITE loop: the page keeps <b>changing</b> this block.</p>
  <script>
    setInterval(function () {
      var p = document.getElementById('loop');
      // Once per rewrite (a rewrite drops our earlier, whitespace-only node).
      var touched = [].some.call(p.childNodes, function (n) { return n.__touch; });
      if (touched || p.textContent.indexOf('[翻译]') === -1) return;
      var t = document.createTextNode(' ');
      t.__touch = true;
      p.appendChild(t);
    }, 200);
  </script>
</body>
</html>`,
  // Hostile page CSS: AO3's skin (1_site_screen_.css) plus the aggressive
  // resets / dark-mode-extension patterns. All of these used to reach into the
  // injected toast bar and push its buttons out of the viewport. The bar now
  // lives in a shadow root, so none of it may apply to its contents — and the
  // host rules must lose to the `:host … !important` boundary.
  '/hostile-css': `<!DOCTYPE html>
<html lang="en">
<head><title>Hostile CSS</title>
<style>
  select { vertical-align: text-top; width: 100%; min-width: 10.5em; }
  input, textarea { width: 100%; }
  button {
    background: #eee; color: #444; width: auto; font-size: 100%;
    line-height: 1.286; height: 1.286em; display: inline-block;
    padding: 0.25em 0.75em; border: 1px solid #bbb; box-sizing: content-box;
  }
  option { display: block; }
  body { text-transform: uppercase; letter-spacing: 2px; }
  * { box-sizing: content-box; font-size: 19px !important; }
  imp-translate-toast { display: none !important; position: static !important; width: 50px !important; }
</style>
</head>
<body>
  <h1>Hostile CSS page</h1>
  <p id="para">This paragraph has enough words to be translated as a single block.</p>
</body>
</html>`,
  '/x-longpost': `<!DOCTYPE html>
<html lang="en">
<head><title>Long Post</title></head>
<body>
<div id="longpost" style="white-space: pre-wrap"><span><span class="hl">The Manila week was not a summit, it was a staging ground for the chronology.</span><span>

How one week and one city turned into the first stitch of a new alignment that nobody had to name.

The Diplomat ran a piece about it at </span></span><a href="https://example.com/article" id="post-link">example.com/article</a><span> which is credible but far too cautious about the choreography.

Line one of the closing paragraph.
Line two stays in the same block.</span></div>
</body>
</html>`,
  '/x-multiline': `<!DOCTYPE html>
<html lang="en">
<head><title>Multi-line Tweet</title></head>
<body style="width: 390px; font: 17px/24px system-ui, sans-serif;">
<div id="tweet" style="white-space: pre-wrap"><span>&gt;Claude Max 20x
&gt;Weekly usage 8% Fable 0%
&gt;Ask it to review code before bed
&gt;Wake up
&gt;Weekly usage 61% Fable 77%
&gt;Ask what it did
&gt;Just reviewed code</span></div>
<div id="short-multiline" style="white-space: pre-wrap"><span>&gt;Wake up
&gt;Code
&gt;Sleep</span></div>
<p id="formatted-html">
  This ordinary paragraph wraps
  across two lines in source HTML.
</p>
</body>
</html>`,
  // AO3's two inline-item shapes: a tag list (<ul class="commas">,
  // li { display: inline }, the separators are CSS ::after content so there is
  // no text between the items) and the work action bar (<ul class="actions">,
  // li { display: inline-block }, one item holding a hidden dropdown). Neither
  // list has block children, so each used to collapse into a single block at
  // the end of the <ul>. #control is a plain paragraph: ordinary content must
  // keep translating as before.
  '/replace-cost-guards': `<!DOCTYPE html>
<html lang="en">
<head><title>Replace Cost Guards</title></head>
<body>
  <p id="plain-block">Plain single node paragraph for unified batching.</p>
  <p id="seg-block">Read <a href="/guide">the guide</a> carefully.</p>
  <p id="echo-block">ECHO <a href="/brand">GitHub</a></p>
  <div><span id="bare-timer">10s</span></div>
  <div><span id="live-ticker">Tick 0 live update</span></div>
  <script>
    (function () {
      var n = 10;
      setInterval(function () {
        n++;
        document.getElementById('bare-timer').textContent = n + 's';
      }, 450);
      var k = 0;
      setInterval(function () {
        k++;
        document.getElementById('live-ticker').textContent = 'Tick ' + k + ' live update';
      }, 450);
    })();
  </script>
</body>
</html>`,
  '/inline-items': `<!DOCTYPE html>
<html lang="en">
<head>
<title>Inline Items</title>
<style>
  ul.commas li { display: inline; }
  ul.commas li::after { content: ", "; }
  ul.commas li:last-child::after { content: ""; }
  ul.actions li { display: inline-block; margin-right: 8px; }
</style>
</head>
<body>
  <div id="tag-list-wrap">
    <ul id="tag-list" class="commas">
      <li id="tag-self-insert"><a href="/tags/self-insert">Self-Insert</a></li>
      <li id="tag-cyoa"><a href="/tags/cyoa">CYOA</a></li>
      <li id="tag-telekenesis"><a href="/tags/telekenesis">Telekenesis</a></li>
      <li id="tag-time-travel"><a href="/tags/time-travel">Time Travel</a></li>
      <li id="tag-fix-it"><a href="/tags/fix-it">Fix-It</a></li>
    </ul>
  </div>
  <div id="action-list-wrap">
    <ul id="action-list" class="actions">
      <li id="action-entire-work"><a href="/works/1?view_full_work=true">Entire Work</a></li>
      <li id="action-next-chapter"><a href="/works/1/chapters/2">Next Chapter</a></li>
      <li id="action-comments"><a href="/works/1/comments">Comments</a></li>
      <li id="action-share"><a href="#" aria-expanded="false">Share</a>
        <ul style="display:none">
          <li><a href="/share/tweet">Tweet</a></li>
          <li><a href="/share/tumblr">Tumblr</a></li>
        </ul>
      </li>
    </ul>
  </div>
  <p id="control">This paragraph sits outside both lists and must still be translated.</p>
  <span id="chapter-nav" style="float:right">
    <button id="bar-prev" class="btn">Prev</button>
    <select id="bar-select"><option>1. One</option></select>
    <button id="bar-next" class="btn">Next</button>
  </span>
</body>
</html>`,
}

// Per-test mock controls, reset on each server start (tests run serially per
// worker, so module-level state is safe). `delays` holds exact source texts
// the translation endpoint should stall on — this is how tests force
// translation responses to arrive out of order, reproducing streaming races.
interface MockLogEntry {
  texts: string[]
  receivedAt: number
  completedAt: number | null
}
const mockState = {
  delays: [] as { text: string; ms: number }[],
  log: [] as MockLogEntry[],
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

// Segment-encoded text (replace mode's translateSegments, see
// lib/segments.ts) keeps its <i id=N> tags; only each piece gets the
// prefix, so the result decodes back onto the same inline nodes. Two
// triggers exercise the fallbacks: a piece that is just "," comes back empty
// (the node is cleared), and text containing "REWRITE" comes back reordered
// with tag 0's text moved out in front and tag 0 left empty — a word-bearing
// node would go blank, so the block is rewritten structurally. Text
// containing "DROPTAGS" comes back translated but with every tag dropped.
// Accepts both id forms: the extension sends <i id=N>, older/other
// encoders <i id="N">.
const SEGMENT_RE = /(<i id=(?:"(\d+)"|(\d+))>)([\s\S]*?)(<\/i>)/g
const HAS_SEGMENT_RE = /<i id=(?:"\d+"|\d+)>/
function mockTranslate(text: string): string {
  if (text.includes('ECHO')) {
    return text
  }
  if (HAS_SEGMENT_RE.test(text) && text.includes('DROPTAGS')) {
    return '[翻译]' + text.replace(/<\/?i[^>]*>/g, '')
  }
  if (HAS_SEGMENT_RE.test(text) && text.includes('REWRITE')) {
    const tags = [...text.matchAll(SEGMENT_RE)]
    const first = tags.find((m) => (m[2] ?? m[3]) === '0')!
    const rest = tags.filter((m) => m !== first).reverse()
    return (
      `[翻译]${first[4]}` +
      rest.map((m) => `${m[1]}[翻译]${m[4]}${m[5]}`).join('') +
      '<i id=0></i>'
    )
  }
  if (HAS_SEGMENT_RE.test(text)) {
    return text.replace(SEGMENT_RE, (_, open, _q, _u, body, close) =>
      body.trim() === ',' ? `${open}${close}` : `${open}[翻译]${body}${close}`,
    )
  }
  return `[翻译] ${text}`
}

const app = new Hono()

app.use('/v1/*', cors())

app.post('/v1/translate', async (c) => {
  const data = (await c.req.json()) as { texts: string[]; to: string; from?: string }
  const sourceTexts = data.texts ?? []
  const entry: MockLogEntry = { texts: sourceTexts, receivedAt: Date.now(), completedAt: null }
  mockState.log.push(entry)
  const delayMs = Math.max(
    0,
    ...mockState.delays.filter((d) => sourceTexts.includes(d.text)).map((d) => d.ms),
  )
  if (delayMs > 0) await sleep(delayMs)
  entry.completedAt = Date.now()

  return c.json({
    texts: sourceTexts.map((t) => mockTranslate(t)),
    from: 'en',
    usage: { inputTokens: 140, outputTokens: 20, upstreamRequests: 1 },
  })
})

app.post('/v1/chat/completions', async (c) => {
  const data = await c.req.json()
  const userMsg: string = data.messages?.find((m: any) => m.role === 'user')?.content ?? ''
  const tagRegex = /<t id="(\d+)">([\s\S]*?)<\/t>/g
  const sourceTexts: string[] = []
  let translated = ''
  let match
  while ((match = tagRegex.exec(userMsg)) !== null) {
    sourceTexts.push(match[2])
    translated += `<t id="${match[1]}">${mockTranslate(match[2])}</t>\n`
  }
  if (!translated) {
    sourceTexts.push(userMsg)
    translated = mockTranslate(userMsg)
  }

  const entry: MockLogEntry = { texts: sourceTexts, receivedAt: Date.now(), completedAt: null }
  mockState.log.push(entry)
  const delayMs = Math.max(
    0,
    ...mockState.delays.filter((d) => sourceTexts.includes(d.text)).map((d) => d.ms),
  )
  if (delayMs > 0) await sleep(delayMs)
  entry.completedAt = Date.now()

  return c.json({
    choices: [{
      message: { role: 'assistant', content: translated.trim() },
    }],
  })
})

app.post('/mock/delays', async (c) => {
  const body = await c.req.json()
  mockState.delays = body.delays ?? []
  return c.json({ ok: true })
})

app.get('/mock/log', (c) => c.json(mockState.log))

app.get('/react-app.js', (c) =>
  c.body(reactAppJs, 200, { 'Content-Type': 'text/javascript; charset=utf-8' }),
)

app.get('/sample.pdf', (c) => {
  return c.html(`<!DOCTYPE html>
<html lang="en">
<head><title>Fake PDF</title></head>
<body><p>This page has a .pdf URL but serves HTML for testing.</p></body>
</html>`)
})

app.get('/:path{.*}', (c) => {
  const html = pages[`/${c.req.param('path') ?? ''}`] ?? pages[c.req.path]
  if (html) return c.html(html)
  return c.notFound()
})

export function createTestServer(): { start(): Promise<string>; stop(): Promise<void> } {
  let server: ReturnType<typeof serve> | null = null

  return {
    async start() {
      mockState.delays = []
      mockState.log = []
      return new Promise<string>((resolve) => {
        server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, (info) => {
          resolve(`http://127.0.0.1:${info.port}`)
        })
      })
    },
    async stop() {
      if (server) server.close()
    },
  }
}
