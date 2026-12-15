# SolBZ Pick (`pick.solbz.co.kr`)

솔루션 비제트 Windows 유틸리티 앱용 `320×50` 통합 배너 허브입니다.

## 호출 URL 규칙
- 쏠뷰(SSolView): `https://pick.solbz.co.kr/?app=ssolview`
- 신규 앱 추가: `https://pick.solbz.co.kr/?app=<앱ID>` *(미등록 앱은 자동으로 `default` 정책 적용, 맞춤 설정은 `data/config.json`에 추가)*

## 운영 구조
- **자동 상품 수집**: `.github/workflows/update-products.yml`이 하루 4회 KST(`07:35`, `11:35`, `17:35`, `21:35`) 쿠팡 파트너스 Open API를 호출해 `data/products.json`을 갱신합니다. (주말에는 식품·캠핑/레저·가전 비중 상향, API 오류 시 직전 정상 데이터 유지)
- **노출 사이클**: 2분(120초) 시각 동기화 사이클 — 쿠팡 인기 상품 5개 × 20초(100초) + 자체 광고주 모집 배너 20초 (마우스 오버 시 일시정지)
- **유료 스폰서 투입**: `assets/sponsors/`에 `320×50` 이미지 업로드 후 `data/sponsors.json`에 기간·대상 앱(`["ssolview"]` 또는 `["all"]`)·지분(`weight`) 입력 후 푸시하면 즉시 송출됩니다.
