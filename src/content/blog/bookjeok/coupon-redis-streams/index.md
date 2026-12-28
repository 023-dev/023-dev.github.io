---
visible: false
title: "쿠폰 발급을 접수와 저장으로 나누기: Redis Streams 전환기"
date: 2026-12-21 12:00:00
tags:
  - 북적북적
  - 쿠폰
  - Redis Streams
  - 비동기
  - Spring
series: "북적북적 개발기"
---

## 1. 문제 상황: 성공할 5,000장 때문에 실패할 수만 건이 DB를 붙잡고 있었다

선착순 쿠폰 발급은 요청이 한순간에 몰립니다.

발급 API가 MySQL 저장까지 마친 뒤 응답하면, **이미 재고가 소진된 요청까지 DB 트랜잭션과 커넥션을 붙잡고 기다립니다.**
정작 성공할 요청은 5,000장뿐인데, 실패할 수만 건이 같은 자원을 두고 경합하는 구조였습니다.

그래서 저는 발급을 두 단계로 나누기로 했습니다.

| 단계 | 응답 / 처리 | 의미 |
| --- | --- | --- |
| 접수 (API) | `202 Accepted` | 발급 가능 여부 판정과 접수 기록 완료 |
| 저장 (Worker) | MySQL 트랜잭션 커밋 | 실제 발급 수량 증가 및 쿠폰함 반영 |

여기서 **`202`는 발급 완료가 아니라 접수 완료**라는 뜻입니다.
쿠폰함에 실제로 반영되는 시점은 DB 저장 이후입니다.

---

## 2. 접근 방법: 원자적 접수와 At-Least-Once 워커

### [ 1) 재고 차감 · 예약 · Stream 기록을 한 번에 ]

접수 단계에서 가장 중요했던 것은 **재고 차감, 사용자 예약, Stream 기록이 따로 놀지 않는 일**이었습니다.

- 재고만 차감되고 기록이 실패하면 **쿠폰이 사라집니다.**
- 기록만 남고 재고가 차감되지 않으면 **과발급**이 됩니다.

그래서 세 가지를 하나의 Lua 스크립트 실행으로 묶고, 중간 명령이 실패하면 수동으로 복구하도록 작성했습니다. (`bookjeok`: `src/main/resources/lua/reserve-coupon-issue.lua`)

```lua
-- KEYS: stock, sold_out, reservations, stream / ARGV: userId, sold_out TTL, payload
if redis.call('SISMEMBER', KEYS[3], ARGV[1]) == 1 then
    return -1
end
local stock = tonumber(redis.call('GET', KEYS[1]) or '0')
if stock <= 0 then
    return 0
end
redis.call('DECR', KEYS[1])
local reserved = redis.pcall('SADD', KEYS[3], ARGV[1])
if type(reserved) == 'table' and reserved.err then
    redis.call('INCR', KEYS[1])
    return -2
end
local flagged
if stock == 1 then
    flagged = redis.pcall('SET', KEYS[2], '1', 'EX', ARGV[2], 'NX')
end
if not (flagged and flagged.err) then
    local added = redis.pcall('XADD', KEYS[4], '*', 'payload', ARGV[3])
    if type(added) == 'string' then
        return 1
    end
end
-- Redis Lua does not roll back writes if a later command fails.
redis.call('INCR', KEYS[1])
redis.call('SREM', KEYS[3], ARGV[1])
if flagged and flagged.ok then
    redis.call('DEL', KEYS[2])
end
return -2
```

Redis는 Lua 스크립트 실행 도중 뒤쪽 명령이 실패해도 앞선 쓰기를 자동 롤백하지 않습니다.
그래서 주석으로 그 사실을 남기고, `INCR`·`SREM`·`DEL`로 직접 되돌리는 보상 로직을 넣었습니다.

### [ 2) 커밋 후 ACK와 `XAUTOCLAIM` 회수 ]

워커는 발급 수량과 보유 쿠폰을 한 트랜잭션에서 저장하고, **커밋이 끝난 뒤에만 ACK**합니다.
커밋 후 ACK가 실패해 메시지가 재전달되면, 기존 발급 기록을 확인해 중복 반영을 막습니다.
워커가 중단돼 미확인으로 남은 메시지는 **1초 이상 유휴 상태일 때 `XAUTOCLAIM`으로 회수**합니다.

---

## 3. 실제 구현: 동기 경로 공존과 장애 시나리오 검증

API 쪽은 기존 동기 발급 경로와 공존하도록 만들었습니다.

- Streams 모드가 켜져 있으면: 접수 후 **`202 Accepted`** 반환
- Streams 모드가 꺼져 있으면: 기존처럼 저장 완료 후 **`200 OK`** 반환

응답 코드 자체가 처리 단계의 의미를 드러내도록 하고 싶었습니다.

실패 상황도 하나씩 직접 재현해 검증했습니다.

1. Stream 기록 실패 시 재고와 예약 복구
2. 응답 유실 뒤 같은 사용자의 재요청
3. 워커 프로세스 중단 후 `XAUTOCLAIM` 회수
4. 일시적 DB 실패 후 재처리
5. DB 커밋 후 ACK 실패 시 중복 반영 차단

복구 뒤 각 발급이 DB에 정확히 한 번씩만 반영되는 것을 확인했습니다.

---

## 4. 결과와 수치: 병목이 API에서 DB 행 락으로 이동했다

![동기 발급 vs Redis Streams 로컬 벤치마크](./streams-benchmark.png)

### [ 실험 1: 동기 발급 vs Streams (5,000건/초 × 30초) ]

같은 로컬 JAR로 쿠폰 1개·재고 5,000장, 초당 5,000건 × 30초 조건에서 동기 발급과 Streams(워커 4개)를 비교했습니다.

| 지표 | 동기 발급 | Streams (워커 4) | 변화 |
| --- | ---: | ---: | --- |
| 전체 응답 p99 | 9.50초 | 2.66초 | **-72%** |
| 완료 요청 | 51,890건 | 68,975건 | +17,085건 |
| 성공 / DB 발급 / 보유 쿠폰 / 잔량 | 각 5,000 / 0 | 각 5,000 / 0 | **정확히 일치** |

다만 두 방식 모두 p99 500ms 목표를 넘겼고, 이 지표에는 매진·중복 응답이 포함됩니다.
**접수부터 DB 커밋까지의 p99 구간은 (30, 40]초**여서, 응답은 빨라졌지만 쿠폰함 반영은 그만큼 늦어집니다.
로컬 측정이라 운영 수치로 일반화할 수는 없습니다.

### [ 실험 2: 워커 수와 InnoDB 행 락 경합 (500건/초 × 15초) ]

워커 수를 늘리면 무조건 빨라질까요? 실험 결과는 정반대였습니다.

| 실험 조건 | API p99 | 큐 해소 시간 | InnoDB 행 락 대기 |
| --- | ---: | ---: | ---: |
| 워커 1개 (단일 행) | **40.71ms** | 23.22초 | - |
| 워커 2개 (단일 행) | - | **8.95초** | - |
| 워커 4개 (단일 행) | **1,306.55ms** | - | **7,089회 · 누적 30,088ms** |
| 워커 4개 (4개 행 분산 대조군) | - | - | **누적 2,734ms (-91%)** |

워커를 늘리는 것만으로는 부족했고, **워커들이 같은 쿠폰 행 하나를 두고 다투는 구조 자체가 병목**이었습니다.

일반 테스트 **1,162건과 통합 테스트 217건**이 통과했습니다.
Redis 자체가 유실되는 상황(부하 중 재시작·복제본 승격)은 아직 검증하지 못했고, 재시도 간격·횟수와 반복 실패 처리 정책도 운영 보완 과제로 남겨뒀습니다.

---

## 5. 배운 점과 트레이드오프

**비동기 전환은 일을 없애는 게 아니라, 기다리는 주체를 바꾸는 일**이라고 느꼈습니다.

API 응답은 빨라지지만 접수와 반영 사이의 간격, 재전달과 중복, 실패한 접수의 복구라는 새 문제를 떠안습니다.
`202`를 반환하는 순간부터 "접수된 건이 결국 어떻게 됐는가"를 설명할 수 있어야 합니다.

병목의 이동도 직접 체감했습니다.
큐를 도입해 API 병목을 풀었더니 이번에는 워커들이 같은 쿠폰 행에서 락을 두고 다퉜습니다.

그래서 운영 시작값은 **서버당 워커 1개, 전체 2개**로 잡고 DB 락 대기와 쿠폰함 반영 시간을 함께 보기로 했습니다.
**결국 비동기 구조의 성능은 큐가 아니라, 큐 뒤의 쓰기 패턴이 결정한다**는 걸 이번 실험으로 배웠습니다.

---

## 참고 링크

- 올리브영 테크블로그, 「Redis Pub/Sub을 활용한 쿠폰 발급 비동기 처리」: https://oliveyoung.tech/2023-08-07/async-process-of-coupon-issuance-using-redis/
- 올리브영 테크블로그, 「올영세일 선착순 쿠폰, 미발급 0%를 향한 여정」: https://oliveyoung.tech/2025-12-15/fcfs-coupon/
- 카카오페이 기술 블로그, 「Spring Cloud Stream 도입하기」: https://tech.kakaopay.com/post/spring-cloud-stream/
