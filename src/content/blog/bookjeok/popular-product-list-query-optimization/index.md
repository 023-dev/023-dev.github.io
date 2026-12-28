---
visible: true
title: "11.37초에서 143.94ms까지: 261만 행 인기순 상품 목록 2단계 조회, 무중단 커버링 인덱스, 첫 페이지 캐시 설계기"
description: "261만 행 합성 데이터에서 전체 조인·정렬로 11.37초가 걸리던 인기순 상품 목록 조회를 스냅샷 2단계 조회(143.94ms), 무중단 다중 지표 커버링 인덱스 공존, 첫 페이지 Redis 캐시·세대 키 검증으로 단계별 개선한 기록입니다."
heroImage: "./thumbnail.png"
date: 2026-12-17 19:06:48
tags:
  - MySQL
  - 인덱스
  - 쿼리최적화
  - Redis
  - 캐시
---

상품 목록 첫 화면을 여는데 11초 넘게 걸린다면, 그 뒤에 아무리 좋은 추천이나 결제 경험이 있어도 사용자는 페이지를 닫고 떠납니다. 집계 비용을 줄이려고 미리 계산해 둔 인기순 스냅샷 테이블이 있었는데도, 261만 행 합성 데이터에서 인기순 첫 페이지는 매번 **11.37초**가 걸렸습니다.

이 글에서는 스냅샷 테이블이 있는데도 261만 행 전체 정렬(`filesort`)이 발생한 원인을 실행계획으로 짚고, **스냅샷 2단계 조회(143.94ms, -98.7%)**, **롤링 배포 중 구버전 쿼리를 깨뜨리지 않는 커버링 인덱스 공존**, **세대 키 기반 첫 페이지 Redis 캐시**까지 단계별로 개선한 과정을 정리합니다.

---

## 문제 상황과 측정 환경: 왜 261만 행을 매번 정렬했는가

상품 목록의 인기순 조회는 `products`, `books`, `product_popularity_snapshots`를 조인한 뒤 `COALESCE(s.sales_quantity, 0) DESC, p.id DESC`로 정렬했습니다. 주문·리뷰 집계를 매번 계산하지 않으려고 스냅샷 테이블을 두었지만(`ADR-0004`), 실제 조회 쿼리는 스냅샷 인덱스를 전혀 타지 못했습니다.

원인은 두 가지가 겹쳐 있었습니다.

1. **정렬식과 인덱스의 불일치**: `COALESCE(s.sales_quantity, 0)` 같은 가공식과 `p.id`가 섞여 있었고, V15에 있던 기존 인덱스는 `(sales_quantity DESC, review_count DESC, review_rate DESC, product_id DESC)`여서 당시의 2키 정렬(`sales_quantity DESC, product_id DESC`)과 맞지 않았습니다.
2. **조인 순서와 `LIMIT` 위치**: 실제 MySQL 실행계획을 확인해 보니 옵티마이저는 `books` 261만 행을 먼저 스캔한 뒤 `products`와 스냅샷을 조인하고, 전체 후보를 `filesort`한 다음에야 `LIMIT 21`을 잘랐습니다.

| 측정 항목 | 환경 및 조건 |
| --- | --- |
| DB 엔진 | 격리된 로컬 `mysql:8.4.8` (InnoDB buffer pool `512MiB`, 격리 수준 `REPEATABLE-READ`) |
| 호스트 | Colima VM 8 CPU / 10GB RAM (`performance/popularity/benchmark.py`) |
| 합성 데이터 | `products` / `books` / `product_popularity_snapshots` 각 **2,610,000행**, 큰 분류 261,000행, 작은 분류 26행 |
| 측정 방식 | 기본 페이지 20개 + 다음 페이지 확인용 1개(`LIMIT 21`), warm-up 1회 후 3회 실행 중앙값 (CLI/IPC 및 After 2회 SQL 모두 포함) |

---

## 단순 INNER JOIN 실패와 스냅샷 2단계 조회

### 새 인덱스 + 단순 INNER JOIN만으로는 해결되지 않았다

처음에는 `COALESCE`를 없애고 V22 마이그레이션으로 `(sales_quantity DESC, product_id DESC)` 인덱스를 맞춘 뒤 `INNER JOIN`으로 바꾸면 옵티마이저가 스냅샷부터 읽을 것으로 예상했습니다.

```sql
-- src/main/resources/db/migration/V22__align_product_popularity_order_index.sql (PR #207)
ALTER TABLE product_popularity_snapshots
    DROP INDEX idx_product_popularity_snapshots_order,
    ADD INDEX idx_product_popularity_snapshots_order (sales_quantity DESC, product_id DESC);
```

하지만 실제 측정 결과는 **첫 페이지 중앙값 11,871.42ms**였습니다(`performance/popularity/inner-join-attempt.json`). MySQL 옵티마이저가 여전히 `books` 261만 행부터 읽어 조인·정렬하는 계획을 유지했기 때문입니다. 단순히 `FROM` 절에 스냅샷을 먼저 적는다고 해서 옵티마이저가 랭킹 인덱스 순서로 읽는 것을 보장하지 않습니다.

### 랭킹 ID 21개만 먼저 뽑는 2단계 조회로 전환

실행계획을 확실히 바꾸기 위해 쿼리를 두 단계로 나눴습니다.

1. **1단계(랭킹 ID 제한)**: `product_popularity_snapshots`의 NOT NULL 컬럼으로 정렬·커서를 적용하고, 활성 상품·도서 및 출간일 조건은 scalar subquery로, 카테고리 조건은 `EXISTS`로 걸어 **상위 21개 ID와 지표만** 먼저 읽습니다.
2. **2단계(엔티티 hydration)**: 1단계 결과가 비어 있지 않을 때만 선택된 최대 21개 ID로 `product`·`book`·`inventory`를 `fetch join`하고, 1단계의 랭킹 순서대로 메모리에서 조립합니다.

```java
// src/main/java/com/book/core/product/infrastructure/persistence/repository/ProductQueryRepository.java
private List<ProductListItem> findByPopularity(
    final Long categoryId,
    final BooleanExpression publishedAtPredicate,
    final ProductListCursor cursor,
    final int limit
) {
    final var snapshot = new QProductPopularitySnapshot("productPopularitySnapshot");
    final var activeProductId = JPAExpressions.select(product.id).from(product).join(product.book, book)
        .where(product.id.eq(snapshot.productId), product.deletedAt.isNull(), book.deletedAt.isNull(), publishedAtPredicate);
    final var ranked =
        queryFactory.select(snapshot.productId, snapshot.salesQuantity, snapshot.reviewCount, snapshot.reviewRate).from(snapshot)
            .where(snapshot.productId.eq(activeProductId), popularityCursorPredicate(cursor, snapshot),
                categoryPredicate(categoryId, snapshot.productId))
            .orderBy(snapshot.salesQuantity.desc(), snapshot.reviewCount.desc(), snapshot.reviewRate.desc(), snapshot.productId.desc())
            .limit(limit).fetch();
    if (ranked.isEmpty()) {
        return List.of();
    }
    final var ids = ranked.stream().map(tuple -> tuple.get(snapshot.productId)).toList();
    final var products = queryFactory.selectFrom(product).join(product.book, book).fetchJoin().leftJoin(product.inventory).fetchJoin()
        .where(product.id.in(ids)).fetch().stream().collect(Collectors.toMap(item -> item.id(), Function.identity()));
    return ranked.stream().map(tuple -> new ProductListItem(products.get(tuple.get(snapshot.productId)),
        tuple.get(snapshot.salesQuantity), tuple.get(snapshot.reviewCount), tuple.get(snapshot.reviewRate))).toList();
}
```

### 261만 행 Before / After 실측 결과

동일한 합성 데이터 261만 행에서 5개 시나리오의 반환 ID와 순서 일치 assertion을 통과한 결과는 다음과 같습니다.

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">261만 행 인기순 목록 조회 응답 시간 Before / After</p>
    <p class="bv-subtitle">로컬 MySQL 8.4.8 (InnoDB buffer pool 512MiB) · 3회 실행 중앙값 (ms, 낮을수록 좋음)</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 278" role="img" aria-label="261만 행 인기순 상품 목록 조회에서 첫 페이지는 11,366ms에서 143.94ms로, 커서 다음 페이지는 11,881ms에서 140.43ms로, 출간일 범위는 7,295ms에서 129.07ms로 단축된 막대 비교 차트">
    <!-- Legend -->
    <rect x="520" y="8" width="12" height="12" rx="3" fill="var(--bv-muted)" opacity="0.4" />
    <text x="538" y="18" fill="var(--bv-muted)" font-size="12">Before (전체 조인·filesort)</text>
    <rect x="520" y="28" width="12" height="12" rx="3" fill="var(--bv-good)" />
    <text x="538" y="38" fill="var(--bv-muted)" font-size="12">After (스냅샷 2단계 조회)</text>

    <!-- Row 1: 첫 페이지 -->
    <text x="20" y="76" fill="var(--bv-ink)" font-size="13" font-weight="600">첫 페이지</text>
    <rect x="140" y="58" width="460" height="22" rx="6" fill="var(--bv-muted)" opacity="0.32" />
    <text x="610" y="74" fill="var(--bv-muted)" font-size="12.5" font-weight="600">11,366.03 ms</text>
    <rect x="140" y="86" width="10" height="22" rx="4" fill="var(--bv-good)" />
    <text x="160" y="102" fill="var(--bv-good-ink)" font-size="12.5" font-weight="700">143.94 ms (-98.7% · 약 79배 단축)</text>

    <!-- Divider -->
    <line x1="20" y1="124" x2="740" y2="124" stroke="var(--bv-grid)" stroke-width="1" />

    <!-- Row 2: 커서 다음 페이지 -->
    <text x="20" y="156" fill="var(--bv-ink)" font-size="13" font-weight="600">커서 다음 페이지</text>
    <rect x="140" y="138" width="480" height="22" rx="6" fill="var(--bv-muted)" opacity="0.32" />
    <text x="630" y="154" fill="var(--bv-muted)" font-size="12.5" font-weight="600">11,881.29 ms</text>
    <rect x="140" y="166" width="10" height="22" rx="4" fill="var(--bv-good)" />
    <text x="160" y="182" fill="var(--bv-good-ink)" font-size="12.5" font-weight="700">140.43 ms (-98.8% · 약 85배 단축)</text>

    <!-- Divider -->
    <line x1="20" y1="204" x2="740" y2="204" stroke="var(--bv-grid)" stroke-width="1" />

    <!-- Row 3: 출간일 범위 -->
    <text x="20" y="236" fill="var(--bv-ink)" font-size="13" font-weight="600">출간일 범위</text>
    <rect x="140" y="218" width="295" height="22" rx="6" fill="var(--bv-muted)" opacity="0.32" />
    <text x="445" y="234" fill="var(--bv-muted)" font-size="12.5" font-weight="600">7,295.59 ms</text>
    <rect x="140" y="246" width="10" height="22" rx="4" fill="var(--bv-good)" />
    <text x="160" y="262" fill="var(--bv-good-ink)" font-size="12.5" font-weight="700">129.07 ms (-98.2% · 약 57배 단축)</text>
  </svg>
  <div class="bv-banner bv-banner--good">EXPLAIN ANALYZE 순수 DB 랭킹 SQL · 첫 페이지 13,282ms → 0.363ms · 다음 페이지 13,765ms → 0.832ms</div>
</figure>

| 시나리오 | Before 중앙값 (ms) | After 중앙값 (ms) | 관찰 |
| --- | ---: | ---: | --- |
| 첫 페이지 | 11,366.03 | **143.94** | **약 79배(-98.7%) 단축**, 261만 행 `filesort` → 스냅샷 색인 21행 스캔 |
| 커서 다음 페이지 | 11,881.29 | **140.43** | **약 85배 단축**, 복합 색인 range scan |
| 큰 분류 (261,000개) | 1,494.37 | 1,522.82 | 개선 없음, 분류 후보 전체 정렬 유지 |
| 작은 분류 (26개) | 66.43 | 139.48 | 2회 CLI 호출 비용 포함 (DB 랭킹 실행 시간은 0.557ms → 0.397ms) |
| 출간일 범위 | 7,295.59 | **129.07** | **약 57배 단축** (상위 후보가 범위에 포함된 분포) |

`EXPLAIN ANALYZE` 기준 1단계 랭킹 SQL만의 순수 DB 실행 시간은 첫 페이지 **13,282ms → 0.363ms**, 커서 다음 페이지 **13,765ms → 0.832ms**로 줄었습니다.

---

## 남은 한계와 2차 해결: 4개 지표 복구와 무중단 커버링 인덱스

### 정렬 지표를 4개로 늘릴 때 기존 인덱스를 바로 지우면 생기는 문제

이후 인기순 정렬 기준을 원래 요구사항인 **판매 수량 → 활성 리뷰 수 → 활성 리뷰 평균 평점 → 상품 ID 내림차순** 4개 지표로 복구해야 했습니다. 이때 기존 2키 인덱스(`idx_product_popularity_snapshots_order`)를 `DROP`하고 4키 인덱스로 교체하면, 롤링 배포 중 아직 살아 있는 **구버전 앱 인스턴스의 2키 쿼리가 인덱스를 잃고 다시 풀 스캔으로 추락**할 위험이 있습니다.

### 기존 인덱스 유지 + 새 커버링 인덱스 공존

V79 마이그레이션에서는 기존 인덱스를 건드리지 않고 4키 커버링 인덱스만 별도 이름으로 추가했습니다. 구버전 인스턴스가 완전히 종료되고 롤백 기간이 지난 뒤에 기존 인덱스를 제거하는 2단계 배포 전략입니다.

```sql
-- src/main/resources/db/migration/V79__add_product_popularity_metrics_order_index.sql (PR #590)
ALTER TABLE product_popularity_snapshots
    ADD INDEX idx_product_popularity_snapshots_metrics_order (sales_quantity DESC, review_count DESC, review_rate DESC, product_id DESC);
```

커서 조건(`popularityCursorPredicate`)도 4개 키 순서에 맞춰 재구성했고, 배포 직후 구버전 2키 커서를 보내는 요청에는 `HTTP 400`을 반환해 잘못된 페이지 경계로 조용히 어긋나는 상황을 막았습니다.

261,000행 합성 데이터에서 두 인덱스가 공존하는 상태로 힌트 없이 `EXPLAIN ANALYZE`(1회 예열 후 5회 중앙값)를 측정한 결과, 구버전과 신버전 모두 각자의 인덱스를 정확히 선택했습니다.

| 랭킹 SQL (261,000행) | 구버전 중앙값 (ms) | 신버전 중앙값 (ms) | 실행계획 |
| --- | ---: | ---: | --- |
| 첫 페이지 | 0.123 | 0.117 | 구버전 기존 인덱스 21행 / 신버전 새 커버링 인덱스 21행 |
| 다음 페이지 | 0.261 | 0.568 | 구버전 기존 인덱스 41행 / 신버전 새 커버링 인덱스 범위 스캔 21행 |
| 큰 카테고리 (26,100개) | 139.0 | 148.0 | 양쪽 모두 카테고리 인덱스로 후보 축소 후 별도 정렬 |
| 작은 카테고리 (2개) | 0.0285 | 0.0276 | 양쪽 모두 카테고리 인덱스 우선 |

---

## 인기순 첫 페이지 Redis 캐시와 세대 키 검증

2단계 조회와 커버링 인덱스로 단건 DB 비용은 1ms 미만으로 낮췄지만, 상품 목록 기본 진입 화면인 **인기순 첫 페이지(`sort=POPULARITY`, `cursor=null`, 출간일 필터 없음)**는 트래픽이 가장 몰리는 구간입니다. 스냅샷은 매시간 갱신되는 데이터인데 요청마다 MySQL에 같은 첫 페이지를 묻고 있었습니다.

그래서 인기순 첫 페이지에 한해 Redis 캐시(`RedisProductPopularityListCache`)를 도입했습니다.

1. **캐시 범위와 키 설계**: `product-popularity-list:{product-popularity}:{all|categoryId}:{pageSize}` 키에 TTL 1시간으로 저장하고, DB 조회만 `TransactionTemplate`(readOnly) 안에서 실행하도록 트랜잭션 경계를 분리했습니다.
2. **프로세스 내 single flight (3초 제한)**: 캐시 미스 시 동일한 `(categoryId, pageSize, 세대)` 요청을 프로세스 내에서 합쳐 DB 조회를 1회만 수행합니다.
3. **세대 키(Generation Key) Lua 원자 검증**: 인기순 스냅샷 갱신(`refreshProductPopularitySnapshot`) 커밋 직후나 상품 비활성화 시 세대 키(`product-popularity-list-generation:{product-popularity}`)를 삭제합니다. `product-popularity-list-cache-lookup.lua`와 `product-popularity-list-cache-store.lua`가 세대 키 일치 여부를 원자적으로 검사해, **갱신 직전에 시작한 오래된 DB 조회 결과가 새 캐시를 덮어쓰는 경쟁 조건**을 차단했습니다.
4. **장애 격리**: Redis 오류나 손상된 JSON 역직렬화 실패 시 경고 로그만 남기고 DB 원본 조회로 자동 폴백합니다.

---

## 단계별 설계 선택 기준표

| 고민 지점 | 선택지 비교 | 최종 선택과 이유 |
| --- | --- | --- |
| 261만 행 정렬 제거 | 단순 `INNER JOIN` vs **스냅샷 2단계 조회** | 단순 조인은 옵티마이저가 `books`부터 스캔해 11.87s 유지. ID 21개만 먼저 제한하는 2단계 조회로 실행계획 고정 |
| 4키 인덱스 전환 | `DROP + ADD` 교체 vs **기존 인덱스 유지 + 신규 추가** | 롤링 배포 중 구버전 쿼리 성능 급락 방지를 위해 공존 후 후속 제거(#592) 선택 |
| 첫 페이지 캐시 정합성 | 단순 TTL 만료 vs **세대 키 + Lua 원자 검증** | 스냅샷 갱신·상품 비활성화 직전 조회가 새 캐시를 덮어쓰는 stale write를 원천 차단 |

---

## 측정 한계와 트레이드오프

- **합성 데이터와 로컬 환경의 한계**: 261만 행 벤치마크는 격리된 로컬 MySQL 8.4.8(`buffer pool 512MiB`)과 합성 분포에서 수행했습니다. 운영 환경의 실제 판매량·삭제·출간일 분포, HTTP 전체 응답 시간, 커넥션 풀 포화, 운영 DDL 메타데이터 락 시간은 측정 범위 밖입니다.
- **스냅샷 갱신 비용은 남아 있음**: 261만 행 전체 `DELETE + INSERT SELECT` 갱신은 주문·리뷰가 0건인 합성 환경에서도 약 **25초**(Before 25.53s / After 25.14s)가 걸렸습니다. 또한 갱신 이후 등록된 신규 상품은 다음 스냅샷 갱신 전까지 인기순에 노출되지 않는 정책적 트레이드오프를 수용했습니다(생성일순에는 즉시 노출).
- **큰 카테고리 필터의 `filesort` 잔존**: 큰 분류(261,000개) 조건에서는 1.5초 수준의 정렬 비용이 남습니다. 희소 분류에서 오히려 느려질 수 있어 강제 인덱스 힌트는 넣지 않았습니다.
- **옵티마이저 의존성**: 1단계 쿼리는 scalar subquery 기반 실행계획에 의존합니다. MySQL 업그레이드나 `subquery_to_derived` 같은 옵티마이저 플래그 변경 시 `EXPLAIN` 재검증이 필요합니다.

---

## 실무 적용 체크리스트

- [ ] `LIMIT`이 붙은 정렬 쿼리가 느릴 때, `EXPLAIN ANALYZE`로 `filesort` 이전의 실제 입력 행 수를 먼저 확인했는가?
- [ ] 정렬 컬럼에 `COALESCE`나 표현식을 감싸 인덱스를 무력화하고 있지 않은가?
- [ ] 정렬 기준과 인덱스를 변경할 때 롤링 배포 중 구버전 인스턴스가 탈 기존 인덱스를 유지했는가?
- [ ] 목록 캐시 무효화 시, 갱신 직전 시작된 DB 조회가 캐시를 덮어쓰지 않도록 세대 키나 버전 검증을 두었는가?

---

## 마치며

돌이켜보면 쿼리 최적화는 단순히 인덱스를 하나 더 붙이는 작업이 아닙니다. 스냅샷 테이블을 만들고 새 인덱스를 추가했는데도 `11.87초`가 그대로 나왔던 순간처럼, 옵티마이저가 실제로 어떤 순서로 데이터를 읽는지 확인하지 않으면 기대와 현실은 쉽게 어긋납니다.

목록 조회가 느려졌을 때 곧장 캐시부터 얹기 전에 "정렬 전에 몇 행을 읽고 있는가, 배포 도중 구버전 쿼리가 인덱스를 잃지 않는가, 캐시를 붙였을 때 오래된 조회가 새 데이터를 덮어쓰지 않는가"를 차례로 짚어 보면 불필요한 시행착오를 크게 줄일 수 있습니다. 2단계 조회로 바닥 성능을 잡고, 인덱스 공존으로 무중단 배포를 지키고, 세대 키 캐시로 핫 패스를 덜어내는 순서를 밟았기에 각 단계의 효과를 명확히 검증할 수 있었습니다.

결국 성능 개선도 한 번의 묘수보다 실행계획을 읽고 가설을 실험으로 확인하는 과정에서 감각이 쌓입니다. 대용량 목록 정렬과 캐시 정합성 사이에서 고민하는 분들께 이 기록이 작은 길잡이가 되길 바랍니다.

| 단계 | 핵심 문제 | 해결 전략 | 실측 결과 · 검증 | 관련 PR (머지일) |
| --- | --- | --- | --- | --- |
| 2단계 조회 + 정렬 인덱스 | `LIMIT 21` 전에 261만 행 조인 후 `filesort` (첫 페이지 11.37s) | 스냅샷에서 상위 21개 ID만 먼저 뽑고 두 번째 쿼리로 상품·도서 `fetch join` + V22 정렬 인덱스 | 첫 페이지 **11,366ms → 143.94ms (-98.7%)**, 다음 페이지 **11,881ms → 140.43ms** | #207 (2026-09-30) |
| 무중단 다중 지표 복구 | 4개 지표 정렬 복구 시 기존 인덱스 교체하면 배포 중 구버전 앱 쿼리 급락 | V79로 기존 2키 인덱스 유지 + 4키 커버링 인덱스 공존, 구버전 커서는 `400` 응답 | 261,000행 공존 검증: 구버전·신버전 모두 힌트 없이 각자 인덱스 사용 (21행 스캔) | #590 (2026-11-20) |
| 첫 페이지 Redis 캐시 | 인기순 첫 페이지(커서·출간일 없음) 반복 진입마다 DB 조회 발생 | Redis 캐시(TTL 1h) + 프로세스 내 single flight(3s) + 세대 키 Lua 원자 검증 | 단위·아키텍처·Testcontainers MySQL·Redis 통합 테스트 전체 통과 | #723 (2026-12-17) |
