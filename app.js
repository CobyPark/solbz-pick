(function () {
  "use strict";

  const FTC_DISCLOSURE =
    "이 배너는 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.";
  const DEFAULT_INQUIRY_URL = "https://solbz.co.kr/#contact";
  const REFRESH_INTERVAL_MS = 30 * 60 * 1000; // 30분마다 최신 상품/스폰서 재조회
  const TICK_MS = 200;

  const rootEl = document.getElementById("banner-root");
  let linkEl = document.getElementById("banner-link");

  const state = {
    appId: "default",
    config: null,
    products: [],
    sponsors: [],
    brokenImages: new Set(),
    slotSeconds: 20,
    coupangSlots: 5,
    promoSlots: 1,
    totalSlot: 0,
    slotElapsedMs: 0,
    isHovered: false,
    lastTickAt: Date.now(),
    promoMessageIndex: 0,
  };

  function getAppIdFromQuery() {
    try {
      const params = new URLSearchParams(window.location.search);
      const raw = (params.get("app") || "").trim().toLowerCase();
      if (!raw) return "default";
      const sanitized = raw.replace(/[^a-z0-9_-]/g, "");
      return sanitized || "default";
    } catch (_) {
      return "default";
    }
  }

  function getKstDateString() {
    const now = new Date();
    const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
    return kst.toISOString().slice(0, 10); // YYYY-MM-DD
  }

  function buildInquiryUrl(baseUrl, appId) {
    try {
      const url = new URL(baseUrl || DEFAULT_INQUIRY_URL);
      if (appId && appId !== "default") {
        url.searchParams.set("from", appId);
      }
      return url.toString();
    } catch (_) {
      return DEFAULT_INQUIRY_URL;
    }
  }

  function appendUtm(rawUrl, appId, sponsorName) {
    try {
      const url = new URL(rawUrl);
      if (!url.searchParams.has("utm_source")) {
        url.searchParams.set("utm_source", "solbz_app");
      }
      if (!url.searchParams.has("utm_medium")) {
        url.searchParams.set("utm_medium", "banner_320x50");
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

  async function fetchJson(path) {
    const res = await fetch(path + "?v=" + Math.floor(Date.now() / 60000), {
      cache: "no-store",
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }

  function getAppProfile() {
    const apps = (state.config && state.config.apps) || {};
    const fallback = apps.default || {
      name: "솔루션 비제트",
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

  function filterActiveSponsors(list) {
    if (!Array.isArray(list)) return [];
    const today = getKstDateString();
    return list.filter(function (item) {
      if (!item || !item.enabled) return false;
      if (!item.image || !item.link) return false;
      if (state.brokenImages.has("sponsor:" + item.image)) return false;
      if (item.startDate && today < item.startDate) return false;
      if (item.endDate && today > item.endDate) return false;
      const targets = Array.isArray(item.apps)
        ? item.apps.map(function (a) {
            return String(a).toLowerCase();
          })
        : ["all"];
      return targets.includes("all") || targets.includes(state.appId);
    });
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

    // 선호 카테고리 상품과 일반 상품을 2:1 비율로 인터리빙해 다양성 유지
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

  function pickSlotDecision() {
    const activeSponsors = filterActiveSponsors(state.sponsors);
    const healthyProducts = rankProductsForApp(state.products);

    // 1) 유료 직거래 스폰서가 있는 경우 가중치 기반 배정
    if (activeSponsors.length > 0) {
      const totalWeight = activeSponsors.reduce(function (sum, s) {
        return sum + Math.max(0, Number(s.weight) || 0);
      }, 0);

      if (totalWeight >= 100) {
        const idx = state.totalSlot % activeSponsors.length;
        return { type: "sponsor", data: activeSponsors[idx] };
      }

      if (totalWeight > 0) {
        // 10슬롯 기준 지분 분배 (예: weight 50 -> 5슬롯 스폰서, 5슬롯 쿠팡/모집)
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

    // 2) 상품이 없으면 자체 광고주 모집 배너로 안전 폴백
    if (healthyProducts.length === 0) {
      return { type: "promo" };
    }

    // 3) 기본 2분(120초) 시각 동기화 사이클: 쿠팡 5슬롯(100초) + 모집 1슬롯(20초)
    const cycleLen = state.coupangSlots + state.promoSlots;
    const slotInCycle = state.totalSlot % cycleLen;

    if (slotInCycle < state.coupangSlots) {
      const cycleNum = Math.floor(state.totalSlot / cycleLen);
      const productIndex =
        (cycleNum * state.coupangSlots + slotInCycle) % healthyProducts.length;
      return { type: "coupang", data: healthyProducts[productIndex] };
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

  function renderBanner(decision, animate) {
    const profile = getAppProfile();

    const applyDom = function () {
      if (decision.type === "sponsor") {
        const s = decision.data;
        const href = appendUtm(s.link, state.appId, s.name);
        rootEl.innerHTML =
          '<a id="banner-link" class="banner-card banner-card--sponsor" href="' +
          escapeHtml(href) +
          '" target="_blank" rel="noopener noreferrer sponsored" title="' +
          escapeHtml(s.name || "스폰서 광고") +
          '">' +
          '<img class="banner-sponsor-img" src="' +
          escapeHtml(s.image) +
          '" alt="' +
          escapeHtml(s.name || "스폰서 배너") +
          '" />' +
          '<span class="sponsor-ad-tag">AD</span>' +
          '<div class="progress-track" aria-hidden="true"><div id="progress-fill" class="progress-fill"></div></div>' +
          "</a>";

        const img = rootEl.querySelector(".banner-sponsor-img");
        if (img) {
          img.addEventListener("error", function () {
            state.brokenImages.add("sponsor:" + s.image);
            renderCurrentSlot(false);
          });
        }
      } else if (decision.type === "coupang") {
        const p = decision.data;
        const titleText = p.displayName || p.productName || "쿠팡 인기상품";
        const isGoldbox = p.source === "goldbox";
        const badgeClass = isGoldbox
          ? "badge--goldbox"
          : p.isRocket
          ? "badge--rocket"
          : "badge--best";
        const badgeText = isGoldbox
          ? "오늘특가"
          : p.isRocket
          ? "로켓배송"
          : "인기베스트";
        const subText = p.categoryLabel || "쿠팡 인기상품";
        const fullTooltip = titleText + " — " + FTC_DISCLOSURE;

        rootEl.innerHTML =
          '<a id="banner-link" class="banner-card banner-card--coupang" href="' +
          escapeHtml(p.productUrl) +
          '" target="_blank" rel="noopener noreferrer sponsored" title="' +
          escapeHtml(fullTooltip) +
          '" aria-label="' +
          escapeHtml(fullTooltip) +
          '">' +
          '<div class="banner-thumb-wrap">' +
          '<img class="banner-thumb" src="' +
          escapeHtml(p.productImage) +
          '" alt="' +
          escapeHtml(titleText) +
          '" referrerpolicy="no-referrer" />' +
          "</div>" +
          '<div class="banner-body">' +
          '<div class="banner-meta">' +
          '<span class="badge ' +
          badgeClass +
          '">' +
          badgeText +
          "</span>" +
          '<span class="meta-sub">' +
          escapeHtml(subText) +
          "</span>" +
          "</div>" +
          '<div class="banner-title">' +
          escapeHtml(titleText) +
          "</div>" +
          "</div>" +
          '<div class="banner-side">' +
          '<span class="cta-pill cta-pill--coupang">보기 ›</span>' +
          '<span class="ad-mark" title="' +
          escapeHtml(FTC_DISCLOSURE) +
          '">AD · 파트너스</span>' +
          "</div>" +
          '<div class="progress-track" aria-hidden="true"><div id="progress-fill" class="progress-fill"></div></div>' +
          "</a>";

        const img = rootEl.querySelector(".banner-thumb");
        if (img) {
          img.addEventListener("error", function () {
            state.brokenImages.add("product:" + p.productId);
            renderCurrentSlot(false);
          });
        }
      } else {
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

        const inquiryHref = buildInquiryUrl(profile.inquiryUrl, state.appId);
        const subHtml = msg.sub
          ? '<span class="meta-sub">' + escapeHtml(msg.sub) + "</span>"
          : "";

        rootEl.innerHTML =
          '<a id="banner-link" class="banner-card banner-card--promo" href="' +
          escapeHtml(inquiryHref) +
          '" target="_blank" rel="noopener noreferrer" title="솔루션 비제트 배너 광고 문의">' +
          '<div class="banner-body banner-body--promo">' +
          '<div class="banner-meta">' +
          '<span class="badge badge--promo">' +
          escapeHtml(msg.badge || "광고주 모집") +
          "</span>" +
          subHtml +
          "</div>" +
          '<div class="banner-title banner-title--promo">' +
          escapeHtml(
            msg.title || "이 자리 광고주 모집합니다. 문의는 솔루션 비제트"
          ) +
          "</div>" +
          "</div>" +
          '<div class="banner-side banner-side--promo">' +
          '<span class="cta-pill cta-pill--promo">' +
          "문의" +
          '<svg class="cta-cursor-icon" viewBox="0 0 24 24" aria-hidden="true">' +
          '<path d="M5 2L5 19L9.8 14.6L13.1 21.5L15.9 20.1L12.6 13.3L19 13.3Z" fill="#000000" stroke="#ffffff" stroke-width="1.5" stroke-linejoin="round" />' +
          "</svg>" +
          "</span>" +
          "</div>" +
          '<div class="progress-track" aria-hidden="true"><div id="progress-fill" class="progress-fill"></div></div>' +
          "</a>";
      }

      linkEl = document.getElementById("banner-link");
      bindHoverEvents();
      updateProgressBar();
    };

    if (animate && linkEl) {
      linkEl.classList.add("is-fading");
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
    const ratio = Math.min(
      100,
      Math.max(0, (state.slotElapsedMs / (state.slotSeconds * 1000)) * 100)
    );
    fill.style.width = ratio.toFixed(1) + "%";
  }

  function bindHoverEvents() {
    if (!linkEl) return;
    linkEl.addEventListener("mouseenter", function () {
      state.isHovered = true;
    });
    linkEl.addEventListener("mouseleave", function () {
      state.isHovered = false;
      state.lastTickAt = Date.now();
    });
  }

  function syncClockSlot() {
    const nowMs = Date.now();
    const slotMs = state.slotSeconds * 1000;
    state.totalSlot = Math.floor(nowMs / slotMs);
    state.slotElapsedMs = nowMs % slotMs;
    state.lastTickAt = nowMs;
  }

  function startTicker() {
    window.setInterval(function () {
      const now = Date.now();
      const delta = Math.max(0, now - state.lastTickAt);
      state.lastTickAt = now;

      // 마우스 오버 시에만 롤링 일시정지 (최소화·백그라운드에서도 시간은 정상 진행)
      if (state.isHovered) {
        return;
      }

      state.slotElapsedMs += delta;
      const slotMs = state.slotSeconds * 1000;

      if (state.slotElapsedMs >= slotMs) {
        const passedSlots = Math.floor(state.slotElapsedMs / slotMs);
        state.totalSlot += passedSlots;
        state.slotElapsedMs = state.slotElapsedMs % slotMs;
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
    state.appId = getAppIdFromQuery();
    await loadAllData();
    syncClockSlot();
    renderCurrentSlot(false);
    startTicker();

    // 장시간 실행 앱을 위해 30분마다 최신 상품/스폰서 자동 갱신
    window.setInterval(function () {
      loadAllData();
    }, REFRESH_INTERVAL_MS);
  }

  init();
})();
