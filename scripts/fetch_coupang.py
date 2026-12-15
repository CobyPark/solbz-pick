#!/usr/bin/env python3
"""
Coupang Partners Open API -> data/products.json 자동 수집 스크립트
- 하루 4회 KST(07:35, 11:35, 17:35, 21:35) GitHub Actions 실행
- 평일/주말 및 시간대별 인기 카테고리 자동 조합 (주말: 식품·캠핑/레저·가전 비중 상향)
- API 오류/빈 응답 시 기존 정상 data/products.json 보존
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

DOMAIN = "https://api-gateway.coupang.com"
SUB_ID = os.environ.get("COUPANG_SUB_ID", "solbz_app").strip() or "solbz_app"
MAX_ITEMS = 40
MIN_VALID_ITEMS = 3

ROOT_DIR = Path(__file__).resolve().parent.parent
OUTPUT_PATH = ROOT_DIR / "data" / "products.json"

KST = timezone(timedelta(hours=9))

NOISY_PREFIX_RE = re.compile(
    r"^(?:\[(?:무료배송|당일발송|당일출고|특가|할인|행사|기획|증정|사은품|쿠팡단독|공식|정품)\]\s*)+",
    re.IGNORECASE,
)


def generate_hmac(method: str, url_path: str, secret_key: str, access_key: str) -> str:
    if "?" in url_path:
        path, query = url_path.split("?", 1)
    else:
        path, query = url_path, ""

    now_gmt = time.gmtime()
    datetime_gmt = time.strftime("%y%m%d", now_gmt) + "T" + time.strftime("%H%M%S", now_gmt) + "Z"
    message = datetime_gmt + method + path + query

    signature = hmac.new(
        secret_key.encode("utf-8"),
        message.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()

    return (
        f"CEA algorithm=HmacSHA256, access-key={access_key}, "
        f"signed-date={datetime_gmt}, signature={signature}"
    )


def api_get(url_path: str, access_key: str, secret_key: str) -> list[dict[str, Any]]:
    auth = generate_hmac("GET", url_path, secret_key, access_key)
    req = urllib.request.Request(
        url=f"{DOMAIN}{url_path}",
        method="GET",
        headers={
            "Authorization": auth,
            "Content-Type": "application/json;charset=UTF-8",
            "User-Agent": "SolBZ-Pick-Fetcher/1.0",
        },
    )

    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            raw = resp.read().decode("utf-8")
            payload = json.loads(raw)
    except urllib.error.HTTPError as exc:
        body = ""
        try:
            body = exc.read().decode("utf-8", errors="replace")[:300]
        except Exception:
            pass
        print(f"[ERROR] HTTP {exc.code} for {url_path}: {body}", file=sys.stderr)
        return []
    except Exception as exc:
        print(f"[ERROR] Request failed for {url_path}: {exc}", file=sys.stderr)
        return []

    r_code = str(payload.get("rCode", ""))
    if r_code != "0":
        print(
            f"[ERROR] API rCode={r_code} rMessage={payload.get('rMessage')} for {url_path}",
            file=sys.stderr,
        )
        return []

    data = payload.get("data", [])
    if not isinstance(data, list):
        return []
    return data


def clean_display_name(raw_name: str) -> str:
    text = " ".join(str(raw_name or "").split()).strip()
    text = NOISY_PREFIX_RE.sub("", text).strip()
    # 320x50 배너 가독성을 위해 너무 긴 상품명 정리
    if len(text) > 48:
        text = text[:47].rstrip() + "…"
    return text


def get_schedule_plan(now_kst: datetime) -> tuple[str, bool, list[tuple[str, int, str]]]:
    is_weekend = now_kst.weekday() >= 5  # 토(5), 일(6)
    hour = now_kst.hour

    if 5 <= hour < 11:
        slot = "morning"
    elif 11 <= hour < 16:
        slot = "lunch"
    elif 16 <= hour < 21:
        slot = "evening"
    else:
        slot = "night"

    if is_weekend:
        # 주말: 식품(1012), 스포츠/레저·캠핑(1017), 가전디지털(1016) 비중 집중
        if slot in ("morning", "lunch"):
            categories = [
                ("1012", 15, "주말 식품"),
                ("1017", 15, "캠핑·레저"),
                ("1016", 12, "가전디지털"),
            ]
        else:
            categories = [
                ("1016", 15, "가전디지털"),
                ("1012", 15, "주말 식품"),
                ("1017", 12, "캠핑·레저"),
            ]
    else:
        # 평일 시간대별 인기 카테고리 조합
        if slot == "morning":
            categories = [
                ("1012", 10, "식품·커피"),
                ("1021", 10, "문구·오피스"),
                ("1016", 10, "가전디지털"),
            ]
        elif slot == "lunch":
            categories = [
                ("1012", 12, "식품·간식"),
                ("1014", 10, "생활용품"),
                ("1016", 10, "가전디지털"),
            ]
        elif slot == "evening":
            categories = [
                ("1016", 12, "가전디지털"),
                ("1014", 10, "생활용품"),
                ("1015", 10, "홈인테리어"),
            ]
        else:
            categories = [
                ("1024", 10, "헬스·건강"),
                ("1012", 10, "식품·야식"),
                ("1015", 10, "홈인테리어"),
            ]

    return slot, is_weekend, categories


def normalize_item(
    raw: dict[str, Any], source: str, category_id: str, category_label: str
) -> dict[str, Any] | None:
    product_id = raw.get("productId")
    product_name = str(raw.get("productName") or "").strip()
    product_image = str(raw.get("productImage") or "").strip()
    product_url = str(raw.get("productUrl") or "").strip()

    if not product_id or not product_name:
        return None
    if not product_image.startswith("http"):
        return None
    if not product_url.startswith("http"):
        return None

    return {
        "productId": str(product_id),
        "productName": product_name,
        "displayName": clean_display_name(product_name),
        "productImage": product_image,
        "productUrl": product_url,
        "isRocket": bool(raw.get("isRocket", False)),
        "isFreeShipping": bool(raw.get("isFreeShipping", False)),
        "source": source,
        "categoryId": category_id,
        "categoryLabel": category_label,
    }


def load_existing_count() -> int:
    if not OUTPUT_PATH.exists():
        return 0
    try:
        data = json.loads(OUTPUT_PATH.read_text(encoding="utf-8"))
        items = data.get("items", [])
        return len(items) if isinstance(items, list) else 0
    except Exception:
        return 0


def main() -> int:
    access_key = os.environ.get("COUPANG_ACCESS_KEY", "").strip()
    secret_key = os.environ.get("COUPANG_SECRET_KEY", "").strip()

    if not access_key or not secret_key:
        print("[ERROR] Missing COUPANG_ACCESS_KEY or COUPANG_SECRET_KEY.", file=sys.stderr)
        return 1

    now_kst = datetime.now(KST)
    slot, is_weekend, categories = get_schedule_plan(now_kst)
    print(
        f"[INFO] KST={now_kst.strftime('%Y-%m-%d %H:%M:%S')} "
        f"slot={slot} weekend={is_weekend} categories={[c[0] for c in categories]}"
    )

    buckets: list[list[dict[str, Any]]] = []

    # 1) 골드박스 (매일 오전 7:30 갱신되는 대표 타임특가)
    goldbox_path = (
        f"/v2/providers/affiliate_open_api/apis/openapi/v1/products/goldbox?subId={SUB_ID}"
    )
    gb_raw = api_get(goldbox_path, access_key, secret_key)
    gb_items = []
    for item in gb_raw:
        norm = normalize_item(item, "goldbox", "goldbox", "오늘의 골드박스")
        if norm:
            gb_items.append(norm)
    print(f"[INFO] goldbox fetched: {len(gb_items)} valid items")
    if gb_items:
        gb_items.sort(key=lambda x: (not x["isRocket"],))
        buckets.append(gb_items[:15])

    # 2) 시간대·요일별 카테고리 베스트 (API 호출 간 1.2초 간격 유지)
    for cat_id, limit, label in categories:
        time.sleep(1.2)
        cat_path = (
            f"/v2/providers/affiliate_open_api/apis/openapi/v1/products/bestcategories/"
            f"{cat_id}?limit={limit}&subId={SUB_ID}"
        )
        cat_raw = api_get(cat_path, access_key, secret_key)
        cat_items = []
        for item in cat_raw:
            norm = normalize_item(item, cat_id, cat_id, label)
            if norm:
                cat_items.append(norm)
        print(f"[INFO] category {cat_id} ({label}) fetched: {len(cat_items)} valid items")
        if cat_items:
            cat_items.sort(key=lambda x: (not x["isRocket"],))
            buckets.append(cat_items)

    # 3) 중복 제거 + 버킷 간 라운드 로빈 인터리빙
    seen_ids: set[str] = set()
    merged: list[dict[str, Any]] = []
    max_len = max((len(b) for b in buckets), default=0)

    for idx in range(max_len):
        for bucket in buckets:
            if idx >= len(bucket):
                continue
            item = bucket[idx]
            pid = item["productId"]
            if pid in seen_ids:
                continue
            seen_ids.add(pid)
            merged.append(item)
            if len(merged) >= MAX_ITEMS:
                break
        if len(merged) >= MAX_ITEMS:
            break

    if len(merged) < MIN_VALID_ITEMS:
        existing_count = load_existing_count()
        print(
            f"[WARN] Only {len(merged)} valid items fetched (min={MIN_VALID_ITEMS}). "
            f"Preserving existing data/products.json (existing_count={existing_count}).",
            file=sys.stderr,
        )
        # 기존에 정상 데이터가 있다면 보존하고 워크플로우가 데이터 손상 없이 경고 종료되도록 처리
        return 0 if existing_count >= MIN_VALID_ITEMS else 1

    output_payload = {
        "updatedAtKst": now_kst.strftime("%Y-%m-%d %H:%M:%S +09:00"),
        "slot": slot,
        "isWeekend": is_weekend,
        "count": len(merged),
        "items": merged,
    }

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(
        json.dumps(output_payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"[OK] Saved {len(merged)} curated products to {OUTPUT_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
