import { checkConnection, exchangeCode, humanizeError } from '@rxliuli/imp-credits-sdk'
import { messager } from '@/lib/message'
import { getSettings, saveSettings, type TranslationProvider } from '@/lib/storage'
import { PROVIDER_CAPABILITIES, translate } from '@/lib/translator'
import { getCached, setCached, evictOldEntries } from '@/lib/cache'
import {
  createTranslateService,
  guardSegmentOutput,
  translateBatchTexts,
  translateSegmentsVia,
  type TranslateService,
} from '@/lib/translate-service'
import { eldDetectLanguage } from '@/lib/eld-detect'
import { parseRules, matchRulesForHostname, type SiteRule } from '@/lib/rules'
import { getEffectiveRules, setupRemoteRulesAlarm, fetchRemoteRulesIfNeeded } from '@/lib/remote-rules'
import type { PublicPath } from 'wxt/browser'
import { debugTime, isPdfUrl } from '@/lib/utils'
import { IMP_ORIGIN } from '@/lib/imp'
import { reviewPrompt } from '@/lib/review'

async function getMatchedRulesForHostname(hostname: string): Promise<SiteRule[]> {
  const effectiveRules = await getEffectiveRules()
  const rules: SiteRule[] = matchRulesForHostname(effectiveRules, hostname)
  try {
    const result = await browser.storage.local.get('settings')
    const settings = result.settings as Record<string, unknown> | undefined
    if (settings?.developerMode && typeof settings.customRules === 'string') {
      rules.push(...matchRulesForHostname(parseRules(settings.customRules), hostname))
    }
  } catch {}
  return rules
}

function hostnameFromUrl(url: string | undefined): string {
  if (!url) return ''
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

async function injectContentScript(tabId: number, frameId?: number) {
  const t = debugTime(`injectContentScript(tabId=${tabId}${frameId !== undefined ? `, frameId=${frameId}` : ''})`)
  const target = frameId !== undefined
    ? { tabId, frameIds: [frameId] }
    : { tabId, allFrames: true }
  await browser.scripting.executeScript({
    target,
    files: ['/inject.js'],
  })
  t('executeScript resolved')
}

async function getTabTranslatingLang(tabId: number): Promise<string | null> {
  const key = `tab_translating_${tabId}`
  const result = await browser.storage.session.get(key)
  return (result[key] as string) ?? null
}

async function setTabTranslatingLang(tabId: number, lang: string | null) {
  const key = `tab_translating_${tabId}`
  if (lang) {
    await browser.storage.session.set({ [key]: lang })
  } else {
    await browser.storage.session.remove(key)
  }
}

// Tabs whose committed document is a reload of a translating tab (or a PDF
// commit, which also stops translation). Kept in background memory rather than
// in storage.session precisely because the write has to be synchronous:
// onCommitted's storage read (`getTabTranslatingLang`) and the clear are
// cross-process round-trips, so a sub-frame's onDOMContentLoaded can slip
// between them and still see the pre-reload key. `frameId === 0` is the only
// writer (see onCommitted below); the entry is dropped by a deliberate start
// (startTranslationForTab), by the tab's next non-reload frame-0 commit, or
// when the tab is closed (tabs.onRemoved).
const reloadingTabs = new Set<number>()

const defaultIcon: Record<number, PublicPath> = {
  16: '/icon/16.png',
  32: '/icon/32.png',
  48: '/icon/48.png',
  96: '/icon/96.png',
  128: '/icon/128.png',
}

const activeIcon: Record<number, PublicPath> = {
  16: '/icon/active/16-active.png',
  32: '/icon/active/32-active.png',
  48: '/icon/active/48-active.png',
  96: '/icon/active/96-active.png',
  128: '/icon/active/128-active.png',
}

async function startTranslationForTab(
  tabId: number,
  targetLang: string,
  showToast = false,
) {
  const t = debugTime(`startTranslationForTab(tabId=${tabId})`)
  // A deliberate start supersedes the reload marker: `reloadingTabs` only
  // covers one reload's tail (until frame 0's commit clears the key and its
  // sub-frames have loaded), and a user asking to translate now means that
  // tail is over. Without this, a restart on a reloaded page would leave
  // every lazily added iframe untranslated until the next top-level
  // navigation.
  reloadingTabs.delete(tabId)
  await setTabTranslatingLang(tabId, targetLang)
  t('setTabTranslatingLang done')
  await browser.action.setIcon({ tabId, path: activeIcon })
  t('setIcon done')
  await injectContentScript(tabId)
  t('injectContentScript done')

  // Also send startTranslation directly. The content script's auto-init
  // only fires on FIRST injection; if inject.js was already loaded (e.g.
  // after stop + start for language switching), the second injection is a
  // no-op (__imp_injected guard) and auto-init never re-runs. The explicit
  // message is the reliable way to wake the content script back up.
  //
  // This is safe w.r.t. onDOMContentLoaded races: non-main frames no
  // longer send startTranslation (they only inject), and the main frame's
  // duplicate is handled by the content script's isTranslating guard.
  const tab = await browser.tabs.get(tabId)
  const rules = await getMatchedRulesForHostname(hostnameFromUrl(tab.url))
  t('rules fetched')
  const { displayMode } = await getSettings()
  await messager.sendMessage(
    'startTranslation',
    { targetLang, displayMode, showToast, rules },
    { tabId },
  )
  void reviewPrompt.recordAction()
  t('startTranslation sent')
}

async function stopTranslationForTab(tabId: number) {
  try {
    await messager.sendMessage('stopTranslation', undefined, { tabId })
  } catch {
    // Content script may not be loaded
  }
  await browser.action.setIcon({ tabId, path: defaultIcon })
  await setTabTranslatingLang(tabId, null)
}

async function isPageTranslating(tabId: number): Promise<boolean> {
  try {
    return (await messager.sendMessage('getState', undefined, { tabId })) === true
  } catch {
    return false
  }
}

async function toggleTranslationForActiveTab() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
  if (!tab?.id) return
  if (isPdfUrl(tab.url)) return
  if (await isPageTranslating(tab.id)) {
    await stopTranslationForTab(tab.id)
  } else {
    const settings = await getSettings()
    await startTranslationForTab(tab.id, settings.targetLang, true)
  }
}

// Mobile has no action popup, so the toolbar icon is the only way back to the
// in-page panel (restore / settings / language). Idle: start translation and
// open the panel. Translating: stop (restoring the original page) — the
// content script re-opens the panel itself, in its restored state
// ("Translate"), as part of handling the stopTranslation message below.
// Desktop keeps its popup and the keyboard keeps the toggle.
async function openPanelForActiveTab() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
  if (!tab?.id) return
  if (isPdfUrl(tab.url)) return
  if (await isPageTranslating(tab.id)) {
    await stopTranslationForTab(tab.id)
    return
  }
  const settings = await getSettings()
  await startTranslationForTab(tab.id, settings.targetLang, true)
}

async function isMobile(): Promise<boolean> {
  const info = await browser.runtime.getPlatformInfo()
  // Browser.PlatformOs has no iOS member upstream, so compare as plain strings.
  const os: string = info.os
  return os === 'android' || os === 'ios'
}

async function setupMobileAction() {
  if (await isMobile()) {
    await browser.action.setPopup({ popup: '' })
  }
}

function setupCacheCleanupAlarm() {
  browser.alarms.create('evict-old-cache', { periodInMinutes: 24 * 60 })
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'evict-old-cache') {
      evictOldEntries()
    }
  })
}

export default defineBackground(() => {
  setupRemoteRulesAlarm()
  setupCacheCleanupAlarm()

  browser.runtime.onInstalled.addListener(() => {
    void setupMobileAction()
    void reviewPrompt.ensureInstalled()
  })
  browser.runtime.onStartup.addListener(() => {
    void setupMobileAction()
    void reviewPrompt.ensureInstalled()
  })

  browser.action.onClicked.addListener(() => openPanelForActiveTab())

  // browser.commands is unavailable on Firefox Android
  // https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/commands#browser_compatibility
  if (import.meta.env.BROWSER !== 'firefox') {
    browser.commands.onCommand.addListener(async (command) => {
      if (command !== 'toggle-translate') return
      // Keyboard keeps the toggle — a keypress is deliberate.
      await toggleTranslationForActiveTab()
    })
  }

  messager.onMessage('getMatchedRulesForHostname', async ({ data }) => {
    return await getMatchedRulesForHostname(data.hostname)
  })

  const BATCH_PARAMS: Record<
    TranslationProvider,
    {
      batchWindowMs: number
      maxBatchSize: number
      maxBatchChars?: number
      /** Larger character ceiling for the latency-tolerant `translateBatch`
       * RPC (file translation, `priority: 'batch'`), which sends groups
       * sequentially and benefits from letting the server sub-batch up to its
       * 20,000-char cap. Defaults to `maxBatchChars`. */
      rpcMaxBatchChars?: number
    }
  > = {
    microsoft: { batchWindowMs: 50, maxBatchSize: 25 },
    google: { batchWindowMs: 50, maxBatchSize: 20, maxBatchChars: 14000 },
    openai: { batchWindowMs: 100, maxBatchSize: 8, maxBatchChars: 1000 },
    // Imp Credits is non-streaming LLM translation (~200-250 output tok/s), so
    // packing a dense viewport (6,000-8,000 chars) into one POST causes 7-10s
    // head-of-line blocking before the first paragraph renders. Capping
    // interactive batches at 1,500 chars (~350-450 output tokens) lets dense
    // viewports fan out into parallel ~1.2-2s progressive requests while
    // keeping small/medium bursts (<1,500 chars) coalesced into 1 POST (prompt
    // overhead stays <10% at ~141 prompt tokens/call). `translateBatch` (file
    // translation) retains the 20,000-char RPC cap.
    imp: {
      batchWindowMs: 120,
      maxBatchSize: 500,
      maxBatchChars: 1500,
      rpcMaxBatchChars: 20000,
    },
  }

  const services = new Map<TranslationProvider, TranslateService>()

  function getService(provider: TranslationProvider): TranslateService {
    let service = services.get(provider)
    if (!service) {
      const t = debugTime(`bg:createService(${provider})`)
      const { batchWindowMs, maxBatchSize, maxBatchChars } = BATCH_PARAMS[provider]
      service = createTranslateService({
        batchWindowMs,
        maxBatchSize,
        maxBatchChars,
        getCached,
        setCached,
        translator: async (texts, lang) => {
          const settings = await getSettings()
          const result = await translate(texts, lang, settings)
          return result.texts
        },
        onAfterFlush: () => evictOldEntries(),
      })
      services.set(provider, service)
      t('created')
    }
    return service
  }

  // Segment-encoded paragraphs (translateSegments) get their own services:
  // their batches need the segment prompt/HTML handling, and their cache
  // entries are prefixed so they never collide with plain-text ones. They opt
  // out of splitting: a cut inside an <i> tag makes decodeSegments drop the
  // paragraph (the provider translators cut between whole tags themselves).
  const SEGMENT_CACHE_PREFIX = 'seg:'
  const segmentServices = new Map<TranslationProvider, TranslateService>()

  function getSegmentService(provider: TranslationProvider): TranslateService {
    let service = segmentServices.get(provider)
    if (!service) {
      const { batchWindowMs, maxBatchSize, maxBatchChars } = BATCH_PARAMS[provider]
      service = createTranslateService({
        batchWindowMs,
        maxBatchSize,
        maxBatchChars,
        getCached: (text, lang) => getCached(SEGMENT_CACHE_PREFIX + text, lang),
        setCached: (text, lang, translated, options) =>
          setCached(SEGMENT_CACHE_PREFIX + text, lang, translated, options),
        translator: async (texts, lang) => {
          const settings = await getSettings()
          const result = await translate(texts, lang, settings, { segments: true })
          return result.texts
        },
        splitLongTexts: false,
        transformOutput: guardSegmentOutput,
        onAfterFlush: () => evictOldEntries(),
      })
      segmentServices.set(provider, service)
    }
    return service
  }

  messager.onMessage('translateSegments', async ({ data }) => {
    const settings = await getSettings()
    if (!PROVIDER_CAPABILITIES[settings.provider]?.supportsSegments) {
      return {
        segments: null,
        html: null,
        sentIndices: [],
        reason: `provider ${settings.provider} does not support segments`,
      }
    }
    // Imp Credits uses the exact same /api/v1/translate wire format and prompt
    // for plain and <i id=N> segment texts, so share the single batch queue to
    // avoid splitting every replace-mode scroll/page into two simultaneous POSTs.
    if (settings.provider === 'imp') {
      const service = getService('imp')
      return await translateSegmentsVia(data.segments, data.targetLang, (encoded, lang) =>
        service.translate(encoded, lang, {
          cacheKeyPrefix: SEGMENT_CACHE_PREFIX,
          splitLongTexts: false,
          transformOutput: guardSegmentOutput,
        }),
      )
    }
    const service = getSegmentService(settings.provider)
    return await translateSegmentsVia(data.segments, data.targetLang, (encoded, lang) =>
      service.translate(encoded, lang),
    )
  })

  messager.onMessage('translate', async ({ data }) => {
    const t = debugTime(`bg:translate(lang=${data.targetLang}, text="${data.text.slice(0, 40)}")`)
    const settings = await getSettings()
    t('getSettings done')
    const result = await getService(settings.provider).translate(data.text, data.targetLang)
    t('translate done')
    return result
  })

  // Exchanges the one-time code the connect content script read off the
  // success page's <meta> tag for a persistent Imp Credits api key. See
  // imp-credits docs/extension-integration.md for the full contract.
  messager.onMessage('impConnect', async (message) => {
    const code = message.data
    try {
      // The SDK exchanges the one-time code for { apiKey, baseUrl, model }.
      const profile = await exchangeCode({ code, origin: IMP_ORIGIN })
      await saveSettings({ provider: 'imp', imp: profile })
      return { ok: true }
    } catch (err) {
      console.error(
        '[imp-translate] impConnect failed:',
        err instanceof Error ? err.message : err,
      )
      // Humanize in `imp` mode so a 400 (invalid/already-used code) and a
      // network error both become something the banner can say.
      return { ok: false, error: humanizeError(err, 'imp') }
    }
  })

  // Zero-cost check whether the stored Imp api key is still valid, so the
  // options page's "Connected" badge reflects reality rather than just local
  // state. Deliberately calls the /me endpoint with `credentials: 'omit'` —
  // without it, a logged-in session's cookie would make a REVOKED key still
  // return 200, so the badge would show "Connected" while real requests 401.
  messager.onMessage('checkConnection', async ({ data: imp }) => {
    try {
      // The SDK GETs {baseUrl}/me with `credentials: 'omit'` — the status
      // check must reflect the KEY only, not a logged-in session cookie (which
      // would make a revoked key still return 200 and show "Connected").
      return await checkConnection({ baseUrl: imp.baseUrl, apiKey: imp.apiKey })
    } catch (err) {
      console.error(
        '[imp-translate] checkConnection failed:',
        err instanceof Error ? err.message : err,
      )
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'network error',
      } as const
    }
  })

  // The page-facing batch path (the web app sends 20 texts at a time, batching
  // by COUNT) used to call the provider directly, so BATCH_PARAMS never applied
  // here and 20 runs of 7,000 chars became one 140,000-char POST. This path now
  // enforces the same count/character bounds and split/in-flight rules as the
  // queue, and keeps the result 1:1 with the input, which callers rely on.
  messager.onMessage('translateBatch', async ({ data }) => {
    const t = debugTime(`bg:translateBatch(lang=${data.targetLang}, n=${data.texts.length})`)
    const settings = await getSettings()
    const { maxBatchSize, maxBatchChars, rpcMaxBatchChars } = BATCH_PARAMS[settings.provider]
    const priority = data.priority ?? 'batch'
    const results = await translateBatchTexts(data.texts, data.targetLang, {
      maxBatchSize,
      maxBatchChars: rpcMaxBatchChars ?? maxBatchChars,
      getCached,
      setCached,
      translate: async (texts, lang) =>
        (await translate(texts, lang, settings, { priority })).texts,
    })
    evictOldEntries()
    t('done')
    return results
  })

  messager.onMessage('startTab', async ({ data }) => {
    await startTranslationForTab(data.tabId, data.targetLang, true)
  })

  messager.onMessage('stopTab', async ({ data }) => {
    await stopTranslationForTab(data.tabId)
  })

  // Session key only — it is what drives the action icon, so the popup can
  // never disagree with it, and it is written before the content script
  // flips its own state, so a storage-triggered refetch (popup/main.tsx)
  // can't observe a half-started translation.
  messager.onMessage('getTabState', async ({ data }) => {
    return await getTabTranslatingLang(data.tabId)
  })

  messager.onMessage('getSelfTabState', async ({ sender }) => {
    const tabId = sender.tab?.id
    if (!tabId) return null
    return await getTabTranslatingLang(tabId)
  })

  messager.onMessage('stopSelfTab', async ({ sender }) => {
    const tabId = sender.tab?.id
    if (!tabId) return
    await setTabTranslatingLang(tabId, null)
    await browser.action.setIcon({ tabId, path: defaultIcon })
  })

  messager.onMessage('startSelfTab', async ({ sender, data }) => {
    const tabId = sender.tab?.id
    if (!tabId) return
    await setTabTranslatingLang(tabId, data.targetLang)
    // Turns the icon back on when this follows a mobile "Translate"
    // (restored → translating); idempotent for the plain lang-change case,
    // where the icon is already active.
    await browser.action.setIcon({ tabId, path: activeIcon })
    void reviewPrompt.recordAction()
  })

  messager.onMessage('isMobile', async () => {
    return await isMobile()
  })

  messager.onMessage('openOptionsPage', async () => {
    await browser.runtime.openOptionsPage()
  })

  messager.onMessage('detectLanguageBatch', ({ data }) => {
    return data.texts.map((text) => eldDetectLanguage(text))
  })

  messager.onMessage('refreshRemoteRules', async () => {
    await fetchRemoteRulesIfNeeded(true)
  })

  // Per WebExtension spec, per-tab action icons reset on navigation (Chrome +
  // Firefox follow this; Safari preserves them). Reapply on commit — the
  // earliest event we can hook — so the icon doesn't blink to default during
  // link nav. If the navigation turns out to be a reload, the reload branch
  // in onDOMContentLoaded below will revert it.
  browser.webNavigation.onCommitted.addListener(async (details) => {
    if (details.frameId !== 0) return
    // A reload (or navigating to a PDF) stops translation. Decide that
    // synchronously — before the first await — and publish it in
    // `reloadingTabs`, so the reload branch below (and every sub-frame
    // onDOMContentLoaded that races this listener) has a decision available
    // immediately, independent of how long the storage round-trips take.
    const stopsTranslation =
      details.transitionType === 'reload' || isPdfUrl(details.url)
    if (stopsTranslation) {
      reloadingTabs.add(details.tabId)
    } else {
      reloadingTabs.delete(details.tabId)
    }
    const lang = await getTabTranslatingLang(details.tabId)
    if (!lang) return
    if (stopsTranslation) {
      await setTabTranslatingLang(details.tabId, null)
      await browser.action.setIcon({ tabId: details.tabId, path: defaultIcon })
      return
    }
    await browser.action.setIcon({ tabId: details.tabId, path: activeIcon })
  })

  browser.webNavigation.onDOMContentLoaded.addListener(async (details) => {
    // Non-main frames (dynamically added iframes, sub-frames): drive them
    // explicitly from the background rather than letting inject.js self-start.
    // Sub-frame auto-init is disabled (it would read the session key on its
    // own and could win a race against frame 0's reload check, translating an
    // iframe on a page that was just reloaded).
    //
    // The guarantee here is the synchronous `reloadingTabs` check, NOT the
    // session key: onCommitted's clear is a cross-process round-trip, so a
    // sub-frame can reach this handler before the pre-reload key is gone. The
    // marker is written synchronously on commit, so it has no such window;
    // the key read below then only decides the non-reload case.
    // Not covered: if the service worker is torn down between the reload's
    // commit and this event, the in-memory marker is empty and this frame
    // falls back to the session key — i.e. it may translate once on a page
    // that was just reloaded. Accepted: an extra inject-and-start on a page
    // the user already stopped is cosmetic, and buying that last case would
    // need persistence, reintroducing the very round-trip being avoided.
    if (details.frameId !== 0) {
      if (reloadingTabs.has(details.tabId)) return
      const lang = await getTabTranslatingLang(details.tabId)
      if (!lang) return
      // Transient sub-frames (ad/embed iframes, especially common on Reddit)
      // often vanish between onDOMContentLoaded and the time these async calls
      // run, so executeScript / sendMessage reject with "No frame with id N".
      // That's expected, not an error — swallow it instead of letting it
      // surface as an uncaught promise rejection.
      try {
        // Inject only into this specific frame; allFrames:true would re-inject
        // into every frame including the main one (harmless thanks to the
        // __imp_injected guard, but wasteful).
        await injectContentScript(details.tabId, details.frameId)
        const tab = await browser.tabs.get(details.tabId)
        const rules = await getMatchedRulesForHostname(hostnameFromUrl(tab.url))
        const { displayMode } = await getSettings()
        // Target this frame only — broadcasting would needlessly re-wake every
        // already-translating frame in the tab.
        await messager.sendMessage(
          'startTranslation',
          { targetLang: lang, displayMode, rules },
          { tabId: details.tabId, frameId: details.frameId },
        )
      } catch {
        // Frame gone (or otherwise un-injectable) — nothing to translate.
      }
      return
    }

    if (isPdfUrl(details.url)) return
    const lang = await getTabTranslatingLang(details.tabId)
    if (!lang) return
    const t = debugTime(`onDOMContentLoaded(tabId=${details.tabId})`)

    try {
      const [result] = await browser.scripting.executeScript({
        target: { tabId: details.tabId },
        func: () =>
          (performance.getEntriesByType('navigation') as PerformanceNavigationTiming[])[0]
            ?.type,
      })
      if (result?.result === 'reload') {
        await setTabTranslatingLang(details.tabId, null)
        await browser.action.setIcon({ tabId: details.tabId, path: defaultIcon })
        t('reload detected, stopped')
        return
      }
    } catch {
      // scripting may fail on restricted pages; skip reload check
    }
    t('reload check done')

    await injectContentScript(details.tabId)
    t('injectContentScript done')
    const tab = await browser.tabs.get(details.tabId)
    const rules = await getMatchedRulesForHostname(hostnameFromUrl(tab.url))
    t('rules fetched')
    const { displayMode } = await getSettings()
    await messager.sendMessage(
      'startTranslation',
      { targetLang: lang, displayMode, rules },
      { tabId: details.tabId },
    )
    t('startTranslation sent')
  })

  browser.tabs.onRemoved.addListener(async (tabId) => {
    reloadingTabs.delete(tabId)
    await browser.storage.session.remove(`tab_translating_${tabId}`)
  })

  if (import.meta.env.DEV) {
    const activeTabId = async () =>
      (await browser.tabs.query({ active: true, currentWindow: true }))[0]?.id
    ;(globalThis as Record<string, unknown>).__imp = {
      start: async (lang?: string, tabId?: number) => {
        const id = tabId ?? (await activeTabId())
        if (!id) return null
        const settings = await getSettings()
        await startTranslationForTab(id, lang ?? settings.targetLang, false)
        return id
      },
      stop: async (tabId?: number) => {
        const id = tabId ?? (await activeTabId())
        if (!id) return null
        await stopTranslationForTab(id)
        return id
      },
      toggle: () => toggleTranslationForActiveTab(),
      // What clicking the toolbar icon does on mobile (see above).
      openPanel: () => openPanelForActiveTab(),
      state: async (tabId?: number) => {
        const id = tabId ?? (await activeTabId())
        if (!id) return null
        return { tabId: id, lang: await getTabTranslatingLang(id) }
      },
      review: reviewPrompt,
    }
  }
})
