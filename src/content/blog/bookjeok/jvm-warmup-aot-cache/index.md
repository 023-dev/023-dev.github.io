---
visible: false
title: "AOT Cache만으로는 초반 지연을 못 줄였다: JVM 자체 HTTP 웜업과 레디니스 게이트 설계"
heroImage: "./thumbnail.png"
date: 2026-12-28 00:00:00
tags:
  - 북적북적
  - JVM
  - Warm-up
  - AOT Cache
  - Spring Boot
  - 성능
series: "북적북적 개발기"
---

## 1. 문제 상황: 앱이 뜨자마자 들어온 요청의 p95가 2.5초를 넘겼다

Java와 Spring Boot 기반 서비스를 운영하다 보면, 평소에는 10ms 안쪽으로 빠르게 응답하던 API가 **배포 직후 몇 초 동안만 유독 느려지는 현상**을 자주 마주합니다.

북적북적에서도 같은 문제를 확인했습니다.
로컬 Docker 환경(arm64, 앱 컨테이너 CPU 2코어·메모리 2GB, DB·Redis CPU 2코어 고정)에서 컨테이너가 Ready 상태가 되자마자 주요 조회 API 14종에 초당 200건의 부하를 흘려보냈습니다.

결과는 생각보다 훨씬 날카로웠습니다.
평상시 안정 구간(40~100초)에서는 p95가 **9.3ms** 수준인데, 부하를 받기 시작한 **처음 10초의 p95는 2,556ms**, **처음 1초의 p95는 3,072ms**까지 치솟았습니다.
전체 40초 구간에서도 200ms를 넘기거나 누락된 요청 비율이 **19.5%**(10회 합계 누락 160건)에 달했습니다.

### [ 왜 배포 직후에만 이렇게 느려질까? ]

이 현상은 흔히 **JVM 콜드 스타트(Cold Start)**라고 부릅니다.
카카오페이, 우아한형제들, 올리브영 같은 국내 기술블로그에서도 대규모 트래픽 서비스에서 공통으로 겪는 문제로 자주 다루는 지점입니다.

원인은 크게 세 가지가 겹쳐 나타납니다.

1. **지연 클래스 로딩(Lazy Class Loading)**: JVM은 기동 시점에 모든 클래스를 메모리에 올리지 않습니다. 실제 요청이 들어와 코드가 실행되는 순간에 Spring MVC, Jackson, JPA, QueryDSL 같은 라이브러리 클래스들이 요청 스레드 위에서 한꺼번에 로딩됩니다.
2. **JIT 컴파일(Just-In-Time Compilation) 미완료**: 메서드가 일정 횟수 이상 호출되기 전에는 인터프리터 모드로 동작합니다. 배포 직후 트래픽이 몰리면 요청 처리와 C1/C2 컴파일 스레드가 제한된 CPU를 동시에 나눠 쓰면서 지연이 길어집니다.
3. **인프라·프레임워크 첫 초기화 비용**: Tomcat 워커 스레드, `DispatcherServlet` 핸들러 매핑, Jackson 직렬화기, DB/Redis 커넥션 풀의 첫 사용 비용이 하필 첫 번째 실제 사용자 요청에 몰립니다.

카카오페이 기술블로그의 사례처럼 클래스 로딩과 초기화 때문에 스레드가 대기하다가 DB 커넥션을 오래 쥐고 있으면, 단순 지연을 넘어 커넥션 풀 고갈과 타임아웃으로 번지기도 합니다.

---

## 2. 첫 번째 가설: Java 25 AOT Cache만 붙이면 해결되지 않을까?

제가 처음 떠올린 카드는 **Java 25의 AOT Cache(JEP 483 / JEP 515)**였습니다.

AOT Cache는 애플리케이션을 한 번 실행해 학습(Training Run)시켜 두면, 클래스 로딩·링크 상태(JEP 483)와 메서드 프로파일 정보(JEP 515)를 캐시 파일(`.aot`)로 저장해 다음 기동 때 바로 재사용하는 기능입니다.
공식 문서에서도 시작 시간 단축과 웜업 시간 단축을 핵심 목적으로 내세우고 있었기 때문에, "코드 수정 없이 JVM 옵션만으로 콜드 스타트를 줄일 수 있지 않을까?"라는 기대가 컸습니다.

### [ 학습 대상 API는 어떻게 골랐을까? ]

AOT Cache를 공정하게 검증하려면 아무 API나 한두 개 호출하는 대신 실제 트래픽과 비슷한 비율로 학습해야 했습니다.
다만 당시 운영 백엔드 로그(`/ecs/prod-app-task`)는 보존 기간이 지나 조회할 수 없었고, 운영 ALB 지표에는 경로별 집계가 없었습니다.

그래서 대안으로 개발 서버 로그(`/ecs/dev-app-task`)의 24일치 `DispatcherServlet` 로그에서 부하 테스트로 추정되는 이틀을 제외한 **50,395건**의 호출 비율을 뽑아 참고했습니다.
(`/api/v1/reviews/count` 16.9%, `/cart` 10.4%, `/reviews` 9.8%, `/products/{id}` 8.2%, `/items` 6.7% 등)
물론 개발 서버 비율이지 운영 비율은 아니기 때문에, 이 한계를 기록해 두고 외부 API 호출이나 결제가 걸린 쓰기 API는 제외한 **조회 API 14종**으로 학습·측정 시나리오를 구성했습니다. (학습과 측정에 같은 ID는 쓰지 않았습니다.)

### [ 예상과 달랐던 10쌍 교차 측정 결과 ]

같은 압축 해제 JAR로 캐시 없음과 14개 API 학습 AOT Cache를 번갈아 10쌍(각 100초, 초당 200건) 측정해 보았습니다.

![AOT Cache 단독 비교 Grafana 대시보드 (10쌍 중앙값)](grafana-aot-only.png)

결과를 보고 솔직히 꽤 놀랐습니다.

| 지표 (10쌍 중앙값) | 캐시 없음 | AOT Cache 단독 | 비율 (있음 ÷ 없음) [95% CI] | 캐시가 빠른 쌍 |
| --- | ---: | ---: | ---: | ---: |
| **0~40초 p95 (주 지표)** | 1,669ms | 2,064ms | 1.22 [1.11, 1.34] | **0 / 10** |
| **0~40초 200ms 초과·누락** | 20.3% | 27.7% | 1.37 [1.19, 1.57] | **0 / 10** |
| **0~10초 p95** | 2,690ms | 3,394ms | 1.33 [1.04, 1.70] | 1 / 10 |
| **40~100초 p95** | 9.3ms | 8.9ms | 0.95 [0.82, 1.11] | 5 / 10 |
| **앱 시작 시간 (Ready)** | 13.5초 | **8.9초** | **0.66 [0.65, 0.68]** | **10 / 10** |

**AOT Cache는 앱 시작 시간(Ready)을 13.5초에서 8.9초로 10쌍 모두 확실하게 줄여 주었습니다.**
하지만 정작 제가 해결하고 싶었던 **Ready 직후 초반 지연(0~40초 p95)은 10쌍 모두 오히려 더 길어졌습니다.**

처음에는 GC 때문인가 싶어 GC 로그를 확인했지만, 처음 40초 GC pause 합계는 오히려 캐시가 있는 쪽이 더 짧았습니다(333ms vs 516ms).
저장된 프로파일 때문에 부하 초반에 JIT 컴파일이 한꺼번에 몰리면서 2코어 CPU를 요청 처리와 나눠 썼을 가능성을 추정해 볼 수는 있지만, JIT 컴파일 로그를 따로 남기지 않아 단정하지는 않았습니다.

분명한 사실은 하나였습니다.
**지금 조건에서 AOT Cache 단독 도입만으로는 배포 직후 초반 지연을 막을 수 없었습니다.**

---

## 3. 접근 전환: 자체 HTTP 웜업과 레디니스 게이트

여기서 시선을 바꿨습니다.
"JVM이 더 빨리 뜨게 하는 것"과 "실제 사용자 요청이 들어오기 전에 코드 경로를 미리 예열해 두는 것"은 서로 다른 문제였습니다.

### [ 세 기술블로그 사례 비교와 북적북적의 선택 ]

참고한 세 기술블로그는 각 팀의 환경에 맞춰 웜업을 조금씩 다르게 풀고 있었습니다.

| 사례 | 핵심 방식 | 트래픽 차단/제어 | 특징 |
| --- | --- | --- | --- |
| **카카오페이** | `ApplicationRunner`에서 주요 클래스·로직 사전 호출 | Kubernetes `startupProbe`와 연계 | 커넥션 점유로 인한 DB 타임아웃을 ms 단위로 해소 |
| **우아한형제들** | 기동 직후 캐시 적재·사전 요청 등 의도적 웜업 수행 | `WarmUpCompleteEvent` 발행 후 실 트래픽 유입 | 대규모 실험 플랫폼 오픈 직후 지연 방지 |
| **올리브영** | `@Repeatable` `@WarmUp` 어노테이션 + 리플렉션 + 병렬 실행 | `ApplicationReadyEvent` 기반 `AppStartupWarmupRunner` | 비즈니스 메서드 위에 선언적으로 웜업 대상 지정 |
| **북적북적 (이번 설계)** | `ApplicationRunner`에서 `127.0.0.1` **자체 HTTP GET** 병렬 호출 | Spring Boot 기본 `ReadinessStateHealthIndicator` (503 → 200) | **HTTP 계층 전체 예열 + 중복 프로브 지표 제거** |

올리브영처럼 `@WarmUp` 어노테이션과 리플렉션으로 서비스 메서드를 직접 호출하는 방식은 도메인 로직을 선언적으로 관리하기에 매우 깔끔합니다.
하지만 저는 이번 1차 구현에서 **애플리케이션 내부로 루프백(`127.0.0.1`) HTTP GET 요청을 직접 보내는 방식**을 선택했습니다.

이유는 두 가지입니다.

1. **실제 요청 경로 전체를 한 번에 예열할 수 있습니다.** 메서드를 직접 호출하면 Tomcat 스레드, 서블릿 필터, `DispatcherServlet`, JSON 직렬화(Jackson), 예외 처리기까지 이어지는 웹 계층은 예열되지 않습니다. 로컬 HTTP 호출은 이 전체 파이프라인을 그대로 통과합니다.
2. **Spring Boot 4.1.1의 기본 레디니스 생명주기를 그대로 쓸 수 있습니다.** Spring Boot는 내장 웹 서버가 열린 뒤 `ApplicationRunner`들이 모두 끝나야 비로소 `ApplicationReadyEvent`와 함께 `ReadinessState.ACCEPTING_TRAFFIC`을 발행합니다. 즉, `ApplicationRunner` 안에서 웜업을 수행하면 **별도 커스텀 `HealthIndicator`를 만들지 않아도 웜업 도중 `/actuator/health`와 `/actuator/health/readiness`가 자동으로 `503 OUT_OF_SERVICE`를 반환**합니다.

![기동 직후 자체 HTTP 웜업과 레디니스 게이트 동작 흐름](warmup-readiness-flow.png)

---

## 4. 실제 구현: 안전장치까지 챙긴 자체 HTTP 웜업 (PR #742)

웜업 코드를 넣을 때 가장 경계해야 할 점은 **"성능을 높이려다 오히려 서버 기동을 망가뜨리는 상황"**입니다.
특정 상품 데이터가 비어 있어 404가 나거나, 웜업 요청이 너무 오래 걸려 컨테이너 배포 자체가 타임아웃으로 실패하면 본말이 전도됩니다.

그래서 PR #742에서는 기능 자체보다 **안전장치와 검증 경계**를 먼저 단단하게 잡았습니다.

### [ 1) 기본값 꺼짐과 프로퍼티 검증 ]

먼저 `application.yaml`의 기본값은 꺼짐(`APP_WARMUP_ENABLED=false`)으로 두어, 코드가 병합되더라도 운영 헬스체크 분리 점검 전에는 자동으로 켜지지 않게 했습니다.
설정 클래스는 `record`와 `@DefaultValue`로 기본값을 한 곳에서만 관리하고, 잘못된 설정값이 들어오면 기동 초기에 바로 걸러내도록 검증을 넣었습니다. (`src/main/java/com/book/common/config/warmup/AppWarmupProperties.java`)

```java
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(AppWarmupProperties.class)
@ConditionalOnProperty(prefix = "app.warmup", name = "enabled", havingValue = "true")
@Import(AppWarmupRunner.class)
public class AppWarmupConfiguration {
}
```

```java
@ConfigurationProperties(prefix = "app.warmup")
public record AppWarmupProperties(
    @DefaultValue("2000") int totalRequests,
    @DefaultValue("10") int concurrency,
    @DefaultValue("15s") Duration maxDuration,
    @DefaultValue("2s") Duration requestTimeout,
    @DefaultValue({
        "/api/v1/categories",
        "/api/v1/items?limit=20",
        "/api/v1/items?sort=POPULARITY&limit=20",
        "/api/v1/coupons?ids=1",
        "/api/v1/reviews?targetType=PRODUCT&targetId=1&limit=20",
        "/api/v1/reviews/count?targetType=PRODUCT&targetId=1",
        "/api/v1/products/1"
    }) List<String> paths) {
    private static final Duration MIN_DURATION = Duration.ofMillis(1);

    public AppWarmupProperties {
        if (totalRequests < 1) {
            throw new IllegalArgumentException("app.warmup.total-requests must be at least 1.");
        }
        if (concurrency < 1) {
            throw new IllegalArgumentException("app.warmup.concurrency must be at least 1.");
        }
        if (maxDuration == null || maxDuration.compareTo(MIN_DURATION) < 0) {
            throw new IllegalArgumentException("app.warmup.max-duration must be at least 1ms.");
        }
        if (requestTimeout == null || requestTimeout.compareTo(MIN_DURATION) < 0) {
            throw new IllegalArgumentException("app.warmup.request-timeout must be at least 1ms.");
        }
        if (paths == null || paths.isEmpty()) {
            throw new IllegalArgumentException("app.warmup.paths must not be empty.");
        }
        paths = List.copyOf(paths);
        for (final String path : paths) {
            if (!path.startsWith("/") || path.startsWith("//")) {
                throw new IllegalArgumentException("app.warmup.paths entries must be relative paths starting with '/'.");
            }
        }
    }
}
```

특히 경로가 `/`로 시작하지 않거나 `//`로 시작하는 외부 URL 형태를 거부해, 웜업 요청이 의도치 않게 외부 호스트로 나가는 SSRF 가능성을 원천 차단했습니다.

### [ 2) Readiness가 열리기 전에 실행되는 `AppWarmupRunner` ]

핵심 실행기인 `AppWarmupRunner`는 `@Order(Ordered.LOWEST_PRECEDENCE)`로 등록해 다른 초기화 러너들이 모두 끝난 뒤 마지막으로 돕니다. (`src/main/java/com/book/common/config/warmup/AppWarmupRunner.java`)

```java
@Order(Ordered.LOWEST_PRECEDENCE)
@RequiredArgsConstructor
public class AppWarmupRunner implements ApplicationRunner {
    private static final Logger LOGGER = LoggerFactory.getLogger(AppWarmupRunner.class);

    private final AppWarmupProperties properties;
    private final Environment environment;

    @Override
    public void run(final ApplicationArguments args) {
        final Integer port = environment.getProperty("local.server.port", Integer.class);
        if (port == null || port <= 0) {
            LOGGER.info("[APP_WARMUP] 내장 HTTP 포트가 없어 웜업을 건너뜁니다.");
            return;
        }
        executeWarmup("http://127.0.0.1:" + port);
    }

    void executeWarmup(final String baseUrl) {
        final long startNanos = System.nanoTime();
        final long deadlineNanos = startNanos + properties.maxDuration().toNanos();
        final int workerCount = Math.min(properties.concurrency(), properties.totalRequests());

        final AtomicInteger issuedCount = new AtomicInteger(0);
        final AtomicInteger succeededCount = new AtomicInteger(0);
        final AtomicInteger failedCount = new AtomicInteger(0);
        final AtomicBoolean timedOut = new AtomicBoolean(false);

        final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(properties.requestTimeout())
            .followRedirects(HttpClient.Redirect.NEVER)
            .build();
        final RestClient restClient = buildRestClient(baseUrl, httpClient);

        final ExecutorService executor = Executors.newFixedThreadPool(workerCount);
        try {
            final Callable<Void> workerTask = () -> {
                executeWorkerLoop(restClient, deadlineNanos, issuedCount, succeededCount, failedCount, timedOut);
                return null;
            };
            final long remainingNanos = Math.max(1L, deadlineNanos - System.nanoTime());
            final List<Future<Void>> futures = executor.invokeAll(
                Collections.nCopies(workerCount, workerTask),
                remainingNanos,
                TimeUnit.NANOSECONDS);
            inspectWorkerResults(futures, timedOut);
        } catch (final InterruptedException exception) {
            Thread.currentThread().interrupt();
        } catch (final RuntimeException exception) {
            LOGGER.warn("[APP_WARMUP] 웜업 실행 중 예기치 않은 오류가 발생해 기동을 계속합니다. message={}", exception.getMessage());
        } finally {
            executor.shutdownNow();
            httpClient.shutdownNow();
            logSummary(succeededCount.get(), failedCount.get(), timedOut.get(), startNanos);
        }
    }
```

세부 구현에서 신경 쓴 부분은 다음과 같습니다.

- **응답 본문 메모리 미적재**: `response.getBody().transferTo(OutputStream.nullOutputStream())`로 응답을 스트림에서 바로 비워 불필요한 힙 할당을 줄였습니다.
- **리다이렉트 미추적**: `HttpClient.Redirect.NEVER`로 302 응답이 외부나 로그인 페이지로 튀는 일을 막았습니다.
- **이중 시간 상한**: 요청별 타임아웃(기본 2초)과 `ExecutorService.invokeAll` 전체 상한(기본 15초)을 함께 두고, 종료 시 `executor.shutdownNow()`와 `httpClient.shutdownNow()`로 잔류 작업을 정리합니다.
- **실패 격리**: 404·500 응답이나 연결 실패, 시간 초과가 발생해도 예외를 밖으로 던지지 않고 기동을 이어가며, 성공 요청이 0건일 때만 `WARN` 로그를 남깁니다.

### [ 3) 통합 테스트로 "웜업 중 503 → 완료 후 200" 직접 검증 ]

단위 테스트만으로는 실제 Spring Boot 기동 생명주기에서 레디니스 게이트가 진짜로 닫혀 있는지 장담할 수 없었습니다.
그래서 `AppWarmupIntegrationTest`에 `OncePerRequestFilter` 기반 관측 필터를 두고, **실제 웜업 요청이 들어오는 바로 그 순간** `/actuator/health`와 `/actuator/health/readiness`를 호출해 `503`이 내려오는지 확인했습니다. (`src/test/java/com/book/common/config/warmup/AppWarmupIntegrationTest.java`)

```java
@Test
void 웜업_요청_처리_중에는_503을_반환하고_완료_후_프로브_200과_웜업_성공_메트릭을_기록한다() {
    assertThat(probeObserverFilter.observedDuringWarmup()).isTrue();
    assertThat(probeObserverFilter.healthStatusDuringWarmup()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE.value());
    assertThat(probeObserverFilter.readinessStatusDuringWarmup()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE.value());

    final RestClient client = RestClient.builder().baseUrl("http://127.0.0.1:" + port).build();
    final ResponseEntity<String> healthResponse = client.get().uri("/actuator/health").retrieve().toEntity(String.class);
    final ResponseEntity<String> readinessResponse =
        client.get().uri("/actuator/health/readiness").retrieve().toEntity(String.class);

    assertThat(healthResponse.getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(readinessResponse.getStatusCode()).isEqualTo(HttpStatus.OK);
}
```

신규 단위 테스트 15건과 통합 테스트를 포함해 `./gradlew check`(단위 1,586건, 통합 261건, Spotless·JaCoCo·아키텍처 테스트 포함)가 모두 통과했습니다.

---

## 5. 측정 결과: 처음 10초 p95 99% 감소, AOT 병행 시 안정화 18% 단축

이제 가장 중요한 숫자입니다.
트래픽을 받기 전에 요청 2,000건을 미리 보내는 전략을 **웜업 없음**, **앱 웜업 단독**, **AOT Cache + 앱 웜업 병행** 세 조건으로 나누어 10회 교차 측정(예열 1회 폐기, 초당 200건, 40초)했습니다.

![JVM 자체 HTTP 웜업 · AOT Cache 교차 측정 요약 (10회 중앙값)](warmup-benchmark.png)

![앱 웜업 + AOT Cache 비교 Grafana 대시보드 (10회 중앙값)](grafana-app-warmup-aot.png)

| 지표 (10회 중앙값) | 적용 전 (웜업 없음) | 앱 웜업 (2,000건) | AOT Cache + 앱 웜업 | 적용 전 대비 (AOT+웜업) |
| --- | ---: | ---: | ---: | --- |
| **0~10초 p95 (주 지표)** | 2,556ms | **26.6ms** | **33.0ms** | **약 99% 감소** (10/10회) |
| **0~1초 p95** | 3,072ms | 40.8ms | 52.4ms | 약 98% 감소 (10/10회) |
| **0~40초 p95** | 1,553ms | 17.5ms | 20.1ms | 약 99% 감소 (10/10회) |
| **200ms 초과·누락 비율** | 19.5% | **0.0%** | **0.0%** | 누락 160 → 0건 |
| **부하 시작 → 응답 안정** | 9.5초 | **0초** | **0초** | 초반 지연 구간 제거 |
| **앱 시작 시간 (Ready)** | 13.5초 | 13.2초 | **8.7초** | **35% 단축** (10/10회) |
| **웜업 소요 시간** | 0초 | 8.8초 | 9.9초 | 트래픽 투입 시점 +5.0초 |
| **컨테이너 시작 → 응답 안정*** | 22.6초 | 22.1초 | **18.5초** | **18% 단축** (10/10회, 95% CI 0.777~0.860) |

\* 컨테이너 시작부터 초별 p95가 200ms 이하로 5초 연속 유지되기 시작한 시점까지(사후 계산).

결과가 아주 명확했습니다.

1. **초반 응답 지연은 앱 웜업이 확실하게 해결했습니다.** 0~10초 p95가 **2,556ms에서 26.6ms로 약 99%** 줄었고, 200ms 초과·누락 비율은 **19.5%에서 0.0%**(누락 160건 → 0건)로 떨어졌습니다.
2. **AOT Cache는 단독이 아니라 앱 웜업과 함께 썼을 때 제 역할을 했습니다.** 앱 웜업만 쓰면 웜업에 8.8초가 더 들어 준비 시간이 22.1초로 늘어나지만, AOT Cache로 Ready 시간을 13.2초에서 8.7초로 당겨 주면 **컨테이너 시작부터 응답이 안정되기까지의 총 시간도 22.6초에서 18.5초로 18% 단축**되었습니다.

### [ 이번 측정의 한계와 운영 활성화 전 남은 과제 ]

실험 결과를 그대로 운영 수치로 착각하지 않기 위해 한계도 분명하게 남겼습니다.

- **측정 경로 차이**: 위 Grafana 수치는 구현 전 외부 k6로 인증 API를 포함한 조회 14종에 2,000건을 보낸 사전 측정 결과입니다. PR #742의 기본 경로는 인증 없이 호출할 수 있는 공개 GET 7종이며, 필요한 경로는 `app.warmup.paths`로 확장할 수 있습니다.
- **환경 차이**: 로컬 Docker arm64(2 CPU · 2GB)에서 초당 200건으로 잰 값이므로, 운영 `x86_64`(t3.small) 환경의 실제 트래픽 패턴에서는 컨테이너 빌드 후 재측정이 필요합니다.
- **운영 활성화 전 체크리스트**: `APP_WARMUP_ENABLED=true`로 켜기 전에는 로드밸런서/컨테이너 헬스체크를 `/actuator/health/readiness`와 `/liveness`로 분리해야 하고, `RequestLoggingFilter`가 웜업 요청 2,000건을 일반 로그로 남기는 비용도 함께 점검해야 합니다. AOT Cache 이미지 빌드 파이프라인 역시 별도 단계로 분리해 두었습니다.

---

## 6. 마무리: "기술의 공식 목적"보다 "내 조건의 실측"

돌이켜보면 이번 작업에서 가장 크게 배운 점은 **공식 문서가 약속하는 효과라도 내 서비스의 부하 조건에서 직접 재봐야 한다**는 사실이었습니다.

Java 25 AOT Cache만 붙이면 콜드 스타트가 깔끔하게 끝날 거라고 생각했지만, 실제로 10쌍을 교차 측정해 보니 시작 시간은 줄어도 초반 응답 지연은 오히려 늘었습니다.
그 데이터를 본 덕분에 AOT Cache 단독 도입을 보류하고, 먼저 **트래픽을 막아둔 상태에서 자체 HTTP 웜업을 끝내는 구조**를 설계할 수 있었습니다.

그리고 나니 역설적으로 AOT Cache의 진짜 자리도 보였습니다.
단독으로 초반 지연을 해결하는 도구가 아니라, **앱 웜업이 붙으면서 늘어난 준비 시간을 앞단에서 4.5초 이상 회수해 주는 보완 카드**로 조합할 때 비로소 빛이 났습니다.

화려한 신기능을 바로 운영에 올리기보다, 가설을 숫자로 검증하고 기본값 꺼짐·시간 상한·실패 격리·통합 테스트까지 챙겨 안전하게 한 걸음씩 나아가는 감각을 다시 한번 체감한 작업이었습니다.

---

## 참고 링크

- [배포 직후 발생하는 응답 지연을 해결하기 위한 여정 (feat. JVM 웜업)](https://tech.kakaopay.com/post/jvm-warm-up/) — 카카오페이 기술블로그. Lazy Class Loading·JIT 컴파일로 인한 배포 직후 지연과 `ApplicationRunner` + `startupProbe` 연계 사례.
- [실험과 기능플래그를 위한 실험플랫폼 구축하기 (Warm-up 적용 사례)](https://techblog.woowahan.com/9935/) — 우아한형제들 기술블로그. 기동 직후 웜업 수행과 완료 이벤트 이후 실 트래픽 유입 제어 사례.
- [커스텀 어노테이션과 리플렉션으로 구현한 Spring Boot 웜업 로직 최적화](https://oliveyoung.tech/2024-10-30/application_warmup_algorithm/) — 올리브영 테크블로그. `@WarmUp` 어노테이션과 병렬 실행 기반의 재사용 가능한 웜업 구조.
- [JEP 483: Ahead-of-Time Class Loading & Linking](https://openjdk.org/jeps/483) / [JEP 515: Ahead-of-Time Method Profiling](https://openjdk.org/jeps/515) — OpenJDK AOT Cache 공식 명세.
