---
visible: false
title: "거절되는 요청이 DB를 때리고 있었다: 쿠폰 발급 정책 Redis 캐시"
date: 2026-12-15 12:00:00
tags:
  - 북적북적
  - 쿠폰
  - Redis
  - 캐시
series: "북적북적 개발기"
---

## 1. 문제 상황: 거절하기 위해서도 DB를 15,000번 읽었다

선착순 쿠폰은 발급이 시작되기 전부터 엄청난 요청이 몰립니다.

북적북적에서 부하 측정을 해보니, 발급 시작 전이라 결국 거절되는 요청도 매번 DB에서 쿠폰 발급 정책을 조회하고 있었습니다.
캐시를 적용하기 전 측정(Book 4-0)에서는 초당 500회, 30초 동안 들어온 요청 **15,000건이 전부 정책 DB 조회**로 이어졌습니다.

발급에 성공하는 요청이라면 DB를 거치는 게 당연합니다.
하지만 "아직 시작 안 했다"는 똑같은 답을 돌려주기 위해서도 매번 같은 행을 읽고 있다는 점이 아쉽게 느껴졌습니다.

같은 쿠폰, 같은 정책, 같은 거절 사유인데 조회만 15,000번 반복되는 구조였습니다.

---

## 2. 접근 방법: Cache-Aside 패턴과 단계적 실험

발급 정책은 같은 쿠폰 키로 반복 조회되고, 짧은 시간 안에는 거의 바뀌지 않는 데이터입니다.
그래서 **Redis에 TTL과 함께 저장하는 Cache-Aside 방식**을 선택했습니다.

| 캐시 전략 | 동작 방식 | 이번 선택 |
| --- | --- | --- |
| **Cache-Aside (Lazy Loading)** | 캐시 먼저 조회 → 미스 시 DB 조회 후 캐시에 저장 | **채택** |
| Write-Through | 정책 수정 시 DB와 캐시에 동시 쓰기 | 읽기 최적화 우선 단계라 보류 |
| Read-Through | 캐시 계층이 내부에서 DB 조회까지 대행 | 제어권·측정 분리를 위해 보류 |

### [ 왜 일부러 기본 TTL 캐시만 먼저 붙였을까? ]

이번 단계에서는 캐시 스탬피드 방지나 만료 직전 갱신 같은 장치를 넣지 않았습니다.
여러 최적화를 한 번에 넣으면, **무엇이 실제 효과를 냈는지 측정으로 분리하기 어렵기 때문**입니다.

먼저 적중률과 DB 조회량이 얼마나 줄어드는지 확인하고, 만료 시점의 문제는 다음 단계에서 따로 다루기로 했습니다.

---

## 3. 실제 구현: 읽기·쓰기 경계 분리와 DB 최종 방어선

### [ 1) 정책 조회 UseCase 분리 ]

정책 조회를 `GetCouponIssuePolicyUseCase`로 분리했습니다.
이 유즈케이스는 Redis에서 정책을 먼저 찾고, 캐시가 비어 있으면 읽기 전용 트랜잭션 안에서 DB를 조회해 TTL과 함께 저장합니다. (`bookjeok` 현재 구현 기준: `src/main/java/com/book/core/coupon/application/usecase/GetCouponIssuePolicyUseCase.java`)

```java
@UseCase
@RequiredArgsConstructor
public class GetCouponIssuePolicyUseCase {
    private final CouponRepositoryPort couponRepository;
    private final CouponCacheRepositoryPort couponCacheRepository;
    private final PlatformTransactionManager transactionManager;

    public CouponIssueState execute(final Long couponId) {
        return couponCacheRepository.getOrLoad(couponId, () -> loadPolicy(couponId));
    }

    private CouponIssuePolicy loadPolicy(final Long couponId) {
        final TransactionTemplate policyReadTransaction = new TransactionTemplate(transactionManager);
        policyReadTransaction.setReadOnly(true);
        return policyReadTransaction.execute((final TransactionStatus status) ->
            couponRepository.findById(couponId)
                .map(CouponIssuePolicy::from)
                .orElseThrow(() -> new CoreException(ErrorCode.COUPON_NOT_FOUND_OR_EXPIRED)));
    }
}
```

### [ 2) 읽기(정책 조회)와 쓰기(발급)의 경계 분리 ]

`CouponService`는 정책을 먼저 조회해 다음 발급 유스케이스에 넘깁니다.
덕분에 **거절되는 요청은 쓰기 트랜잭션에 아예 들어가지 않습니다.** (`bookjeok` 현재 구현 기준: `src/main/java/com/book/core/coupon/application/service/CouponService.java`)

```java
public void issue(final IssueCouponCommand command) {
    issueCouponUseCase.rejectIfSoldOut(command.couponId());
    final CouponIssueState issueState = getCouponIssuePolicyUseCase.execute(command.couponId());
    enqueueCouponIssueUseCase.execute(command, issueState);
}
```

캐시 적중과 정책 DB 조회는 각각 카운터로 집계해, 부하 측정이 끝난 뒤 숫자로 확인할 수 있게 했습니다.

### [ 3) 캐시가 틀렸을 때 지켜주는 DB 최종 방어선 ]

캐시가 낡은 값을 들고 있을 가능성도 함께 막았습니다.
DB 발급량은 `issued_quantity < total_quantity` 조건을 만족할 때만 증가하고, UPDATE 결과가 0건이면 보유 쿠폰을 저장하기 전에 발급을 중단합니다.

**캐시는 조회 부하를 줄이는 장치일 뿐, 초과 발급을 막는 최종 판단은 DB 조건이 맡는 구조**입니다.

---

## 4. 결과와 수치: DB 조회는 줄었지만 p99는 늘었다

![쿠폰 발급 정책 Redis Cache-Aside 전후 비교](./redis-cache-benchmark.png)

같은 조건(초당 500회, 30초)으로 다시 측정한 결과입니다.

| 지표 | 캐시 미적용 | Redis 정책 캐시 | 변화 |
| --- | ---: | ---: | --- |
| 완료 요청 | 15,000 | 15,001 | 동일 |
| 정책 DB 조회 | 15,000 | 1,278 | **-91.5%** |
| 정책 캐시 적중 | 0 | 13,723 | **91.48%** |
| 응답 시간 p99 | 53.34ms | 103.31ms | +49.97ms |

두 회차 모두 p99 200ms 기준을 통과했지만, **p99는 53.34ms에서 103.31ms로 오히려 높아졌습니다.**

각 회차의 실효 인위 지연 설정을 캡처에서 확인할 수 없고, 정책 조회의 트랜잭션 경계도 함께 바뀌었기 때문에 이 차이를 캐시 단독 효과로 해석하기는 어렵습니다.
**"DB 조회가 줄었다"와 "응답이 빨라졌다"는 다른 주장**이라는 점을 측정 기록에 그대로 남겨뒀습니다.

---

## 5. 배운 점과 트레이드오프

**캐시를 붙이는 일보다, 캐시가 틀렸을 때 무엇이 지켜주는지를 정하는 일이 먼저**라고 느꼈습니다.

- 매진 상태가 캐시에 남아 있으면 TTL 동안 이전 값으로 판단할 수 있습니다.
- 재요청에서 중복과 매진 중 어떤 응답이 먼저 나갈지도 달라질 수 있습니다.
- 그래서 최종 수량 판단은 DB의 조건부 UPDATE에 남겨뒀습니다.

만료 시점의 한계도 분명했습니다.
같은 키에 요청이 몰리는 순간 캐시가 만료되면 **1,278건처럼 여러 요청이 동시에 DB를 조회**하는 현상(캐시 스탬피드)이 나타납니다.

이번 단계에서는 이 현상을 막지 않고, 다음 단계에서 싱글 플라이트로 다루기로 했습니다.
한 번에 하나씩 바꾸고 측정하는 방식이 느리긴 해도, 나중에 무엇이 진짜 효과였는지 설명할 수 있는 가장 정직한 길이었습니다.

---

## 참고 링크

- 올리브영 테크블로그, 「올리브영 쿠폰 발급 개선 이야기」: https://www.oliveyoung.tech/2022-09-28/Oliveyoung-Coupon-Count-Moving-Redis/
- 올리브영 테크블로그, 「올영세일 선착순 쿠폰, 미발급 0%를 향한 여정」: https://oliveyoung.tech/2025-12-15/fcfs-coupon/
- 카카오페이 기술 블로그, 「분산 시스템에서 로컬 캐시 활용하기」: https://tech.kakaopay.com/post/local-caching-in-distributed-systems/
