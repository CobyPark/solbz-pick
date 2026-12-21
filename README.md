# SolBZ Pick (`pick.solbz.co.kr`)

솔루션 비제트 Windows 유틸리티 앱 및 웹용 **IAB 국제표준 멀티 사이즈 통합 배너 허브**입니다.

## 지원 IAB 규격 (6종)
- `320x50` (Mobile Banner)
- `320x100` (Large Mobile Banner)
- `468x60` (Full Banner)
- `728x90` (Leaderboard)
- `300x250` (Medium Rectangle / MREC)
- `160x600` (Wide Skyscraper — 인기 상품 3개 세로 스택)

## 호출 URL 규칙 (방식 C: 하이브리드 지원)
- **기존 주소 100% 호환 (`320×50`)**: `https://pick.solbz.co.kr/?app=ssolview`
- **서브폴더 경로형**: `https://pick.solbz.co.kr/300x250/?app=ssolview`, `https://pick.solbz.co.kr/728x90/?app=solarbz`
- **쿼리 파라미터형**: `https://pick.solbz.co.kr/?app=ssolview&size=300x250`
- **전체 시안 미리보기**: `https://pick.solbz.co.kr/preview.html`

## 운영 구조
- **자동 상품 수집**: `.github/workflows/update-products.yml`이 하루 4회 KST(`07:35`, `11:35`, `17:35`, `21:35`) 쿠팡 파트너스 Open API를 호출해 `data/products.json`을 갱신합니다. (주말에는 식품·캠핑/레저·가전 비중 상향, API 오류 시 직전 정상 데이터 유지)
- **쿠팡 파트너스 즉시 ON/OFF**: `data/config.json`의 전역 `"coupangEnabled"` 또는 앱별 `"coupangEnabled"`를 `false`로 바꾸면 즉시 쿠팡 노출이 중단되고 스폰서/광고주 모집 배너만 송출됩니다.
- **유료 스폰서 투입 (`data/sponsors.json`)**: `assets/sponsors/`에 규격별 이미지 업로드 후 `images` 객체(`"320x50"`, `"300x250"` 등)와 `apps`, `startDate`/`endDate`, `weight`를 입력해 푸시하면 해당 사이즈·앱에만 자동 매칭 송출됩니다.
- **노출 사이클**: 2분(120초) 시각 동기화 사이클 — 쿠팡 인기 상품 5슬롯 × 20초(100초) + 자체 광고주 모집 20초 (마우스 오버 시에만 일시정지)
