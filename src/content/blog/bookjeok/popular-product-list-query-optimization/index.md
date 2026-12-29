---
visible: true
title: "미리 집계한 인기순 목록이 11초나 걸린 이유"
description: "261만 행 전체 정렬로 11.37초가 걸리던 인기순 첫 페이지를 2단계 조회와 무중단 인덱스 전환으로 143ms까지 줄였다."
heroImage: "./thumbnail.png"
date: 2026-12-17 19:06:48
tags:
  - MySQL
  - 인덱스
  - 쿼리최적화
  - Redis
  - 캐시
---

온라인 서점에 들어와 상품 목록 첫 화면을 여는데 11초 넘게 빈 화면만 돌고 있다면, 그 뒤에 아무리 정교한 추천이나 깔끔한 결제 흐름을 준비해 두었더라도 사용자는 이미 탭을 닫고 떠난다.

더 당혹스러웠던 점은 우리가 이 비용을 피하려고 이미 사전 조치를 해 둔 상태였다는 사실이다. 인기순 목록을 보여 줄 때마다 주문 테이블과 리뷰 테이블을 매번 실시간으로 집계하면 느려질 것이 뻔했기에, 판매량과 리뷰 지표를 미리 계산해 모아 두는 `product_popularity_snapshots` 테이블을 따로 만들어 두었다. 그런데 상품과 도서, 스냅샷을 261만 행 규모로 채워 넣고 인기순 첫 페이지(`LIMIT 21`)를 조회해 보니 매번 **11.37초**가 걸렸다.[^1]

집계는 이미 다 끝나 있었고 화면에 필요한 상품은 고작 스물한 개뿐이었다. 도대체 데이터베이스 안에서는 무슨 일이 벌어지고 있었던 걸까?

## 왜 261만 행을 매번 정렬했을까

실행 계획(`EXPLAIN ANALYZE`)을 열어 보자 원인은 두 겹으로 얽혀 있었다.

첫 번째는 정렬 식과 인덱스의 어긋남이었다. 당시 쿼리는 `products`, `books`, `product_popularity_snapshots` 세 테이블을 조인한 뒤 `COALESCE(s.sales_quantity, 0) DESC, p.id DESC`로 줄을 세우고 있었다. 정렬 기준 컬럼을 `COALESCE` 함수로 감싸 놓은 데다 보조 정렬 키도 스냅샷 테이블이 아닌 `products` 테이블의 `id`를 가리키고 있었으니, 스냅샷 테이블에 걸려 있던 복합 인덱스는 시작부터 무용지물이었다.

두 번째이자 훨씬 치명적인 문제는 **조인 순서와 `LIMIT`이 적용되는 시점**이었다. MySQL 옵티마이저는 스냅샷의 인기순 상위 행부터 읽는 대신 `books` 테이블 261만 행을 먼저 훑으며 `products`와 스냅샷을 차례로 조인했고, 살아남은 후보 전체를 인덱스 없이 임시 공간에서 다시 줄 세운(`filesort`) 뒤에야 맨 마지막에 21개를 잘라 내고 있었다.

> LIMIT이 빠른 쿼리를 만들어 주지는 않는다. 정렬하기 전에 몇 행을 읽고 있는지가 응답 시간을 결정한다.

원인이 보였으니 해결도 간단해 보였다. `COALESCE`를 걷어내고 정렬 기준과 똑같이 맞춘 `(sales_quantity DESC, product_id DESC)` 인덱스를 새로 건 뒤 `INNER JOIN`으로 바꾸면, 이제는 당연히 옵티마이저가 스냅샷 인덱스부터 스물한 개를 읽어 오지 않을까?

## FROM 절의 순서는 실행 순서가 아니다

기대를 안고 새 인덱스를 올린 뒤 똑같은 벤치마크를 다시 돌렸다. 결과는 첫 페이지 중앙값 **11,871ms**였다. 줄어들기는커녕 11초대 벽에서 한 발짝도 움직이지 않았다.

다시 실행 계획을 뜯어보니 MySQL 옵티마이저는 새 인덱스가 생겼는데도 여전히 `books` 테이블부터 읽어서 전체를 조인하고 정렬하는 계획을 고집하고 있었다. SQL의 `FROM` 절 맨 앞에 스냅샷 테이블을 적는다고 해서 비용 기반 옵티마이저가 그 테이블을 조인의 출발점(드라이빙 테이블)으로 삼아 준다는 보장은 없다. `products`와 `books`의 삭제 여부(`deleted_at IS NULL`)나 출간일 조건까지 한 쿼리에 얽혀 있으면, 옵티마이저는 통계에 따라 언제든 다른 테이블부터 스캔하는 길을 택한다.

옵티마이저의 변덕에 기대지 않고 실행 순서를 확실히 고정하기 위해, 하나의 큰 조인 쿼리를 역할이 뚜렷한 **2단계 조회**로 쪼갰다.

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">AS-IS 단일 조인 정렬과 TO-BE 2단계 분리 조회 구조 비교</p>
    <p class="bv-subtitle">261만 행을 다 합친 뒤 줄 세우던 쿼리를 '상위 21개 번호 확정'과 '상세 정보 조립' 두 단계로 나눕니다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 338" role="img" aria-label="AS-IS에서는 261만 행 세 테이블을 모두 조인하고 임시 공간에서 정렬한 뒤에야 21개를 잘라 11.37초가 걸렸으나, TO-BE에서는 1단계로 스냅샷 정렬 인덱스에서 상위 21개 ID만 뽑고 2단계로 해당 21건만 상세 조회해 143.94ms로 단축된 구조 비교">
    <!-- AS-IS Card -->
    <rect x="16" y="12" width="352" height="314" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <rect x="32" y="28" width="58" height="22" rx="6" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <text x="61" y="43" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="11" font-weight="700">AS-IS</text>
    <text x="100" y="44" fill="var(--bv-ink)" font-size="13" font-weight="700">세 테이블을 한 번에 합쳐 정렬</text>

    <rect x="36" y="70" width="312" height="76" rx="10" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <circle cx="36" cy="70" r="11" fill="var(--bv-bad)" />
    <text x="36" y="74" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">1</text>
    <text x="192" y="97" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12.5" font-weight="700">books · products 261만 행부터 전체 조인</text>
    <text x="192" y="118" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">옵티마이저가 정렬 인덱스를 출발점으로 쓰지 않는다</text>
    <text x="192" y="135" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">화면엔 21개만 필요한데 수백만 행을 다 끌어온다</text>

    <line x1="192" y1="150" x2="192" y2="172" stroke="var(--bv-bad)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" />

    <rect x="36" y="176" width="312" height="76" rx="10" fill="var(--bv-node)" stroke="var(--bv-bad-border)" />
    <circle cx="36" cy="176" r="11" fill="var(--bv-bad)" />
    <text x="36" y="180" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">2</text>
    <text x="192" y="203" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12.5" font-weight="700">임시 공간 전체 줄 세우기 후 LIMIT 21</text>
    <text x="192" y="224" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">끝까지 다 정렬한 뒤에야 맨 앞 21개를 자른다</text>
    <text x="192" y="241" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="10.5">순수 랭킹 SQL 실행 13,282ms</text>

    <text x="36" y="302" fill="var(--bv-bad-ink)" font-size="24" font-weight="700">11.37초</text>
    <text x="138" y="300" fill="var(--bv-muted)" font-size="12">첫 페이지 중앙값</text>

    <!-- TO-BE Card -->
    <rect x="392" y="12" width="352" height="314" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <rect x="408" y="28" width="62" height="22" rx="6" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="439" y="43" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11" font-weight="700">TO-BE</text>
    <text x="480" y="44" fill="var(--bv-ink)" font-size="13" font-weight="700">역할을 쪼갠 2단계 조회</text>

    <rect x="412" y="70" width="312" height="76" rx="10" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <circle cx="412" cy="70" r="11" fill="var(--bv-good)" />
    <text x="412" y="74" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">1</text>
    <text x="568" y="97" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12.5" font-weight="700">스냅샷 정렬 인덱스에서 21개 번호만 확정</text>
    <text x="568" y="118" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">이미 줄 서 있는 인덱스를 위에서부터 차례로 읽는다</text>
    <text x="568" y="135" text-anchor="middle" fill="var(--bv-good-ink)" font-size="10.5">21개가 채워지면 즉시 멈춤 (순수 SQL 0.363ms)</text>

    <line x1="568" y1="150" x2="568" y2="172" stroke="var(--bv-good)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" />

    <rect x="412" y="176" width="312" height="76" rx="10" fill="var(--bv-node)" stroke="var(--bv-good-border)" />
    <circle cx="412" cy="176" r="11" fill="var(--bv-good)" />
    <text x="412" y="180" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">2</text>
    <text x="568" y="203" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="700">확정된 21개 ID로만 상품·도서·재고 조회</text>
    <text x="568" y="224" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">기본키(IN 21건)로 딱 필요한 상세 정보만 가져온다</text>
    <text x="568" y="241" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">메모리에서 원래 인기순으로 조립</text>

    <text x="412" y="302" fill="var(--bv-good-ink)" font-size="24" font-weight="700">143.94ms</text>
    <text x="542" y="300" fill="var(--bv-good-ink)" font-size="12" font-weight="600">약 79배 단축 (-98.7%)</text>
  </svg>
</figure>

왼쪽 기존 구조에서는 옵티마이저가 261만 행 전체를 먼저 합쳐 놓고(①), 임시 공간에서 끝까지 줄을 세운 뒤에야 스물한 개를 잘라 냈다(②). 반면 오른쪽 바뀐 구조에서는 첫 번째 쿼리가 오직 `product_popularity_snapshots`만을 주 무대로 삼는다(①). 이미 인기순으로 정렬된 인덱스를 위에서부터 타고 내려가며 조건을 통과하는 **상위 21개의 상품 ID와 인기 지표**만 뽑고 그 자리에서 즉시 멈춘다. 그다음 두 번째 쿼리는 확정된 최대 21개의 ID(`WHERE product.id IN (...)`)로만 상품·도서·재고 엔티티를 한 번에 가져와 메모리에서 원래 순서대로 조립한다(②).

```java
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

쿼리를 둘로 나누자 261만 행 `filesort`가 스냅샷 인덱스 21행 스캔으로 바뀌면서 첫 페이지 응답 시간(CLI·IPC 왕복 포함)은 **11,366ms에서 143.94ms(-98.7%)**로, 커서 다음 페이지는 **11,881ms에서 140.43ms**로 떨어졌다. `EXPLAIN ANALYZE`로 측정한 1단계 랭킹 SQL 자체의 순수 DB 실행 시간은 **13,282ms에서 0.363ms**가 되었다.

물론 모든 조건이 마법처럼 빨라진 것은 아니다. 상품 26만 개가 몰려 있는 대형 카테고리로 필터링할 때는 옵티마이저가 카테고리 인덱스로 후보를 먼저 줄인 뒤 정렬을 택해 여전히 1.5초가량 걸렸다. 여기서 스냅샷 정렬 인덱스를 타도록 강제 인덱스 힌트(`FORCE INDEX`)를 걸어 버릴 수도 있었지만 일부러 넣지 않았다. 상품이 26개뿐인 희소 카테고리에서까지 인기순 인덱스를 억지로 타게 만들면 26행만 읽으면 끝날 쿼리가 수백만 행을 거꾸로 훑는 역효과가 나기 때문이다. 또한 전체 결과 건수(`COUNT(*)`)를 매번 함께 계산해야 하는 페이지 번호 방식이나, 도서 제목 키워드 검색처럼 대부분의 행이 걸러지는 조건에서는 1단계에서 상위 21개만 먼저 자를 수 없으므로 이 2단계 조회 패턴이 맞지 않는다.

바닥 성능은 이제 잡혔다. 그런데 얼마 뒤 인기순 정렬 기준을 판매량·상품 ID 2개에서 리뷰 수와 평점까지 포함한 4개 지표로 확장해야 했을 때, 무심코 지나치기 쉬운 배포 경계의 함정이 나타났다.

## 구버전 서버의 인덱스를 빼앗지 않기

인기순의 원래 요구사항은 `판매 수량 → 활성 리뷰 수 → 평균 평점 → 상품 ID` 내림차순이었다. 인덱스를 2개 컬럼에서 4개 컬럼으로 바꾸는 가장 흔한 방법은 마이그레이션 파일 하나에 `DROP INDEX`와 `ADD INDEX`를 나란히 적는 것이다.

하지만 무중단 롤링 배포 환경에서 이 순서는 곧장 장애로 이어진다. 데이터베이스 마이그레이션은 새 애플리케이션 컨테이너들이 다 뜨기 전에 먼저 실행된다. 만약 기존 2키 인덱스를 지우는 순간 아직 트래픽을 받고 있는 **구버전 애플리케이션 인스턴스**가 2키 정렬 쿼리를 날리면 어떻게 될까? 방금까지 타던 인덱스가 사라졌으니 롤링 배포가 끝날 때까지 다시 261만 행 풀스캔으로 추락하고 만다.

이를 피하기 위해 기존 인덱스는 그대로 살려 둔 채, 테이블 본체를 다시 열어 보지 않고 인덱스만으로 필요한 4개 지표를 모두 읽을 수 있는 **새 커버링 인덱스**를 별도 이름으로 먼저 추가했다.

```sql
ALTER TABLE product_popularity_snapshots
    ADD INDEX idx_product_popularity_snapshots_metrics_order (
        sales_quantity DESC,
        review_count DESC,
        review_rate DESC,
        product_id DESC
    );
```

두 인덱스가 나란히 공존하는 상태에서 실험해 보니, 별도의 힌트 없이도 구버전 쿼리는 기존 2키 인덱스를, 신버전 쿼리는 새 4키 커버링 인덱스를 각각 정확히 찾아 0.1ms대로 실행됐다. 구버전 인스턴스가 모두 내려가고 롤백 가능 기간이 지난 뒤에야 비로소 옛 인덱스를 걷어냈다. 아울러 배포가 교체되는 찰나에 클라이언트가 구버전 2키 커서를 들고 다음 페이지를 요청하면 어긋난 결과를 조용히 내려주는 대신 `HTTP 400`으로 명확히 거절해 처음부터 다시 조회하도록 경계를 닫았다.

## 낡은 조회가 새 캐시를 덮어쓸 때

단건 랭킹 쿼리가 1ms 미만으로 줄어들었더라도, 서점의 대문 격인 **인기순 첫 페이지**(커서 없음, 출간일 필터 없음)는 가장 많은 사용자가 똑같은 결과를 반복해서 조회하는 핫 패스다. 더구나 인기순 스냅샷 자체가 한 시간 주기로 갱신되는 데이터인데 요청마다 매번 MySQL을 두드릴 이유가 없었다. 그래서 이 첫 페이지 구간에 TTL 1시간짜리 Redis 캐시를 얹고, 캐시가 비었을 때 같은 순간 몰리는 요청은 프로세스 안에서 3초간 하나로 합쳐(Single-Flight) DB 조회가 한 번만 나가도록 다듬었다.

여기서 끝내지 않고 한 겹 더 막아야 했던 문제는 **캐시 무효화와 느린 조회가 엇갈리는 경쟁 조건**이었다.

1. 스냅샷 갱신 직전, 캐시가 비어 있던 틈에 요청 A가 DB에서 구버전 랭킹을 읽는다.
2. 바로 다음 순간 스냅샷 갱신 배치가 새 데이터를 커밋하고 Redis 캐시를 지운다.
3. 잠시 스레드 스케줄링이 밀렸던 요청 A가 뒤늦게 깨어나 방금 읽었던 **구버전 랭킹을 Redis에 다시 써 버린다**.

이 역전을 막기 위해 캐시 본체 옆에 **세대 키(Generation Key)**를 두고, 조회와 저장을 Lua 스크립트로 원자적으로 묶었다. 요청 A는 DB를 읽기 전에 현재 세대 값을 먼저 확인하고, DB 조회를 마친 뒤 캐시에 저장할 때 Lua 스크립트 안에서 세대 키가 여전히 같은 값인지 대조한다. 그사이 스냅샷이 갱신되었거나 관리자가 상품을 비활성화해 세대 키가 지워졌다면, 요청 A가 들고 온 낡은 결과는 캐시에 저장되지 않고 버려진다. 만약 Redis 자체가 응답하지 않거나 직렬화 데이터가 깨져 있더라도 경고 로그만 남기고 곧장 0.3ms짜리 2단계 DB 조회로 폴백하므로 서비스는 멈추지 않는다.[^2]

## 마치며

돌이켜보면 쿼리 최적화는 단순히 느린 컬럼 위에 인덱스 하나를 더 얹는 요령이 아니다. 스냅샷 테이블을 미리 만들어 두고 새 인덱스까지 추가했는데도 `11.87초`가 그대로 찍혔던 순간처럼, 옵티마이저가 실제로 어느 테이블부터 몇 행을 읽고 있는지 실행 계획을 직접 열어 보지 않으면 우리의 직관은 아주 쉽게 빗나간다.

목록 조회가 느려졌을 때 성급하게 캐시부터 앞단에 세우기 전에 차례대로 던져 볼 질문이 있다. 정렬이 일어나기 전에 실제로 몇 행이 끌려 올라오고 있는가, 인덱스를 바꿀 때 배포 도중 살아 있는 구버전 서버의 발밑을 무너뜨리지는 않는가, 그리고 캐시를 얹었을 때 갱신 직전에 출발한 낡은 조회가 새 캐시를 덮어쓰지는 않는가.

2단계 조회로 데이터베이스의 바닥 체력을 먼저 다지고, 인덱스 공존으로 배포 경계를 안전하게 건넌 뒤에야 비로소 캐시는 장애를 가리는 임시방편이 아니라 진짜 가속기가 된다. 대용량 목록 정렬과 캐시 정합성 사이에서 고민할 때 이 순서가 작은 이정표가 되길 바란다.

[^1]: 벤치마크는 Colima VM(8 CPU, 10GB RAM) 위의 격리된 `mysql:8.4.8`(InnoDB buffer pool `512MiB`, `REPEATABLE-READ`)에 `products`, `books`, `product_popularity_snapshots` 각 2,610,000행(대형 분류 261,000행, 희소 분류 26행)을 적재하고 예열 1회 후 3회 실행 중앙값으로 측정했다.
[^2]: 물론 스냅샷 구조 자체의 정책적 트레이드오프는 남는다. 전체 스냅샷을 갈아끼우는 배치 자체는 261만 행 기준 약 25초가 걸리며, 갱신 직후 새로 등록된 도서는 최신순 목록에는 즉시 보이지만 인기순 목록에는 다음 주기 갱신 때부터 합류한다.
