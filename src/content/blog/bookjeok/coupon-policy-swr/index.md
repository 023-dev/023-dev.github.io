---
visible: false
title: "기다리지 않게 하자: 쿠폰 정책 캐시에 SWR 적용하기"
date: 2026-12-17 12:00:00
tags:
  - 북적북적
  - 쿠폰
  - Redis
  - 캐시
  - SWR
series: "북적북적 개발기"
---

## 1. 문제 상황: DB는 지켰지만, 사용자는 여전히 기다리고 있었다

지난 글에서 쿠폰 발급 정책 캐시에 싱글 플라이트를 적용했습니다.
초당 500회·30초 부하에서 정책 DB 조회는 1,278회에서 **28회**로, 캐시 적중률은 **99.81%**까지 올랐습니다.

그런데 p99 응답 시간은 오히려 **103.31ms에서 119.64ms로 늘었습니다.**

이유는 구조에 있었습니다.
싱글 플라이트는 중복 조회를 막는 대신, 캐시가 비었을 때 나머지 요청을 기다리게 합니다.
로딩을 맡은 요청이 100ms 걸리면, 그 뒤에 줄 선 요청들도 그만큼 함께 늦어집니다.

DB는 보호했지만, 사용자는 여전히 **만료 시점마다 대기 비용**을 내고 있었습니다.

그렇다면 만료됐다는 이유만으로 꼭 기다려야 할까요?
쿠폰 발급 정책은 발급 시작 시각, 총수량 같은 값이라 아주 짧은 시간 낡은 값을 써도 되는지 따져볼 수 있는 데이터였습니다.
그래서 저는 **stale-while-revalidate(SWR)**를 검토해 보기로 했습니다.

---

## 2. 접근 방법: fresh와 stale 구간 나누기

SWR의 아이디어는 생각보다 단순합니다.

| 캐시 상태 | 경과 시간 | 반환값 | 백그라운드 갱신 |
| --- | --- | --- | --- |
| **fresh** | `< freshMs` | 기존 캐시 즉시 반환 (`HIT`) | 없음 |
| **stale** | `>= freshMs`, TTL 이내 | 기존 캐시 즉시 반환 (`STALE_REFRESH` / `HIT`) | 락 획득 1건만 비동기 갱신 |
| **miss** | 키 없음 (TTL 만료) | 대기 후 재조회 (`LOAD` / `WAIT`) | 기존 싱글 플라이트와 동일 |

구현하면서 챙겨야 했던 조건은 세 가지였습니다.

1. 값과 함께 마지막 조회 시각(`fetchedAtMs`)을 저장해 fresh와 stale을 구분합니다.
2. stale 구간에서 갱신은 **단 한 요청만** 맡습니다.
3. 갱신이 실패해도 기존 값을 계속 쓸 수 있게 하고, 다음 요청이 다시 시도할 수 있게 합니다.

---

## 3. 실제 구현: Redis Hash와 4분기 Lua 스크립트

Redis Hash에 정책 JSON과 마지막 조회 시각을 `value`, `fetchedAtMs` 필드로 함께 저장했습니다.
판단과 락 획득을 Lua 한 번으로 묶어, 여러 요청이 동시에 백그라운드 갱신을 시작하는 틈을 없앴습니다. (`bookjeok`: `src/main/resources/lua/cache-single-flight-swr.lua`)

```lua
local data = redis.call('HMGET', KEYS[1], 'value', 'fetchedAtMs')
local value, fetchedAtStr = data[1], data[2]

if not value then
    local acquired = redis.call('SET', KEYS[2], ARGV[3], 'NX', 'PX', ARGV[4])
    if acquired then return {'LOAD', ''} end
    return {'WAIT', ''}
end

local stock = redis.pcall('GET', KEYS[3])
local stockState = 'UNKNOWN'
if stock == '0' then
    stockState = 'EXHAUSTED'
elseif type(stock) == 'string' and (tonumber(stock) or 0) > 0 then
    stockState = 'AVAILABLE'
end

local now = tonumber(ARGV[1])
local fetchedAt = tonumber(fetchedAtStr)
if now - fetchedAt < tonumber(ARGV[2]) then
    return {'HIT', value, stockState}
end

local acquired = redis.call('SET', KEYS[2], ARGV[3], 'NX', 'PX', ARGV[4])
if acquired then return {'STALE_REFRESH', value, stockState} end
return {'HIT', value, stockState}
```

### [ 구현에서 챙긴 세부 사항 ]

- **락 토큰 해제**: 갱신 락 해제는 토큰이 일치할 때만 지우는 Lua(`release-lock.lua`)로 처리했습니다.
- **오류 전파**: 로딩과 락 해제가 함께 실패하면 원래 예외를 전파하고, 락 해제 실패는 경고로 남겼습니다.
- **집계 중복 방지**: 정책 DB 조회 카운터는 UseCase에서 한 번만 집계해, 백그라운드 갱신 조회가 중복으로 세어지지 않게 했습니다.
- **기본 시간 설정**: 앱 기본 fresh 구간은 500ms로 뒀고, 부하테스트에서는 TTL 1,000ms, 정책 로딩 지연 100ms 조건에서 측정했습니다.

전환 과정의 주의점도 함께 남겨 뒀습니다.
기존 문자열 캐시와 새 Hash가 같은 키를 쓰기 때문에, 기존 문자열 키가 남은 동안 조회가 `WRONGTYPE`으로 실패할 수 있어 전환 전 만료나 정리가 필요합니다.
또 락 토큰은 해제할 때만 검사하므로, 락 만료 후 끝난 작업이 캐시를 덮어쓸 수 있는 한계도 있습니다.

---

## 4. 결과와 수치: 꼬리 지연은 줄었지만 DB 조회는 22회 늘었다

![싱글 플라이트 vs SWR 로컬 측정 비교](./swr-benchmark.png)

발급 시작 전이고 총수량이 1장인 쿠폰에 초당 500회, 30초 동안 요청을 보내는 같은 시나리오로 측정했습니다.
기대 응답은 `400/E4000`이었고, DB 발급량과 보유 쿠폰 행은 각각 0건이었습니다.

| 지표 | 싱글 플라이트 (#512) | SWR 적용 후 | 변화 |
| --- | ---: | ---: | --- |
| 완료 요청 | 15,001건 | 15,001건 | 동일 |
| 정책 캐시 적중 | 14,973건 (99.81%) | 15,000건 (99.99%) | +0.18%p |
| 정책 DB 조회 | 28회 | 50회 | **+22회** |
| 평균 응답 시간 | 12.18ms | 2.14ms | -10.04ms |
| p95 | 83.91ms | 2.99ms | -80.92ms |
| p99 | 119.64ms | 6.12ms | **-113.52ms** |
| 예상 밖 응답 | 0건 | 0건 | 동일 |

캐시 적중률은 0.18%p 올랐고 p99는 크게 줄었지만, **정책 DB 조회는 22회 늘었습니다.**
SWR에서는 기존 값을 응답에 쓰면서 백그라운드에서 DB를 조회하므로, **캐시 적중과 DB 조회가 함께 집계**되기 때문입니다.
적중률이 올랐다고 해서 DB 조회가 줄었다고 말할 수는 없었습니다.

### [ 수치 해석 시 주의할 점 ]

별도로 같은 테스트용 MySQL·Redis에서 SWR 직후 싱글 플라이트를 재측정했을 때는 결과가 달랐습니다.
DB 조회 28회에서 50회, p95 62.84ms에서 5.40ms, p99 103.65ms에서 88.98ms로 지연 감소 폭이 실행마다 편차가 있었고, 워밍업이 p99 기준을 초과한 회차도 있었습니다.

그래서 이 결과는 **"SWR이 대기 구간을 없애 꼬리 지연을 줄일 수 있다"는 방향의 근거**이지, p99가 항상 6ms가 된다는 보장은 아닙니다.

코드 검증으로는 일반 테스트 1,164개와 통합 테스트 211개(실제 Redis 캐시 테스트 18개), Spotless, JaCoCo 81.30%가 통과했습니다.
실제 Redis에서 동시 갱신, TTL 만료, 갱신 실패 후 재시도, 락 토큰 해제, 기존 문자열 키와의 타입 충돌도 확인했습니다.
다중 인스턴스 부하와 실제 쿠폰 발급 경쟁은 이번 시나리오에서 측정하지 않았습니다.

---

## 5. 배운 점과 트레이드오프

**SWR은 지연을 줄이는 대신 최신성을 양보하는 선택**이었습니다.

fresh 구간을 길게 잡을수록 DB 조회와 대기는 줄지만, 정책이 바뀐 뒤에도 낡은 값을 쓰는 시간이 길어집니다.
쿠폰 정책처럼 시작 시각과 수량이 중요한 데이터에서는, 낡은 값을 써도 되는 구간을 업무 규칙으로 먼저 정해야 한다고 생각합니다.
발급 가능 여부를 최종적으로 결정하는 경로는 캐시만 믿지 않는 설계가 함께 필요합니다.

지표 해석에서도 배운 점이 있었습니다.
캐시 적중률만 보면 좋아 보이지만, 백그라운드 갱신까지 포함하면 DB 조회는 오히려 늘 수 있습니다.
**적중률, DB 조회, p95·p99를 함께 봐야** SWR이 실제로 무엇을 바꿨는지 설명할 수 있었습니다.

다음 단계에서는 정책 조회 자체를 더 짧게 만드는 방법, **매진 신호 조기 반환**을 다룹니다.

---

## 참고 링크

- 올리브영 테크블로그, 「올리브영 쿠폰 발급 개선 이야기」: https://www.oliveyoung.tech/2022-09-28/Oliveyoung-Coupon-Count-Moving-Redis/
- 올리브영 테크블로그, 「올영세일 선착순 쿠폰, 미발급 0%를 향한 여정」: https://oliveyoung.tech/2025-12-15/fcfs-coupon/
- 카카오페이 기술 블로그, 「분산 시스템에서 로컬 캐시 활용하기」: https://tech.kakaopay.com/post/local-caching-in-distributed-systems/
