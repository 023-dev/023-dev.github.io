---
visible: false
title: "쿠폰 발급보다 먼저, 쿠폰을 만드는 API부터 설계하기"
date: 2026-12-14 12:00:00
tags:
  - 북적북적
  - 쿠폰
  - API 설계
  - Spring
series: "북적북적 개발기"
---

## 1. 문제 상황: 단순한 CRUD API처럼 보이지만 돈이 걸려 있다

쿠폰 발급 로직을 다듬기 전에, 정작 발급 대상이 되는 쿠폰을 등록할 방법이 필요했습니다.

북적북적에서는 제한 수량 쿠폰의 초과 발급을 막는 작업을 먼저 했습니다.
그다음 단계로 운영자가 쿠폰 정보를 넣을 수 있는 생성 API가 있어야 발급·조회 흐름을 실제로 이어서 테스트할 수 있었습니다.

겉으로 보면 DB에 행 하나를 넣는 단순한 API처럼 보입니다.
하지만 쿠폰은 할인 금액·최소 주문 금액·총수량·유효 기간처럼 **돈과 수량이 걸린 값**을 한 번에 받습니다.

만약 음수 할인 금액이나 0 이하 총수량 같은 잘못된 값이 그대로 저장되면 어떻게 될까요?
발급 시점이 아니라 결제 시점에야 문제가 드러나, 운영 중에 큰 혼란으로 이어질 수 있습니다.

그래서 저는 이 API에서 **"무엇을 저장할까"보다 "어떤 값을 입구에서 걸러낼까"**를 먼저 정했습니다.

---

## 2. 접근 방법: 경로 분리와 계층 책임 나누기

![쿠폰 생성 API 계층과 입력 경계](./coupon-create-flow.png)

### [ 1) 사용자 API와 관리 API 경로 분리 ]

쿠폰 생성은 일반 사용자가 호출할 기능이 아닙니다.
그래서 사용자용 `/api/v1/coupons`와 분리해 **`POST /admin-api/v1/coupons`**로 두었습니다.

경로만 봐도 관리용이라는 점이 명확히 드러나고, 추후 권한 검사와 감사 로그를 URL 패턴 단위로 걸기도 쉬워집니다.
Swagger 문서에도 `/admin-api/**`를 포함해 프론트·운영 쪽에서 스펙을 바로 확인할 수 있게 했습니다.

### [ 2) 표준 계층 흐름과 DTO·Command 분리 ]

| 계층 | 역할 | 분리 이유 |
| --- | --- | --- |
| Controller (`api`) | HTTP 요청 수신, `@Valid` 검증 호출 | 웹 계층 계약에 집중 |
| CommandConverter | Request DTO → `CreateCouponCommand` 변환 | API 스펙 변경과 내부 로직 분리 |
| `CouponService` | UseCase 실행 순서 조율(Orchestration) | 도메인 규칙·트랜잭션 직접 소유 방지 |
| `CreateCouponUseCase` | 트랜잭션 경계, 도메인 생성 및 저장 | 단일 업무 흐름 책임 |

요청 DTO와 내부 Command를 분리하면 API 스펙이 바뀌어도 내부 로직이 함께 흔들리지 않습니다.
반대로 내부 정책이 바뀌어도 외부 계약을 안정적으로 유지할 수 있습니다.

---

## 3. 실제 구현: 입력 검증과 서버 관리 상태의 분리

### [ 1) Jakarta Validation으로 입구에서 값 걸러내기 ]

`bookjeok` 현재 요청 레코드(`src/main/java/com/book/core/coupon/api/request/CreateCouponRequest.java`)에는 이후 추가된 정률 쿠폰 최대 할인 금액 검증까지 함께 담겨 있습니다.

```java
public record CreateCouponRequest(
    @NotBlank @Size(max = 255) String name,
    @NotNull CouponType type,
    @NotNull @PositiveOrZero @Digits(integer = 36, fraction = 2) BigDecimal discount,
    @NotNull @Positive Long maxUseCount,
    @NotNull @PositiveOrZero @Digits(integer = 36, fraction = 2) BigDecimal minOrderAmount,
    @Positive @Digits(integer = 36, fraction = 2) BigDecimal maxDiscountAmount,
    @NotNull @Positive Integer totalQuantity,
    @NotNull LocalDateTime startsAt,
    @NotNull LocalDateTime expiredAt
) {}
```

각 필드에 적용한 검증 기준과 이유는 다음과 같습니다.

| 필드 | 검증 규칙 | 이유 |
| --- | --- | --- |
| `name` | `@NotBlank`, `@Size(max = 255)` | 빈 이름·컬럼 길이 초과 차단 |
| `discount`, `minOrderAmount` | `@PositiveOrZero`, `@Digits(36, 2)` | 음수 금액 및 과도한 소수 자릿수 차단 |
| `maxUseCount`, `totalQuantity` | `@Positive` | 0 이하의 무의미한 쿠폰 생성 차단 |
| `startsAt`, `expiredAt` | `@NotNull` | 유효 기간 누락 차단 |

금액에 `double` 대신 **`BigDecimal`**을 쓴 것도 같은 이유입니다.
할인 금액은 부동소수점 오차가 허용되지 않는 값이므로, 타입 단계에서부터 정확도를 지키는 편이 낫다고 판단했습니다.

### [ 2) 정책 값과 상태 값 분리하기 ]

새 쿠폰의 **`issuedQuantity`는 클라이언트가 보내는 값이 아니라 서버가 `0`으로 초기화**합니다.
발급 수량은 시스템이 관리하는 상태이지, 운영자가 입력하는 정책 값이 아니기 때문입니다.

`CreateCouponUseCase`에서는 도메인 객체를 생성해 저장한 뒤, Redis 재고 초기화 포트까지 함께 호출합니다. (`bookjeok`: `src/main/java/com/book/core/coupon/application/usecase/CreateCouponUseCase.java`)

```java
@Transactional
public CouponResult execute(final CreateCouponCommand command) {
    final Coupon coupon = new Coupon(command.name(), command.type(), command.discount(),
        command.maxUseCount(), command.minOrderAmount(), command.maxDiscountAmount(),
        command.expiredAt(), command.totalQuantity(), command.startsAt());
    final Coupon savedCoupon = couponRepository.save(coupon);

    couponStockPort.initialize(savedCoupon.id(), savedCoupon.totalQuantity());

    return CouponResult.from(savedCoupon);
}
```

이렇게 "사용자가 정하는 정책 값"과 "시스템이 관리하는 상태 값"을 나누면, 요청을 조작해 발급 수량을 미리 채워 넣는 실수를 구조적으로 막을 수 있습니다.

---

## 4. 결과와 한계: 솔직하게 남겨 둔 빈틈

이 작업으로 쿠폰 생성부터 발급·조회까지 이어지는 최소 흐름이 갖춰졌습니다.
PR #507로 머지됐고, 변경은 **14개 파일, 추가 136줄** 규모였습니다.

다만 당시 PR의 검증 범위와 한계는 솔직하게 적어 두고 싶습니다.

- **테스트 미실행**: 당시 PR에는 테스트와 빌드를 실행하지 않았고 `git diff --cached --check`만 통과했다고 기록돼 있습니다. 성과 수치는 미확인입니다.
- **인증 미적용**: 이번 범위에서는 생성 API를 인증 없이 호출할 수 있게 `permitAll`로 열어 두었습니다. 관리용 경로로 분리한 것만으로는 보안이 되지 않으므로, 실제 운영이라면 관리자 권한 검사와 감사 로그가 반드시 뒤따라야 합니다.
- **교차 필드 검증 미구현**: 필드 단위 애너테이션만으로는 "만료 시각이 시작 시각보다 앞선 경우" 같은 규칙을 잡지 못합니다. 이런 규칙은 도메인 객체 생성 시점에 검증하는 쪽이 맞다고 보고 다음 개선 과제로 남겼습니다.

---

## 5. 배운 점

작은 CRUD API라도 돈이 걸린 도메인에서는 **입력 경계 설계가 본체**라는 점을 배웠습니다.
검증 애너테이션 몇 줄을 붙이는 일이 아니라, **어떤 값을 누가 정하고 잘못된 값이 어디서 걸러지는지**를 먼저 정하는 일이었습니다.

그리고 한계(인증 없음, 테스트 미실행)를 PR에 그대로 적어 두는 것이, 나중에 그 한계를 갚을 때 가장 빠른 길이라는 것도 이번에 느꼈습니다.

---

## 참고 링크

- 올리브영 테크블로그, 「올리브영 쿠폰 발급 개선 이야기」: https://www.oliveyoung.tech/2022-09-28/Oliveyoung-Coupon-Count-Moving-Redis/
- 올리브영 테크블로그, 「Redis Pub/Sub을 활용한 쿠폰 발급 비동기 처리」: https://www.oliveyoung.tech/2023-08-07/async-process-of-coupon-issuance-using-redis/
- 토스 기술블로그, 「20년 레거시를 넘어 미래를 준비하는 시스템 만들기」: https://toss.tech/article/payments-legacy-1
