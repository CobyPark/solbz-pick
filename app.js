(function () {
  "use strict";

  const SUPPORTED_SIZES = [
    "320x50",
    "320x100",
    "468x60",
    "728x90",
    "300x250",
    "160x600",
  ];
  const SUPPORTED_SIZE_SET = new Set(SUPPORTED_SIZES);
  const ADSJUMBO_SUPPORTED_SIZES = new Set([
    "320x50",
    "468x60",
    "728x90",
    "300x250",
    "160x600",
  ]);
  const FTC_DISCLOSURE =
    "이 배너는 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.";
  const DEFAULT_INQUIRY_URL = "https://solbz.co.kr/#contact";
  const REFRESH_INTERVAL_MS = 30 * 60 * 1000;
  const TICK_MS = 200;

  const CURSOR_SVG =
    '<svg class="cta-cursor-icon" viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M5 2L5 19L9.8 14.6L13.1 21.5L15.9 20.1L12.6 13.3L19 13.3Z" fill="#000000" stroke="#ffffff" stroke-width="1.5" stroke-linejoin="round" />' +
    "</svg>";

  const rootEl = document.getElementById("banner-root");

  const state = {
    basePath: ".",
    appId: "default",
    size: "320x50",
    forcedMode: null,
    config: null,
    products: [],
    sponsors: [],
    brokenImages: new Set(),
    slotSeconds: 20,
    coupangSlots: 5,
    promoSlots: 1,
    totalSlot: 0,
    slotElapsedMs: 0,
    currentSlotDurationMs: 20000,
    currentDecisionType: "",
    isHovered: false,
    lastTickAt: Date.now(),
    promoMessageIndex: 0,
  };

  function getMetaContent(name) {
    const el = document.querySelector('meta[name="' + name + '"]');
    return el ? (el.getAttribute("content") || "").trim() : "";
  }

  function normalizeSize(raw) {
    const v = String(raw || "").trim().toLowerCase();
    return SUPPORTED_SIZE_SET.has(v) ? v : "";
  }

  function getQueryParam(key) {
    try {
      const params = new URLSearchParams(window.location.search);
      return (params.get(key) || "").trim();
    } catch (_) {
      return "";
    }
  }

  function getAppIdFromQuery() {
    const raw = getQueryParam("app").toLowerCase();
    if (!raw) return "default";
    const sanitized = raw.replace(/[^a-z0-9_-]/g, "");
    return sanitized || "default";
  }

  function resolveInitialSize() {
    const fromQuery = normalizeSize(getQueryParam("size"));
    if (fromQuery) return fromQuery;
    const fromMeta = normalizeSize(getMetaContent("banner-size"));
    if (fromMeta) return fromMeta;
    return "320x50";
  }

  function resolveAssetPath(rawPath) {
    const p = String(rawPath || "").trim();
    if (!p) return "";
    if (/^https?:\/\//i.test(p) || p.startsWith("/") || p.startsWith("data:")) {
      return p;
    }
    const cleaned = p.replace(/^\.\//, "");
    return state.basePath.replace(/\/$/, "") + "/" + cleaned;
  }

  function getKstDateString() {
    const now = new Date();
    const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
    return kst.toISOString().slice(0, 10);
  }

  function buildInquiryUrl(baseUrl, appId, size) {
    try {
      const url = new URL(baseUrl || DEFAULT_INQUIRY_URL);
      if (appId && appId !== "default") {
        url.searchParams.set("from", appId);
      }
      if (size) {
        url.searchParams.set("size", size);
      }
      return url.toString();
    } catch (_) {
      return DEFAULT_INQUIRY_URL;
    }
  }

  function appendUtm(rawUrl, appId, sponsorName, size) {
    try {
      const url = new URL(rawUrl);
      if (!url.searchParams.has("utm_source")) {
        url.searchParams.set("utm_source", "solbz_app");
      }
      if (!url.searchParams.has("utm_medium")) {
        url.searchParams.set("utm_medium", "banner_" + (size || "320x50"));
      }
      if (!url.searchParams.has("utm_campaign") && appId) {
        url.searchParams.set("utm_campaign", appId);
      }
      if (!url.searchParams.has("utm_content") && sponsorName) {
        url.searchParams.set("utm_content", sponsorName);
      }
      return url.toString();
    } catch (_) {
      return rawUrl;
    }
  }

  async function fetchJson(relPath) {
    const full = resolveAssetPath(relPath);
    const res = await fetch(full + "?v=" + Math.floor(Date.now() / 60000), {
      cache: "no-store",
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }

  function getAppProfile() {
    const apps = (state.config && state.config.apps) || {};
    const fallback = apps.default || {
      name: "솔루션 비제트",
      defaultSize: "320x50",
      coupangEnabled: true,
      inquiryUrl: DEFAULT_INQUIRY_URL,
      preferredCategories: ["goldbox", "1016", "1012"],
      promoMessages: [
        {
          badge: "광고주 모집",
          title: "이 자리 광고주 모집합니다. 문의는 솔루션 비제트",
        },
      ],
    };
    if (state.appId !== "default" && apps[state.appId]) {
      return Object.assign({}, fallback, apps[state.appId]);
    }
    return fallback;
  }

  function isCoupangEnabled() {
    if (state.config && state.config.coupangEnabled === false) {
      return false;
    }
    const profile = getAppProfile();
    if (profile.coupangEnabled === false) {
      return false;
    }
    return true;
  }

  function getAdsJumboConfig() {
    const apps = (state.config && state.config.apps) || {};
    const ownProfile =
      state.appId && apps[state.appId] ? apps[state.appId] : null;
    const cfg = ownProfile && ownProfile.adsjumbo;
    if (!cfg || cfg.enabled !== true) return null;
    const appId = String(cfg.appId || "").trim();
    if (!appId) return null;
    const slots = Math.max(0, Number(cfg.slots) || 0);
    if (slots < 1) return null;
    if (!ADSJUMBO_SUPPORTED_SIZES.has(state.size)) return null;
    return {
      appId: appId,
      slots: slots,
      slotSeconds: Math.max(20, Number(cfg.slotSeconds) || 40),
      fallbackOnNoAd: cfg.fallbackOnNoAd === true,
    };
  }

  function getSponsorImageForSize(item, size) {
    if (item && item.images && typeof item.images === "object") {
      if (item.images[size]) {
        return resolveAssetPath(item.images[size]);
      }
      return "";
    }
    if (item && item.image) {
      const targetSize = normalizeSize(item.size) || "320x50";
      if (targetSize === size) {
        return resolveAssetPath(item.image);
      }
    }
    return "";
  }

  function filterActiveSponsors(list) {
    if (!Array.isArray(list)) return [];
    const today = getKstDateString();
    const out = [];

    list.forEach(function (item) {
      if (!item || !item.enabled || !item.link) return;
      if (item.startDate && today < item.startDate) return;
      if (item.endDate && today > item.endDate) return;

      const targets = Array.isArray(item.apps)
        ? item.apps.map(function (a) {
            return String(a).toLowerCase();
          })
        : ["all"];
      if (!targets.includes("all") && !targets.includes(state.appId)) return;

      const resolvedImg = getSponsorImageForSize(item, state.size);
      if (!resolvedImg) return;
      if (state.brokenImages.has("sponsor:" + resolvedImg)) return;

      out.push(Object.assign({}, item, { resolvedImage: resolvedImg }));
    });

    return out;
  }

  function rankProductsForApp(items) {
    if (!Array.isArray(items)) return [];
    const profile = getAppProfile();
    const preferred = new Set(
      (profile.preferredCategories || []).map(function (c) {
        return String(c);
      })
    );

    const valid = items.filter(function (p) {
      return (
        p &&
        p.productUrl &&
        p.productImage &&
        (p.displayName || p.productName) &&
        !state.brokenImages.has("product:" + p.productId)
      );
    });

    if (preferred.size === 0) return valid;

    const boosted = [];
    const regular = [];
    valid.forEach(function (p) {
      const sourceKey = String(p.source || p.categoryId || "");
      if (preferred.has(sourceKey)) {
        boosted.push(p);
      } else {
        regular.push(p);
      }
    });

    const merged = [];
    let bi = 0;
    let ri = 0;
    while (bi < boosted.length || ri < regular.length) {
      if (bi < boosted.length) merged.push(boosted[bi++]);
      if (bi < boosted.length) merged.push(boosted[bi++]);
      if (ri < regular.length) merged.push(regular[ri++]);
    }
    return merged;
  }

  function pickProductsForSlot(healthyProducts, slotIndex) {
    if (state.size === "160x600") {
      const count = Math.min(3, healthyProducts.length);
      const start = (slotIndex * 3) % healthyProducts.length;
      const batch = [];
      for (let i = 0; i < count; i++) {
        batch.push(healthyProducts[(start + i) % healthyProducts.length]);
      }
      return batch;
    }
    return [healthyProducts[slotIndex % healthyProducts.length]];
  }

  function pickSlotDecision() {
    const healthyProducts = rankProductsForApp(state.products);
    const ajConfig = getAdsJumboConfig();

    // 시안/프리뷰용 강제 모드 (?mode=promo, ?mode=coupang, ?mode=adsjumbo)
    if (state.forcedMode === "promo") {
      return { type: "promo" };
    }
    if (state.forcedMode === "adsjumbo" && ajConfig) {
      return { type: "adsjumbo", config: ajConfig };
    }
    if (state.forcedMode === "coupang" && healthyProducts.length > 0) {
      return {
        type: "coupang",
        items: pickProductsForSlot(healthyProducts, state.totalSlot),
      };
    }

    // 1) 유료 직거래 스폰서가 있는 경우 가중치 기반 배정
    const activeSponsors = filterActiveSponsors(state.sponsors);
    if (activeSponsors.length > 0) {
      const totalWeight = activeSponsors.reduce(function (sum, s) {
        return sum + Math.max(0, Number(s.weight) || 0);
      }, 0);

      if (totalWeight >= 100) {
        const idx = state.totalSlot % activeSponsors.length;
        return { type: "sponsor", data: activeSponsors[idx] };
      }

      if (totalWeight > 0) {
        const sponsorSlots = Math.max(1, Math.round((totalWeight / 100) * 10));
        const pos = state.totalSlot % 10;
        if (pos < sponsorSlots) {
          return {
            type: "sponsor",
            data: activeSponsors[pos % activeSponsors.length],
          };
        }
      }
    }

    const coupangActive = isCoupangEnabled() && healthyProducts.length > 0;
    const coupangSlots = coupangActive ? state.coupangSlots : 0;
    const ajSlots = ajConfig ? ajConfig.slots : 0;
    const promoSlots = state.promoSlots;
    const cycleLen = coupangSlots + ajSlots + promoSlots;

    // 2) 활성 슬롯이 없으면 자체 광고주 모집 배너 송출
    if (cycleLen <= 0) {
      return { type: "promo" };
    }

    // 3) 통합 롤링 사이클: 쿠팡 → AdsJumbo(앱별 활성화 시) → 광고주 모집
    const slotInCycle = state.totalSlot % cycleLen;

    if (slotInCycle < coupangSlots) {
      const cycleNum = Math.floor(state.totalSlot / cycleLen);
      const productSlot = cycleNum * coupangSlots + slotInCycle;
      return {
        type: "coupang",
        items: pickProductsForSlot(healthyProducts, productSlot),
      };
    }

    if (slotInCycle < coupangSlots + ajSlots && ajConfig) {
      return { type: "adsjumbo", config: ajConfig };
    }

    return { type: "promo" };
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getBadgeMeta(p) {
    const isGoldbox = p.source === "goldbox";
    if (isGoldbox) {
      return { cls: "badge--goldbox", text: "오늘특가" };
    }
    if (p.isRocket) {
      return { cls: "badge--rocket", text: "로켓배송" };
    }
    return { cls: "badge--best", text: "인기베스트" };
  }

  function buildCoupangHtml(items) {
    const size = state.size;
    const p = items[0];
    const titleText = p.displayName || p.productName || "쿠팡 인기상품";
    const fullTooltip = titleText + " — " + FTC_DISCLOSURE;
    const badge = getBadgeMeta(p);
    const subText = p.categoryLabel || "쿠팡 인기상품";

    // 1) 320x50: 가독성 특화 기존 확정 레이아웃 유지
    if (size === "320x50") {
      const specialBtnHtml =
        p.source === "goldbox"
          ? '<span class="cta-pill cta-pill--special">특가</span>'
          : "";
      return (
        '<a class="banner-card banner-card--coupang size-320x50" href="' +
        escapeHtml(p.productUrl) +
        '" target="_blank" rel="noopener noreferrer sponsored" title="' +
        escapeHtml(fullTooltip) +
        '" aria-label="' +
        escapeHtml(fullTooltip) +
        '">' +
        '<div class="banner-thumb-wrap">' +
        '<img class="banner-thumb" data-pid="' +
        escapeHtml(p.productId) +
        '" src="' +
        escapeHtml(p.productImage) +
        '" alt="' +
        escapeHtml(titleText) +
        '" referrerpolicy="no-referrer" />' +
        "</div>" +
        '<div class="banner-body banner-body--coupang">' +
        '<div class="banner-title banner-title--coupang">' +
        escapeHtml(titleText) +
        "</div>" +
        "</div>" +
        '<div class="banner-side">' +
        '<div class="cta-group">' +
        specialBtnHtml +
        '<span class="cta-pill cta-pill--coupang">보기 ›</span>' +
        "</div>" +
        '<span class="ad-mark" title="' +
        escapeHtml(FTC_DISCLOSURE) +
        '">AD · 파트너스</span>' +
        "</div>" +
        '<div class="progress-track" aria-hidden="true"><div id="progress-fill" class="progress-fill"></div></div>' +
        "</a>"
      );
    }

    // 2) 320x100: 초창기 디자인 기반 Large Mobile Banner
    if (size === "320x100") {
      return (
        '<a class="banner-card banner-card--coupang size-320x100" href="' +
        escapeHtml(p.productUrl) +
        '" target="_blank" rel="noopener noreferrer sponsored" title="' +
        escapeHtml(fullTooltip) +
        '" aria-label="' +
        escapeHtml(fullTooltip) +
        '">' +
        '<div class="banner-thumb-wrap">' +
        '<img class="banner-thumb" data-pid="' +
        escapeHtml(p.productId) +
        '" src="' +
        escapeHtml(p.productImage) +
        '" alt="' +
        escapeHtml(titleText) +
        '" referrerpolicy="no-referrer" />' +
        "</div>" +
        '<div class="banner-body banner-body--coupang">' +
        '<div class="banner-meta">' +
        '<span class="badge ' +
        badge.cls +
        '">' +
        badge.text +
        "</span>" +
        '<span class="meta-sub">' +
        escapeHtml(subText) +
        "</span>" +
        "</div>" +
        '<div class="banner-title banner-title--coupang">' +
        escapeHtml(titleText) +
        "</div>" +
        '<div class="banner-footer-row">' +
        '<span class="ad-mark" title="' +
        escapeHtml(FTC_DISCLOSURE) +
        '">AD · 쿠팡파트너스</span>' +
        '<span class="cta-pill cta-pill--coupang">보기 ›</span>' +
        "</div>" +
        "</div>" +
        '<div class="progress-track" aria-hidden="true"><div id="progress-fill" class="progress-fill"></div></div>' +
        "</a>"
      );
    }

    // 3) 468x60 & 728x90: 초창기 디자인 기반 가로형 (Full Banner / Leaderboard)
    if (size === "468x60" || size === "728x90") {
      const ctaText = size === "728x90" ? "자세히 보기 ›" : "보기 ›";
      return (
        '<a class="banner-card banner-card--coupang size-' +
        size +
        '" href="' +
        escapeHtml(p.productUrl) +
        '" target="_blank" rel="noopener noreferrer sponsored" title="' +
        escapeHtml(fullTooltip) +
        '" aria-label="' +
        escapeHtml(fullTooltip) +
        '">' +
        '<div class="banner-thumb-wrap">' +
        '<img class="banner-thumb" data-pid="' +
        escapeHtml(p.productId) +
        '" src="' +
        escapeHtml(p.productImage) +
        '" alt="' +
        escapeHtml(titleText) +
        '" referrerpolicy="no-referrer" />' +
        "</div>" +
        '<div class="banner-body banner-body--coupang">' +
        '<div class="banner-meta">' +
        '<span class="badge ' +
        badge.cls +
        '">' +
        badge.text +
        "</span>" +
        '<span class="meta-sub">' +
        escapeHtml(subText) +
        "</span>" +
        "</div>" +
        '<div class="banner-title banner-title--coupang">' +
        escapeHtml(titleText) +
        "</div>" +
        "</div>" +
        '<div class="banner-side">' +
        '<span class="cta-pill cta-pill--coupang">' +
        ctaText +
        "</span>" +
        '<span class="ad-mark" title="' +
        escapeHtml(FTC_DISCLOSURE) +
        '">AD · 쿠팡파트너스</span>' +
        "</div>" +
        '<div class="progress-track" aria-hidden="true"><div id="progress-fill" class="progress-fill"></div></div>' +
        "</a>"
      );
    }

    // 4) 300x250: 초창기 디자인 기반 Medium Rectangle (MREC) 카드형
    if (size === "300x250") {
      return (
        '<a class="banner-card banner-card--coupang size-300x250" href="' +
        escapeHtml(p.productUrl) +
        '" target="_blank" rel="noopener noreferrer sponsored" title="' +
        escapeHtml(fullTooltip) +
        '" aria-label="' +
        escapeHtml(fullTooltip) +
        '">' +
        '<div class="mrec-top">' +
        '<div class="banner-meta">' +
        '<span class="badge ' +
        badge.cls +
        '">' +
        badge.text +
        "</span>" +
        '<span class="meta-sub">' +
        escapeHtml(subText) +
        "</span>" +
        "</div>" +
        '<span class="ad-mark" title="' +
        escapeHtml(FTC_DISCLOSURE) +
        '">AD · 파트너스</span>' +
        "</div>" +
        '<div class="mrec-thumb-wrap">' +
        '<img class="banner-thumb" data-pid="' +
        escapeHtml(p.productId) +
        '" src="' +
        escapeHtml(p.productImage) +
        '" alt="' +
        escapeHtml(titleText) +
        '" referrerpolicy="no-referrer" />' +
        "</div>" +
        '<div class="banner-title banner-title--coupang">' +
        escapeHtml(titleText) +
        "</div>" +
        '<span class="cta-pill cta-pill--coupang mrec-cta">쿠팡에서 보기 ›</span>' +
        '<div class="progress-track" aria-hidden="true"><div id="progress-fill" class="progress-fill"></div></div>' +
        "</a>"
      );
    }

    // 5) 160x600: 초창기 디자인 기반 Wide Skyscraper (인기상품 3개 세로 스택)
    const cardsHtml = items
      .map(function (item) {
        const t = item.displayName || item.productName || "쿠팡 인기상품";
        const b = getBadgeMeta(item);
        const tip = t + " — " + FTC_DISCLOSURE;
        return (
          '<a class="sky-item" href="' +
          escapeHtml(item.productUrl) +
          '" target="_blank" rel="noopener noreferrer sponsored" title="' +
          escapeHtml(tip) +
          '" aria-label="' +
          escapeHtml(tip) +
          '">' +
          '<div class="sky-item-top">' +
          '<span class="badge ' +
          b.cls +
          '">' +
          b.text +
          "</span>" +
          '<span class="meta-sub">' +
          escapeHtml(item.categoryLabel || "인기") +
          "</span>" +
          "</div>" +
          '<div class="sky-item-thumb">' +
          '<img class="banner-thumb" data-pid="' +
          escapeHtml(item.productId) +
          '" src="' +
          escapeHtml(item.productImage) +
          '" alt="' +
          escapeHtml(t) +
          '" referrerpolicy="no-referrer" />' +
          "</div>" +
          '<div class="sky-item-title">' +
          escapeHtml(t) +
          "</div>" +
          '<span class="cta-pill cta-pill--coupang sky-item-cta">보기 ›</span>' +
          "</a>"
        );
      })
      .join("");

    return (
      '<div class="banner-card banner-card--skyscraper size-160x600">' +
      '<div class="sky-header">' +
      '<span class="sky-header-title">오늘의 인기상품</span>' +
      '<span class="ad-mark" title="' +
      escapeHtml(FTC_DISCLOSURE) +
      '">AD</span>' +
      "</div>" +
      '<div class="sky-list">' +
      cardsHtml +
      "</div>" +
      '<div class="sky-footer" title="' +
      escapeHtml(FTC_DISCLOSURE) +
      '">쿠팡 파트너스 활동</div>' +
      '<div class="progress-track" aria-hidden="true"><div id="progress-fill" class="progress-fill"></div></div>' +
      "</div>"
    );
  }

  function buildPromoHtml(profile) {
    const size = state.size;
    const messages =
      Array.isArray(profile.promoMessages) && profile.promoMessages.length > 0
        ? profile.promoMessages
        : [
            {
              badge: "광고주 모집",
              title: "이 자리 광고주 모집합니다. 문의는 솔루션 비제트",
            },
          ];
    const msg = messages[state.promoMessageIndex % messages.length];
    state.promoMessageIndex += 1;

    const badgeText = msg.badge || "광고주 모집";
    const fullTitle =
      msg.title || "이 자리 광고주 모집합니다. 문의는 솔루션 비제트";
    const inquiryHref = buildInquiryUrl(profile.inquiryUrl, state.appId, size);

    if (size === "300x250") {
      return (
        '<a class="banner-card banner-card--promo size-300x250" href="' +
        escapeHtml(inquiryHref) +
        '" target="_blank" rel="noopener noreferrer" title="솔루션 비제트 배너 광고 문의">' +
        '<span class="badge badge--promo">' +
        escapeHtml(badgeText) +
        "</span>" +
        '<div class="promo-headline">이 자리 광고주<br />모집합니다.</div>' +
        '<div class="promo-subline">문의는 솔루션 비제트</div>' +
        '<span class="cta-pill cta-pill--promo">문의' +
        CURSOR_SVG +
        "</span>" +
        '<div class="progress-track" aria-hidden="true"><div id="progress-fill" class="progress-fill"></div></div>' +
        "</a>"
      );
    }

    if (size === "160x600") {
      return (
        '<a class="banner-card banner-card--promo size-160x600" href="' +
        escapeHtml(inquiryHref) +
        '" target="_blank" rel="noopener noreferrer" title="솔루션 비제트 배너 광고 문의">' +
        '<span class="badge badge--promo">' +
        escapeHtml(badgeText) +
        "</span>" +
        '<div class="promo-headline">이 자리<br />광고주<br />모집합니다.</div>' +
        '<div class="promo-divider" aria-hidden="true"></div>' +
        '<div class="promo-subline">문의는<br />솔루션 비제트</div>' +
        '<span class="cta-pill cta-pill--promo">문의' +
        CURSOR_SVG +
        "</span>" +
        '<div class="progress-track" aria-hidden="true"><div id="progress-fill" class="progress-fill"></div></div>' +
        "</a>"
      );
    }

    // 320x50, 320x100, 468x60, 728x90 가로형
    const titleHtml =
      size === "320x100"
        ? "이 자리 광고주 모집합니다.<br />문의는 솔루션 비제트"
        : escapeHtml(fullTitle);

    return (
      '<a class="banner-card banner-card--promo size-' +
      size +
      '" href="' +
      escapeHtml(inquiryHref) +
      '" target="_blank" rel="noopener noreferrer" title="솔루션 비제트 배너 광고 문의">' +
      '<div class="banner-body banner-body--promo">' +
      '<div class="banner-meta">' +
      '<span class="badge badge--promo">' +
      escapeHtml(badgeText) +
      "</span>" +
      "</div>" +
      '<div class="banner-title banner-title--promo">' +
      titleHtml +
      "</div>" +
      "</div>" +
      '<div class="banner-side banner-side--promo">' +
      '<span class="cta-pill cta-pill--promo">문의' +
      CURSOR_SVG +
      "</span>" +
      "</div>" +
      '<div class="progress-track" aria-hidden="true"><div id="progress-fill" class="progress-fill"></div></div>' +
      "</a>"
    );
  }

  function buildAdsJumboHtml(aj) {
    const size = state.size;
    const ver = Date.now();
    const src =
      "https://game.playjolt.com/?utm_source=" +
      encodeURIComponent(size) +
      "&ver=" +
      ver +
      "&type=b&mode=wpf&appid=" +
      encodeURIComponent(aj.appId);
    return (
      '<div class="banner-card banner-card--network size-' +
      size +
      '">' +
      '<iframe class="banner-network-frame" src="' +
      escapeHtml(src) +
      '" frameborder="0" scrolling="no" allowtransparency="true" title="Sponsored"></iframe>' +
      '<div class="progress-track" aria-hidden="true"><div id="progress-fill" class="progress-fill"></div></div>' +
      "</div>"
    );
  }

  function renderBanner(decision, animate) {
    const profile = getAppProfile();
    state.currentDecisionType = decision.type;
    state.currentSlotDurationMs =
      (decision.type === "adsjumbo" && decision.config
        ? decision.config.slotSeconds
        : state.slotSeconds) * 1000;

    const applyDom = function () {
      if (decision.type === "sponsor") {
        const s = decision.data;
        const href = appendUtm(s.link, state.appId, s.name, state.size);
        rootEl.innerHTML =
          '<a class="banner-card banner-card--sponsor size-' +
          state.size +
          '" href="' +
          escapeHtml(href) +
          '" target="_blank" rel="noopener noreferrer sponsored" title="' +
          escapeHtml(s.name || "스폰서 광고") +
          '">' +
          '<img class="banner-sponsor-img" src="' +
          escapeHtml(s.resolvedImage) +
          '" alt="' +
          escapeHtml(s.name || "스폰서 배너") +
          '" />' +
          '<span class="sponsor-ad-tag">AD</span>' +
          '<div class="progress-track" aria-hidden="true"><div id="progress-fill" class="progress-fill"></div></div>' +
          "</a>";

        const img = rootEl.querySelector(".banner-sponsor-img");
        if (img) {
          img.addEventListener("error", function () {
            state.brokenImages.add("sponsor:" + s.resolvedImage);
            renderCurrentSlot(false);
          });
        }
      } else if (decision.type === "adsjumbo" && decision.config) {
        rootEl.innerHTML = buildAdsJumboHtml(decision.config);
      } else if (decision.type === "coupang") {
        rootEl.innerHTML = buildCoupangHtml(decision.items);
        rootEl.querySelectorAll(".banner-thumb").forEach(function (img) {
          img.addEventListener("error", function () {
            const pid = img.getAttribute("data-pid");
            if (pid) {
              state.brokenImages.add("product:" + pid);
              renderCurrentSlot(false);
            }
          });
        });
      } else {
        rootEl.innerHTML = buildPromoHtml(profile);
      }

      updateProgressBar();
    };

    const currentCard = rootEl.querySelector(".banner-card");
    if (animate && currentCard) {
      currentCard.classList.add("is-fading");
      window.setTimeout(applyDom, 180);
    } else {
      applyDom();
    }
  }

  function renderCurrentSlot(animate) {
    const decision = pickSlotDecision();
    renderBanner(decision, animate);
  }

  function updateProgressBar() {
    const fill = document.getElementById("progress-fill");
    if (!fill) return;
    const durationMs = Math.max(1000, state.currentSlotDurationMs || state.slotSeconds * 1000);
    const ratio = Math.min(100, Math.max(0, (state.slotElapsedMs / durationMs) * 100));
    fill.style.width = ratio.toFixed(1) + "%";
  }

  function bindHoverEvents() {
    if (!rootEl) return;
    rootEl.addEventListener("mouseenter", function () {
      state.isHovered = true;
    });
    rootEl.addEventListener("mouseleave", function () {
      state.isHovered = false;
      state.lastTickAt = Date.now();
    });
  }

  function bindAdsJumboMessage() {
    window.addEventListener("message", function (event) {
      const data = event && event.data;
      if (!data || data.adsjumbo !== 1 || data.event !== "noad") return;
      if (state.currentDecisionType !== "adsjumbo" || state.forcedMode === "adsjumbo") return;
      const aj = getAdsJumboConfig();
      if (!aj || !aj.fallbackOnNoAd) return;

      const healthyProducts = rankProductsForApp(state.products);
      state.slotElapsedMs = 0;
      if (isCoupangEnabled() && healthyProducts.length > 0) {
        renderBanner(
          {
            type: "coupang",
            items: pickProductsForSlot(healthyProducts, state.totalSlot),
          },
          false
        );
      } else {
        renderBanner({ type: "promo" }, false);
      }
    });
  }

  function syncClockSlot() {
    const nowMs = Date.now();
    const slotMs = state.slotSeconds * 1000;
    state.totalSlot = Math.floor(nowMs / slotMs);
    state.slotElapsedMs = 0;
    state.lastTickAt = nowMs;
  }

  function startTicker() {
    window.setInterval(function () {
      const now = Date.now();
      const delta = Math.max(0, now - state.lastTickAt);
      state.lastTickAt = now;

      // 마우스 오버 시에만 롤링 일시정지
      if (state.isHovered) {
        return;
      }

      state.slotElapsedMs += delta;
      const slotMs = Math.max(1000, state.currentSlotDurationMs || state.slotSeconds * 1000);

      if (state.slotElapsedMs >= slotMs) {
        state.totalSlot += 1;
        state.slotElapsedMs = 0;
        renderCurrentSlot(!document.hidden);
      } else {
        updateProgressBar();
      }
    }, TICK_MS);
  }

  async function loadAllData() {
    const results = await Promise.allSettled([
      fetchJson("./data/config.json"),
      fetchJson("./data/sponsors.json"),
      fetchJson("./data/products.json"),
    ]);

    if (results[0].status === "fulfilled" && results[0].value) {
      state.config = results[0].value;
      const rot = state.config.rotation || {};
      state.slotSeconds = Math.max(5, Number(rot.slotSeconds) || 20);
      state.coupangSlots = Math.max(1, Number(rot.coupangSlots) || 5);
      state.promoSlots = Math.max(0, Number(rot.promoSlots) || 1);

      // URL/메타에서 사이즈 지정이 없었던 경우 config 앱별 defaultSize 반영
      if (
        !normalizeSize(getQueryParam("size")) &&
        !normalizeSize(getMetaContent("banner-size"))
      ) {
        const profile = getAppProfile();
        const appDefaultSize = normalizeSize(profile.defaultSize);
        if (appDefaultSize) {
          state.size = appDefaultSize;
          document.body.setAttribute("data-size", state.size);
        }
      }
    }

    if (results[1].status === "fulfilled" && results[1].value) {
      state.sponsors = Array.isArray(results[1].value.sponsors)
        ? results[1].value.sponsors
        : Array.isArray(results[1].value)
        ? results[1].value
        : [];
    }

    if (results[2].status === "fulfilled" && results[2].value) {
      state.products = Array.isArray(results[2].value.items)
        ? results[2].value.items
        : [];
    }
  }

  async function init() {
    state.basePath = getMetaContent("banner-base") || ".";
    state.appId = getAppIdFromQuery();
    state.size = resolveInitialSize();

    const modeParam = getQueryParam("mode").toLowerCase();
    if (
      modeParam === "promo" ||
      modeParam === "coupang" ||
      modeParam === "adsjumbo"
    ) {
      state.forcedMode = modeParam;
    }

    document.body.setAttribute("data-size", state.size);
    bindHoverEvents();
    bindAdsJumboMessage();

    await loadAllData();
    syncClockSlot();
    renderCurrentSlot(false);
    startTicker();

    window.setInterval(function () {
      loadAllData();
    }, REFRESH_INTERVAL_MS);
  }

  init();
})();
