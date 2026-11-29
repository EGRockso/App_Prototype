import { safeUtmValue, readUtm, classifySource, propagateUtm } from "./acquisition.js?v=20261024-privacy";
import { analyticsConfig } from "./analytics-config.js?v=20261028-engagement";

export const SDK_URL = "https://eu-assets.i.posthog.com/static/1.380.0/array.js";
export const SDK_INTEGRITY = "sha384-OkAZ5oESfzEQoGLu0RgDrWPX37oaUYIxe0S5PLKr1SzTEaTH9G6lHvizeuw6EM/y";
export const CONSENT_KEY = "rockso_audience_consent_v1";
export const SESSION_KEY = "rockso_audience_session_v1";
export const TEST_KEY = "rockso_audience_local_test_v1";
export const ENGAGEMENT_CONSENT_VERSION = "2026-10-28.1";
export const BASE_CONSENT_VERSION = "2026-10-20.2";
export const CONSENT_VERSION = analyticsConfig.engagementEnabled === true ? ENGAGEMENT_CONSENT_VERSION : BASE_CONSENT_VERSION;
export const CTA_KEY = "rockso_audience_cta_v1";
const CTA_PLACEMENTS = new Set(["header", "hero", "features", "audience_athlete", "audience_coach", "audience_club", "closing"]);
const SECTION_IDS = new Set(["how-it-works", "smart-ai", "features", "for-whom", "science", "data"]);
const ENGAGEMENT_EVENTS = new Set(["landing_cta_clicked", "landing_section_viewed"]);
const CONSENT_DURATION = 180 * 24 * 60 * 60 * 1000;
const SESSION_DURATION = 30 * 60 * 1000;
const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const WAITLIST_TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.[0-9]{10}\.[a-f0-9]{64}$/i;
const PAGES = Object.freeze({
  "/": ["home_fr", "fr", "landing_page_viewed"],
  "/index.html": ["home_fr", "fr", "landing_page_viewed"],
  "/index-en.html": ["home_en", "en", "landing_page_viewed"],
  "/demo-login.html": ["early_access_fr", "fr", "early_access_page_viewed"],
  "/demo-login-en.html": ["early_access_en", "en", "early_access_page_viewed"],
});
const LEGAL_PAGES = new Set([
  "/privacy.html", "/privacy-en.html", "/cgu.html", "/terms-en.html",
  "/mentions-legales.html", "/legal-notice-en.html",
  "/account-deletion.html", "/account-deletion-en.html",
]);
const EVENTS = new Set([
  "landing_page_viewed", "early_access_page_viewed", "download_clicked",
  ...ENGAGEMENT_EVENTS,
]);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export { safeUtmValue, readUtm } from "./acquisition.js?v=20261024-privacy";

export function downloadPlatform(href, base) {
  if (!href || href.trim().startsWith("#")) return null;
  try {
    const url = new URL(href, base);
    if (url.protocol !== "https:" || url.username || url.password || url.hash) return null;
    if (url.hostname === "apps.apple.com" && /^\/(?:[a-z]{2}\/)?app\/(?:[^/]+\/)?id\d+$/.test(url.pathname)) return "ios";
    if (url.hostname === "testflight.apple.com" && /^\/join\/[a-z0-9]+$/i.test(url.pathname) && !url.search) return "ios";
    if (url.hostname === "play.google.com" && url.pathname === "/store/apps/details" && /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/i.test(url.searchParams.get("id") || "")) return "android";
  } catch { /* Invalid or relative non-download destination. */ }
  return null;
}

// All SDK enrichment is discarded. Rebuild the payload using a strict schema.
export function filterSdkEvent(event, context) {
  if (!context.allowed || !event || !EVENTS.has(event.event) || !UUID.test(context.id || "")) return null;
  const p = event.properties || {};
  const page = Object.values(PAGES).find(value => value[0] === p.page_id);
  if (!page || p.language !== page[1]) return null;
  if (ENGAGEMENT_EVENTS.has(event.event) && (context.engagementAllowed !== true || !page[0].startsWith("home_"))) return null;
  if (event.event === "landing_page_viewed" && page[2] !== event.event) return null;
  if (event.event.startsWith("early_access_") && page[2] !== "early_access_page_viewed") return null;
  const properties = {
    distinct_id: context.id,
    $process_person_profile: true,
    $geoip_disable: true,
    $ip: null,
    environment: context.environment,
    surface: "landing",
    page_id: page[0],
    language: page[1],
    platform: ["ios", "android", "desktop", "unknown"].includes(p.platform) ? p.platform : "unknown",
  };
  if (context.projectToken) properties.token = context.projectToken;
  for (const key of UTM_KEYS) {
    const value = safeUtmValue(p[key]);
    if (value) properties[key] = value;
  }
  if (["campaign", "organic_search", "social", "referral", "internal", "unknown"].includes(p.traffic_channel) &&
      ["campaign", "google", "bing", "duckduckgo", "linkedin", "instagram", "facebook", "other_referrer", "internal", "unknown"].includes(p.traffic_source)) {
    properties.traffic_channel = p.traffic_channel;
    properties.traffic_source = p.traffic_source;
  }
  if (event.event === "download_clicked") {
    if (!["ios", "android"].includes(p.download_platform) || p.placement !== "footer") return null;
    properties.download_platform = p.download_platform;
    properties.placement = "footer";
  }
  if (event.event === "landing_cta_clicked") {
    if (!CTA_PLACEMENTS.has(p.placement) || p.destination !== "early_access") return null;
    properties.placement = p.placement;
    properties.destination = "early_access";
  }
  if (event.event === "landing_section_viewed") {
    if (!SECTION_IDS.has(p.section_id)) return null;
    properties.section_id = p.section_id;
  }
  return { event: event.event, uuid: event.uuid, timestamp: event.timestamp, properties };
}

export function sdkOptions(id, beforeSend, signal) {
  return {
    api_host: "https://eu.i.posthog.com",
    ui_host: "https://eu.posthog.com",
    defaults: "2026-05-30",
    autocapture: false,
    capture_pageview: false,
    capture_pageleave: false,
    capture_heatmaps: false,
    capture_dead_clicks: false,
    capture_exceptions: false,
    capture_performance: false,
    rageclick: false,
    disable_scroll_properties: true,
    disable_session_recording: true,
    enable_recording_console_log: false,
    disable_surveys: true,
    disable_conversations: true,
    disable_product_tours: true,
    disable_web_experiments: true,
    disable_external_dependency_loading: true,
    advanced_disable_flags: true,
    remote_config_refresh_interval_ms: 0,
    opt_in_site_apps: false,
    person_profiles: "always",
    save_campaign_params: false,
    save_referrer: false,
    persistence: "memory",
    disable_persistence: true,
    cross_subdomain_cookie: false,
    opt_out_capturing_by_default: true,
    consent_persistence_name: "rockso_audience_sdk_consent",
    request_batching: false,
    api_transport: "fetch",
    disable_beacon: true,
    // Version 1.380.0 still reads this name in its transport implementation.
    __preview_disable_beacon: true,
    disable_compression: true,
    debug: false,
    logs: { captureConsoleLogs: false },
    bootstrap: { distinctID: id, isIdentifiedID: false },
    before_send: beforeSend,
    fetch_options: { credentials: "omit", referrerPolicy: "no-referrer", signal },
  };
}

function mountAnalytics() {
  const path = window.location.pathname;
  const page = PAGES[path];
  if (!page && !LEGAL_PAGES.has(path)) return;
  if (window.RocksoAnalytics) return;
  propagateUtm(document, window.location);
  const english = document.documentElement.lang === "en";
  const local = LOCAL_HOSTS.has(window.location.hostname);
  const production = window.location.protocol === "https:" && ["rockso.app", "www.rockso.app"].includes(window.location.hostname);
  const storage = {
    get(type, key) { try { return window[type].getItem(key); } catch { return null; } },
    set(type, key, value) { try { window[type].setItem(key, value); return true; } catch { return false; } },
    remove(type, key) { try { window[type].removeItem(key); } catch { /* Fail closed. */ } },
  };
  const test = local && storage.get("sessionStorage", TEST_KEY) === "enabled";
  const hasInlineToken = /^phc_[a-z0-9_-]{12,196}$/i.test(analyticsConfig.projectToken);
  const configurationUrl = analyticsConfig.configurationUrl === "https://hegtnyarfeoyapobysee.supabase.co/functions/v1/analytics-collect" ? analyticsConfig.configurationUrl : null;
  const productionReady = production && analyticsConfig.enabled === true && (hasInlineToken || !!configurationUrl);
  const ready = test || productionReady;
  let projectToken = analyticsConfig.projectToken;
  let remotelyStopped = false;
  let choice = null;
  let session = null;
  let source = null;
  let sdk = null;
  let sdkPromise = null;
  let controller = null;
  let waitlistController = null;
  let epoch = 0;
  let pending = [];
  let viewed = false;
  let expiryTimer;
  const testEvents = [];
  const sectionsSeen = new Set();
  const sectionTimers = new Map();
  let sectionObserver = null;

  function readChoice() {
    try {
      const value = JSON.parse(storage.get("localStorage", CONSENT_KEY));
      if (value?.version === CONSENT_VERSION && typeof value.accepted === "boolean" &&
          Number.isFinite(value.createdAt) && value.createdAt <= Date.now() &&
          value.expiresAt === value.createdAt + CONSENT_DURATION && value.expiresAt > Date.now()) return value;
    } catch { /* Missing or corrupt decision means no consent. */ }
    return null;
  }

  function allowed() {
    const current = readChoice();
    return ready && !remotelyStopped && !!page && choice?.accepted === true && current?.accepted === true;
  }

  function clearSession() {
    session = null;
    source = null;
    storage.remove("sessionStorage", SESSION_KEY);
    storage.remove("sessionStorage", CTA_KEY);
  }

  function sessionData() {
    if (!allowed()) return null;
    let saved;
    try { saved = JSON.parse(storage.get("sessionStorage", SESSION_KEY)); } catch { /* New visit. */ }
    const now = Date.now();
    if (!session && saved && UUID.test(saved.id || "") && Number.isFinite(saved.updatedAt) && saved.updatedAt <= now && now - saved.updatedAt < SESSION_DURATION) {
      session = { id: saved.id, updatedAt: now, utm: {} };
      for (const key of UTM_KEYS) {
        const value = safeUtmValue(saved.utm?.[key]);
        if (value) session.utm[key] = value;
      }
    }
    if (!session || now - session.updatedAt >= SESSION_DURATION) session = { id: crypto.randomUUID(), updatedAt: now, utm: {} };
    // Read the referrer only inside the consent gate and the separate rollout switch.
    if (analyticsConfig.sourceClassificationEnabled === true && !source)
      source = classifySource(window.location.search, document.referrer, window.location.origin);
    const incoming = readUtm(window.location.search);
    if (Object.keys(incoming).length) session.utm = incoming;
    session.updatedAt = now;
    storage.set("sessionStorage", SESSION_KEY, JSON.stringify(session));
    return session;
  }

  function context() {
    return { allowed: allowed(), engagementAllowed: engagementAllowed(), id: session?.id, environment: test ? "test" : "production", projectToken: test ? "" : projectToken };
  }

  function engagementAllowed() {
    return analyticsConfig.engagementEnabled === true && CONSENT_VERSION === ENGAGEMENT_CONSENT_VERSION && allowed();
  }

  function stopSections() {
    sectionObserver?.disconnect();
    sectionObserver = null;
    for (const timer of sectionTimers.values()) clearTimeout(timer);
    sectionTimers.clear();
  }

  function startSections() {
    if (sectionObserver || !engagementAllowed() || !page?.[0].startsWith("home_") || document.visibilityState !== "visible" || typeof IntersectionObserver !== "function") return;
    // Exposure of an existing section heading, not reading or scroll depth.
    sectionObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const id = entry.target.closest("[data-analytics-section]")?.dataset.analyticsSection;
        if (!SECTION_IDS.has(id) || sectionsSeen.has(id)) continue;
        if (!entry.isIntersecting || entry.intersectionRatio < 0.5) {
          clearTimeout(sectionTimers.get(id));
          sectionTimers.delete(id);
        } else if (!sectionTimers.has(id)) {
          sectionTimers.set(id, setTimeout(() => {
            sectionTimers.delete(id);
            if (!engagementAllowed() || document.visibilityState !== "visible") return;
            const rect = entry.target.getBoundingClientRect();
            const area = Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0)) * Math.max(0, Math.min(rect.right, innerWidth) - Math.max(rect.left, 0));
            if (!rect.width || !rect.height || area < rect.width * rect.height * 0.5) return;
            sectionsSeen.add(id);
            record("landing_section_viewed", { section_id: id });
          }, 1000));
        }
      }
    }, { threshold: [0, 0.5, 1] });
    for (const section of document.querySelectorAll("[data-analytics-section]")) {
      const heading = section.querySelector("h2");
      if (SECTION_IDS.has(section.dataset.analyticsSection) && heading) sectionObserver.observe(heading);
    }
  }

  function takeCta() {
    if (!engagementAllowed() || page?.[2] !== "early_access_page_viewed") return null;
    let saved;
    try { saved = JSON.parse(storage.get("sessionStorage", CTA_KEY)); } catch { /* No valid handoff. */ }
    storage.remove("sessionStorage", CTA_KEY);
    if (!saved || !CTA_PLACEMENTS.has(saved.placement) || saved.version !== CONSENT_VERSION || saved.choiceCreatedAt !== choice?.createdAt || !Number.isFinite(saved.clickedAt) || Date.now() < saved.clickedAt || Date.now() - saved.clickedAt > 10000) return null;
    const home = Object.values(PAGES).find(p => p[0] === saved.page_id);
    if (!home?.[0].startsWith("home_") || home[1] !== saved.language || saved.language !== page[1]) return null;
    return saved;
  }

  function stop() {
    stopSections();
    clearTimeout(expiryTimer);
    epoch++;
    pending = [];
    viewed = false;
    controller?.abort();
    controller = null;
    waitlistController?.abort();
    waitlistController = null;
    if (sdk) {
      sdk.opt_out_capturing({ clear_persistence: true });
      sdk.clear_opt_in_out_capturing();
    }
    clearSession();
    testEvents.length = 0;
  }

  function scheduleExpiry() {
    clearTimeout(expiryTimer);
    const current = readChoice();
    if (!current?.accepted) return;
    expiryTimer = setTimeout(() => {
      if (readChoice()?.accepted) scheduleExpiry();
      else { choice = null; stop(); }
    }, Math.min(current.expiresAt - Date.now() + 1, 2147483647));
  }

  function loadSdk() {
    if (sdkPromise) return sdkPromise;
    sdkPromise = new Promise((resolve, reject) => {
      if (window.posthog?.__loaded) return reject(new Error("An existing PostHog instance cannot be reused."));
      const script = document.createElement("script");
      script.src = SDK_URL;
      script.integrity = SDK_INTEGRITY;
      script.crossOrigin = "anonymous";
      script.referrerPolicy = "no-referrer";
      script.onload = () => resolve(window.posthog);
      script.onerror = () => { sdkPromise = null; script.remove(); reject(new Error("Analytics unavailable.")); };
      document.head.append(script);
    });
    return sdkPromise;
  }

  function platform() {
    if (/iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) return "ios";
    if (/Android/i.test(navigator.userAgent)) return "android";
    return /Windows|Macintosh|Linux/i.test(navigator.userAgent) ? "desktop" : "unknown";
  }

  function send(event) {
    if (!allowed()) return;
    if (test) {
      const safe = filterSdkEvent(event, context());
      if (safe) {
        testEvents.push(safe);
        window.dispatchEvent(new CustomEvent("rockso:analytics-test-event", { detail: structuredClone(safe) }));
      }
    } else if (sdk && controller && !controller.signal.aborted) {
      const activeController = controller;
      const activeEpoch = epoch;
      void (async () => {
        try {
          // Recheck the existing server switch before every transmission, including
          // on already-open pages. Fail closed; never replay a suppressed event.
          if (configurationUrl) {
            const response = await fetch(configurationUrl, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: activeController.signal });
            const config = response.ok ? await response.json() : null;
            if (epoch !== activeEpoch || !allowed() || activeController.signal.aborted) return;
            if (config?.landing_enabled !== true || config.projectToken !== projectToken || config.api_host !== "https://eu.i.posthog.com") {
              remotelyStopped = true;
              stop();
              return;
            }
          }
          if (epoch !== activeEpoch || !allowed() || activeController.signal.aborted) return;
          const safe = filterSdkEvent(event, context());
          if (!safe) return;
          sdk.capture(event.event, event.properties, { send_instantly: true, transport: "fetch", ...(ENGAGEMENT_EVENTS.has(event.event) ? { timestamp: new Date(event.timestamp) } : {}) });
          // Aggregate reference counts only. No visit ID, email, URL or form value.
          if (configurationUrl && !ENGAGEMENT_EVENTS.has(event.event)) {
            const properties = Object.fromEntries(Object.entries(safe.properties).filter(([key]) => ["page_id", "language", "download_platform", "placement", "traffic_channel", "traffic_source", ...UTM_KEYS].includes(key)));
            await fetch(configurationUrl, { method: "POST", headers: { "content-type": "application/json" }, credentials: "omit", referrerPolicy: "no-referrer", signal: activeController.signal,
              body: JSON.stringify({mode:"landing",surface:"landing",consent:true,consent_version:CONSENT_VERSION,events:[{id:event.uuid,event:event.event,platform:safe.properties.platform,properties}]}) });
          }
        } catch {
          if (epoch === activeEpoch) { remotelyStopped = true; stop(); }
        }
      })();
    } else if (pending.length < 20) pending.push(event);
  }

  function record(name, extra = {}, timestamp = Date.now()) {
    const data = sessionData();
    if (!data) return;
    send({ uuid: crypto.randomUUID(), event: name, timestamp: new Date(timestamp).toISOString(), properties: {
      page_id: page[0], language: page[1], platform: platform(), ...data.utm, ...(source || {}), ...extra,
    } });
  }

  async function activate() {
    if (!allowed()) return;
    // Never revive an instance whose old retry queue belongs to withdrawn consent.
    // Its fetch signal stays aborted permanently; a new document gets a fresh SDK.
    if (sdk) {
      if (!controller || controller.signal.aborted) window.location.reload();
      return;
    }
    scheduleExpiry();
    const data = sessionData();
    if (!data) return;
    const activeEpoch = epoch;
    if (!viewed) {
      viewed = true;
      const cta = takeCta();
      if (cta) record("landing_cta_clicked", { page_id: cta.page_id, language: cta.language, placement: cta.placement, destination: "early_access" }, cta.clickedAt);
      record(page[2]);
    }
    if (test) { startSections(); return; }
    try {
      controller?.abort();
      controller = new AbortController();
      if (!projectToken && configurationUrl) {
        const response = await fetch(configurationUrl, { cache:"no-store", credentials:"omit", referrerPolicy:"no-referrer", signal:controller.signal });
        const config = response.ok ? await response.json() : null;
        if (epoch !== activeEpoch || !allowed()) return;
        if (!config?.landing_enabled || !/^phc_[a-z0-9_-]{12,196}$/i.test(config.projectToken) || config.api_host !== "https://eu.i.posthog.com") throw new Error("Analytics unavailable.");
        projectToken = config.projectToken;
      }
      const instance = sdk || await loadSdk();
      if (epoch !== activeEpoch || !allowed()) return;
      if (sdk) return;
      controller?.abort();
      controller = new AbortController();
      const options = sdkOptions(data.id, event => filterSdkEvent(event, context()), controller.signal);
      sdk = instance.init(projectToken, options);
      sdk.opt_in_capturing({ captureEventName: false });
      const queued = pending;
      pending = [];
      queued.forEach(send);
      startSections();
    } catch { pending = []; viewed = false; /* Analytics must never affect signup or navigation. */ }
  }

  const dialog = document.createElement("dialog");
  dialog.className = "analytics-consent";
  dialog.setAttribute("aria-labelledby", "analytics-consent-title");
  const heading = document.createElement("h2");
  heading.id = "analytics-consent-title";
  heading.textContent = english ? "Privacy preferences" : "Préférences de confidentialité";
  const text = (fr, en) => english ? en : fr;
  function category(title, brief, values, fixed = false) {
    const row = document.createElement("section");
    row.className = "privacy-category";
    row.setAttribute("aria-label", title);
    const line = document.createElement("div");
    line.className = "privacy-category-line";
    const content = document.createElement("div");
    const name = document.createElement("h3"); name.textContent = title;
    const note = document.createElement("p"); note.textContent = brief;
    content.append(name, note); line.append(content);
    const control = document.createElement("span");
    control.className = "privacy-category-control";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.className = "privacy-category-switch";
    input.setAttribute("role", "switch");
    input.setAttribute("aria-label", title);
    control.append(input);
    if (fixed) {
      input.checked = true;
      input.disabled = true;
      const caption = document.createElement("small");
      caption.textContent = text("Toujours actif", "Always on");
      control.append(caption);
    }
    line.append(control);
    const details = document.createElement("details"), summary = document.createElement("summary");
    summary.textContent = text("En savoir plus", "Learn more");
    summary.setAttribute("aria-label", summary.textContent + " — " + title);
    const list = document.createElement("dl");
    const names = [text("Finalités", "Purposes"),text("Données", "Data"),text("Destinataires", "Recipients"),text("Conservation", "Retention"),text("En cas de refus", "If declined")];
    values.forEach((value,index)=>{ const group=document.createElement("div"),dt=document.createElement("dt"),dd=document.createElement("dd");dt.textContent=names[index];dd.textContent=value;group.append(dt,dd);list.append(group); });
    details.append(summary,list); row.append(line,details);
    return {row, input, details};
  }
  const essential = category(text("Nécessaire", "Necessary"), text("Affichage du site, demandes d’inscription et sécurité.", "Site delivery, requested signups and security."), [
    text("Fournir le site et traiter les demandes que vous envoyez. Réutiliser les faits métier déjà enregistrés pour les comptages internes existants.", "Deliver the site and process requests you submit. Reuse existing business facts for existing internal counts."),
    text("Choix de confidentialité, données de la demande envoyée et journaux indispensables. Aucun parcours facultatif ni mesure d’audience non qualifiée n’est ajouté à cette catégorie.", "Privacy choices, submitted request data and indispensable logs. No optional journeys or unqualified audience measurement are added to this category."),
    text("AIMS Corp., hébergement et Supabase ; prestataires de notification pour les demandes, selon la politique.", "AIMS Corp., hosting and Supabase; notification providers for requests as described in the policy."),
    text("Durées propres à chaque traitement dans la politique. Votre choix de mesure est conservé 180 jours dans ce navigateur.", "Processing-specific periods in the policy. Your measurement choice is kept for 180 days in this browser."),
    text("Toujours actif. Refuser les options n’empêche pas d’utiliser le site ou d’envoyer une demande, et ne supprime pas les demandes déjà reçues.", "Always on. Rejecting optional choices does not prevent site use or submitting a request, and does not delete requests already received.")
  ], true).row;
  const analysis = category(text("Analyse", "Analytics"), text("Pages consultées et sources d’acquisition.", "Page visits and acquisition sources."), [
    analyticsConfig.engagementEnabled === true ? text("Mesurer les pages, campagnes, boutons vers la liste d’attente et titres de sections exposés, confirmations d’inscription et vrais téléchargements, sans publicité.", "Measure pages, campaigns, waitlist buttons and exposed section headings, signup confirmations and genuine downloads, without advertising.") : text("Mesurer pages, sources d’acquisition UTM, confirmations d’inscription et clics sur de vrais téléchargements, sans publicité ni profilage publicitaire.", "Measure pages, UTM acquisition sources, signup confirmations and genuine download clicks, without advertising or advertising profiling."),
    analyticsConfig.engagementEnabled === true ? text("Six événements explicites, identifiant temporaire, plateforme, UTM validés et libellés prédéfinis de boutons et sections. Aucun e-mail, contenu de formulaire, donnée sportive ou de santé, ni URL complète.", "Six explicit events, temporary identifier, platform, validated UTMs and predefined button and section labels. No email, form contents, sports or health data, or full URLs.") : text("Quatre événements explicites, plateforme et identifiant aléatoire de visite. Aucun e-mail, contenu de formulaire, donnée sportive ou de santé, ni URL complète.", "Four explicit events, platform and random visit identifier. No email, form contents, sports or health data, or full URLs."),
    text("AIMS Corp., Supabase et PostHog Inc. (projet EU), selon les garanties de transfert décrites dans la politique.", "AIMS Corp., Supabase and PostHog Inc. (EU project), with transfer safeguards described in the policy."),
    analyticsConfig.engagementEnabled === true ? text("Choix : 180 jours ; identifiant : 30 minutes d’inactivité ; relais de bouton : validité de 10 secondes dans cet onglet, après accord ; compteurs Supabase : 12 mois ; cible PostHog : 12 mois, sans garantie de purge automatique.", "Choice: 180 days; identifier: 30 minutes idle; button handoff: valid for 10 seconds in this tab, after consent; Supabase counters: 12 months; PostHog target: 12 months, without automatic deletion guaranteed.") : text("Choix : 180 jours ; identifiant : 30 minutes d’inactivité dans cet onglet ; compteurs Supabase : 12 mois ; cible PostHog : 12 mois, sans garantie de purge automatique.", "Choice: 180 days; identifier: 30 minutes idle in this tab; Supabase counters: 12 months; PostHog target: 12 months, without automatic deletion guaranteed."),
    text("Aucun SDK ni événement PostHog, aucun compteur facultatif avant accord. Le retrait arrête les futurs envois ; l’effacement des données déjà reçues se demande séparément.", "No PostHog SDK or events, and no optional counters before permission. Withdrawal stops future sends; erasure of already received data is requested separately.")
  ]);
  const toggle = analysis.input;
  const help = document.createElement("p");
  help.textContent = text("Vous pouvez retirer votre accord à tout moment dans ces préférences. Votre choix concerne uniquement la mesure d’audience. L’IA externe se gère séparément. Accès et effacement : support@rockso.app. ", "You can withdraw consent at any time in these preferences. Your choice applies only to audience measurement. External AI is managed separately. For access or erasure: support@rockso.app. ");
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  const information = document.createElement("a");
  information.href = english ? "privacy-en.html#website-analytics" : "privacy.html#site-analytics";
  information.textContent = english ? "Privacy, storage and withdrawal" : "Confidentialité, stockage et retrait";
  const actions = document.createElement("div");
  actions.className = "analytics-consent-actions";
  const accept = document.createElement("button");
  accept.type = "button";
  accept.textContent = english ? "Accept all" : "Tout accepter";
  const refuse = document.createElement("button");
  refuse.type = "button";
  refuse.textContent = english ? "Reject all" : "Tout refuser";
  const close = document.createElement("button");
  close.type = "button";
  close.className = "analytics-consent-close";
  close.setAttribute("aria-label", text("Fermer", "Close"));
  close.textContent = "×";
  const save = document.createElement("button");
  save.type = "button";
  save.className = "analytics-consent-save";
  save.textContent = text("Enregistrer mes préférences", "Save my preferences");
  actions.append(accept, refuse, save);
  help.append(information);
  analysis.details.append(help);
  const header = document.createElement("div");
  header.className = "analytics-consent-header";
  header.append(heading, close);
  const categories = document.createElement("div");
  categories.className = "analytics-consent-categories";
  categories.append(essential, analysis.row, status);
  dialog.append(header, categories, actions);
  document.body.append(dialog);
  let previousFocus;
  const policySection = document.getElementById(english ? "website-analytics" : "site-analytics");
  policySection?.setAttribute("data-analytics-policy-version", CONSENT_VERSION);
  let policyPanel = null;
  if (policySection && /\/privacy(?:-en)?\.html$/.test(window.location.pathname)) {
    policyPanel = document.createElement("section");
    policyPanel.id = "audience-preferences";
    policyPanel.className = "audience-settings";
    policyPanel.tabIndex = -1;
    policyPanel.setAttribute("aria-labelledby", heading.id);
    // Deliberate, inline privacy settings, not another automatic popup.
    policyPanel.append(heading, categories, actions);
    const back = document.createElement("a");
    const target = new URL(english ? "index-en.html" : "index.html", window.location.href);
    for (const [key, value] of Object.entries(readUtm(window.location.search))) target.searchParams.set(key, value);
    back.href = target.href;
    back.textContent = english ? "Return to home" : "Retour à l’accueil";
    policyPanel.append(back);
    policySection.before(policyPanel);
    dialog.remove();
  } else {
    heading.tabIndex = -1;
    heading.autofocus = true;
  }

  function updatePreferenceStatus() {
    accept.disabled = !ready;
    const current = readChoice();
    toggle.checked = current?.accepted === true;
    toggle.disabled = !ready;
    save.disabled = !ready;
    status.textContent = !ready
      ? (english ? "Audience measurement is currently disabled." : "La mesure d’audience est actuellement désactivée.")
      : test
        ? (english ? "Local test: events stay in this browser. Nothing is sent to PostHog." : "Test local : les événements restent dans ce navigateur. Aucun envoi à PostHog.")
        : "";
  }

  function openPreferences() {
    updatePreferenceStatus();
    if (policyPanel) {
      policyPanel.scrollIntoView({ block: "center" });
      policyPanel.focus({ preventScroll: true });
      return;
    }
    previousFocus = document.activeElement;
    // Banner blockers can hide this element after it opens. A non-modal
    // dialog never makes the rest of the site inert in that case.
    if (!dialog.open) dialog.show();
  }

  function decide(accepted) {
    const now = Date.now();
    const next = { version: CONSENT_VERSION, accepted, createdAt: now, expiresAt: now + CONSENT_DURATION };
    if (accepted && !ready) return;
    const saved = storage.set("localStorage", CONSENT_KEY, JSON.stringify(next));
    if (accepted && !saved) {
      status.textContent = english ? "Your choice could not be saved. Audience measurement remains disabled." : "Votre choix n’a pas pu être enregistré. La mesure d’audience reste désactivée.";
      return;
    }
    if (!accepted && !saved) storage.remove("localStorage", CONSENT_KEY);
    choice = next;
    if (accepted) activate(); else stop();
    dialog.close();
    updatePreferenceStatus();
    if (policyPanel && saved) {
      status.textContent = accepted
        ? text("Préférences enregistrées. Analyse activée.", "Preferences saved. Analytics is on.")
        : text("Préférences enregistrées. Analyse désactivée.", "Preferences saved. Analytics is off.");
    }
  }
  accept.addEventListener("click", () => decide(true));
  refuse.addEventListener("click", () => decide(false));
  save.addEventListener("click", () => decide(toggle.checked));
  toggle.addEventListener("change", () => { status.textContent = ""; });
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => previousFocus?.focus());
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && dialog.open) dialog.close();
  });
  document.querySelectorAll("[data-analytics-preferences]").forEach(button => {
    button.hidden = false;
    button.addEventListener("click", () => {
      if (policyPanel) { openPreferences(); return; }
      const target = new URL(english ? "privacy-en.html" : "privacy.html", window.location.href);
      target.hash = "audience-preferences";
      for (const [key, value] of Object.entries(readUtm(window.location.search))) target.searchParams.set(key, value);
      window.location.assign(target.href);
    });
  });

  window.addEventListener("storage", event => {
    if (event.key !== CONSENT_KEY && event.key !== null) return;
    choice = readChoice();
    updatePreferenceStatus();
    if (choice?.accepted === true) activate(); else stop();
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) updatePreferenceStatus();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && choice?.accepted && !readChoice()?.accepted) { choice = null; stop(); }
    if (document.visibilityState === "visible") startSections(); else stopSections();
  });
  document.addEventListener("click", event => {
    if (!allowed() || event.defaultPrevented || event.button !== 0) return;
    const ctaLink = event.target.closest?.("a[data-analytics-cta]");
    if (engagementAllowed() && page?.[0].startsWith("home_") && ctaLink && CTA_PLACEMENTS.has(ctaLink.dataset.analyticsCta)) {
      try {
        const destination = new URL(ctaLink.href, window.location.href);
        const targetPage = PAGES[destination.pathname];
        if (destination.origin === window.location.origin && targetPage?.[2] === "early_access_page_viewed" && targetPage[1] === page[1] && !event.altKey) {
          if (event.ctrlKey || event.metaKey || event.shiftKey || ctaLink.target === "_blank") {
            record("landing_cta_clicked", { placement: ctaLink.dataset.analyticsCta, destination: "early_access" });
          } else if (!ctaLink.target || ctaLink.target === "_self") {
            // Same-tab navigation must not wait for Analytics. Deliver at the form.
            storage.set("sessionStorage", CTA_KEY, JSON.stringify({ placement: ctaLink.dataset.analyticsCta, page_id: page[0], language: page[1], clickedAt: Date.now(), choiceCreatedAt: choice.createdAt, version: CONSENT_VERSION }));
          }
        }
      } catch { /* Analytics never alters the link or its navigation. */ }
    }
    const link = event.target.closest?.("a[data-analytics-download]");
    if (!link || link.dataset.analyticsPlacement !== "footer") return;
    const destination = downloadPlatform(link.getAttribute("href"), window.location.href);
    if (destination) record("download_clicked", { download_platform: destination, placement: "footer" });
  });

  window.RocksoAnalytics = Object.freeze({
    openPreferences,
    // Each successful request carries a receipt. Only the server can count an acquisition.
    prepareWaitlistConversion() {
      if (!production || !configurationUrl || page?.[2] !== "early_access_page_viewed" || !allowed()) return;
      const startedAtEpoch = epoch;
      const consentDate = choice.createdAt;
      const canSend = () => epoch === startedAtEpoch && allowed() && readChoice()?.createdAt === consentDate;
      return async token => {
        try {
          if (!WAITLIST_TOKEN.test(token)) return;
          if (!canSend()) return;
          waitlistController ??= new AbortController();
          const { signal } = waitlistController;
          const response = await fetch(configurationUrl, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal });
          const config = response.ok ? await response.json() : null;
          if (config?.landing_enabled !== true || !canSend()) return;
          const visit = sessionData();
          if (!visit) return;
          await fetch(new URL("request-beta-access", configurationUrl), {
            method: "POST", headers: { "content-type": "application/json" },
            credentials: "omit", referrerPolicy: "no-referrer", signal,
            body: JSON.stringify({
              mode: "waitlist_conversion",
              conversion_token: token,
              analytics: {
                consent: true, consent_version: CONSENT_VERSION, distinct_id: visit.id,
                language: page[1], platform: platform(), ...visit.utm,
              },
            }),
          });
        } catch { /* Optional measurement must never affect the form. */ }
      };
    },
    enableTestMode() {
      if (!local) return false;
      storage.set("sessionStorage", TEST_KEY, "enabled");
      window.location.reload();
      return true;
    },
    disableTestMode() {
      if (!local) return false;
      stop();
      storage.remove("sessionStorage", TEST_KEY);
      window.location.reload();
      return true;
    },
    getTestEvents() { return test ? structuredClone(testEvents) : []; },
  });
  if (policyPanel) {
    updatePreferenceStatus();
    if (window.location.hash === "#audience-preferences") openPreferences();
  }
  choice = readChoice();
  if (choice?.accepted === true) activate();
  else {
    clearSession();
    if (ready && page && !choice) openPreferences();
  }
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountAnalytics, { once: true });
  else mountAnalytics();
}
