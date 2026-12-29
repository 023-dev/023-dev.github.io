---
visible: true
title: "중간에 죽어도 다른 서버가 이어받는 배치 만들기"
description: "수 시간 걸리는 외부 API 배치에서 커넥션에 묶인 락을 걷어내고, 강제 종료 뒤에도 당일 수집을 완주하도록 바꾼다."
heroImage: "./thumbnail.png"
date: 2026-12-24 08:33:06
tags:
  - ShedLock
  - Named Lock
  - 배치
  - MySQL
  - 분산락
---

서버가 한 대일 때는 하루 한 번 도는 `@Scheduled` 배치만큼 단순한 작업이 없다. 하지만 서버를 두 대 이상으로 늘리는 순간, 같은 시각에 두 서버가 동시에 배치를 실행하지 못하도록 분산 락을 고민하게 된다. 만약 수십 초 안에 끝나는 가벼운 집계 작업이라면 어떤 분산 락을 골라도 큰 문제가 생기지 않는다.

문제는 그 배치가 몇 분이 아니라 두세 시간씩 걸리는 작업일 때 시작된다. 신간 도서 등록 배치는 외부 도서 API(국립중앙도서관·정보나루)에서 최근 30일 후보를 모아 상세 정보를 조회하고 하나씩 등록한다. 일일 호출 한도 30,000건을 기준으로 환산하면 실행 시간이 2~3시간에 달한다.[^1]

이렇게 호흡이 긴 배치에서는 서로 반대 방향의 위험 두 가지가 동시에 고개를 든다. 배치를 돌리던 서버의 DB 연결이 잠시 흔들렸을 때 락이 풀려 버리면 다른 서버가 중복 실행에 뛰어들고, 반대로 만료 시간을 넉넉하게 6시간으로 잡아 두면 배포나 메모리 부족(`OOM`)으로 서버가 강제 종료(`kill -9`)됐을 때 그날 신간 수집이 통째로 증발한다. 두 위험을 동시에 피하려면 락을 무엇에 묶어 두어야 할까?

## 프로세스는 살아 있는데 풀려 버린 락

처음 중복 실행을 막기 위해 떠올렸던 도구는 별도 인프라 없이 바로 쓸 수 있는 MySQL Named Lock(`GET_LOCK`)이었다. 구현이 단순하고 짧은 작업에서는 꽤 믿음직하게 동작하지만, 다중 인스턴스 운영을 앞두고 장애 시나리오를 하나씩 따라가 보니 수 시간짜리 외부 API 배치와는 근본적으로 결이 맞지 않았다.

가장 먼저 걸리는 지점은 커넥션 점유다. MySQL의 Named Lock은 트랜잭션이 아니라 데이터베이스 세션(커넥션)에 귀속된다. 배치가 외부 도서 API에 HTTP 요청을 보내고 응답을 기다리는 두세 시간 동안에도, 락을 쥐고 있는 DB 커넥션 하나는 풀로 돌아가지 못한 채 계속 묶여 있어야 한다.

더 치명적인 약점은 그 연결이 끊어지는 순간에 드러난다. 만약 서버 프로세스 자체는 멀쩡히 살아 있는데 네트워크 순단이나 프록시 타임아웃, 유휴 연결 제한(`wait_timeout`), 혹은 장애가 난 주 DB 대신 예비 DB로 연결이 넘어가는 전환(페일오버)으로 해당 커넥션만 끊어지면 어떻게 될까? MySQL은 세션이 닫힌 것으로 판단하고 즉시 락을 해제한다. 정작 1번 서버의 배치 스레드는 자기 락이 풀린 줄도 모른 채 외부 API를 계속 호출하고 있는데, 락이 비었다고 판단한 2번 서버가 똑같은 배치를 새로 시작해 버리는 것이다.

> 작업의 수명과 데이터베이스 커넥션의 수명이 다를 때, 세션에 묶인 락은 언제든 조용히 풀릴 수 있다.

결국 장시간 배치에서 필요한 것은 '연결을 붙잡고 버티는 락'이 아니라, '언제까지 누가 선점했는지를 테이블에 적어 두고 커넥션은 즉시 놓아주는 임대(Lease) 방식의 락'이었다.

## 커넥션 대신 테이블의 시간으로 잠그기

세션 락을 걷어내기로 했을 때 선택지는 크게 세 갈래로 나뉘었다.

| 비교 항목 | Named Lock (`GET_LOCK`) | 비관적 락 (`SELECT ... FOR UPDATE`) | ShedLock (MySQL Lease) |
| --- | --- | --- | --- |
| **동작 원리** | 세션(커넥션)이 이름을 소유 | 트랜잭션 동안 데이터 행을 잠금 | 테이블에 만료 시각(`lock_until`)을 기록 |
| **자원 점유** | 배치 내내 DB 커넥션 1개 점유 | 배치 내내 트랜잭션과 커넥션 유지 | 획득·해제 순간에만 짧은 쿼리 실행 |
| **연결만 끊겼을 때** | 락이 조용히 풀려 중복 실행 위험 | 트랜잭션이 깨지며 실패 | 만료 시각 전까지 락 유지 |

먼저 `SELECT ... FOR UPDATE` 같은 비관적 락은 후보에서 바로 제외했다. 데이터 행 수준의 충돌은 이미 일일 호출 한도의 조건부 `UPDATE`와 도서 ISBN 고유 제약이 막아 주고 있었고, 무엇보다 몇 시간짜리 트랜잭션을 열어 두는 것은 Named Lock보다 더 나쁜 선택이었기 때문이다.

남은 고민은 ShedLock의 저장소로 Redis를 쓸지 MySQL을 쓸지였다. 둘 다 만료 시각을 기록하는 lease 방식이고, 하루 한 번 도는 배치에서는 인메모리 속도 차이도 아무런 의미가 없다. 판단을 가른 기준은 **락이 보호하려는 상태가 어디에 있는가**였다. 이 배치가 지켜야 하는 일일 API 호출 예산과 도서 데이터는 모두 MySQL에 있다. 여기에 Redis를 끼워 넣으면 장애 지점만 하나 더 늘어날 뿐 아니라, Redis 마스터-레플리카 페일오버 과정에서 이미 잡힌 락이 유실될 여지도 생긴다. 반대로 MySQL의 `shedlock` 테이블을 쓰면 인프라를 늘리지 않고도 누가 언제까지 락을 잡았는지 SQL 한 줄로 투명하게 확인할 수 있다.

ShedLock의 내부 동작은 생각보다 훨씬 담백하다. 락을 얻을 때까지 폴링하며 기다리지 않고, 스케줄 시점에 딱 한 번 `UPDATE shedlock SET lock_until = ?, locked_at = ?, locked_by = ? WHERE name = ? AND lock_until <= UTC_TIMESTAMP(3)`를 실행해 성공하면 배치를 돌리고 실패하면 조용히 건너뛴다. 이때 `usingDbTime()` 옵션을 켜 두면 각 애플리케이션 서버의 시계가 조금씩 어긋나 있더라도 항상 MySQL의 현재 시각을 단일 기준으로 삼는다. 락을 획득하고 해제하는 순간에만 아주 짧은 독립 트랜잭션(`REQUIRES_NEW`)을 쓰고 커넥션을 곧바로 풀에 반납하므로, 배치가 세 시간 동안 외부 API를 호출해도 DB 커넥션 풀에는 아무런 부담을 주지 않는다.

```java
@Configuration(proxyBeanMethods = false)
@EnableSchedulerLock(defaultLockAtMostFor = "PT10M")
public class SchedulerLockConfig {
    @Bean
    LockProvider lockProvider(final JdbcTemplate jdbc) {
        return new JdbcTemplateLockProvider(
            JdbcTemplateLockProvider.Configuration.builder()
                .withJdbcTemplate(jdbc)
                .usingDbTime()
                .build()
        );
    }
}
```

이 설정을 도입하면서 도메인 서비스(`NewBookImportService`) 안에 섞여 있던 락 획득 코드도 전부 걷어내고, 스케줄러 진입점의 `@SchedulerLock` 어노테이션으로 책임을 밀어냈다. 아울러 오후 4시에 돌던 기본 실행 시각도 새벽 3시로 옮겼다. 최대 6시간을 다 쓰더라도 자정을 넘기지 않게 만들어, 배치 도중 날짜가 바뀌면서 일일 API 호출 한도 집계가 꼬이는 경계 조건을 원천적으로 없애기 위해서였다.

ShedLock으로 갈아타면서 커넥션 점유와 조용한 락 해제 위험은 깔끔하게 사라졌다. 하지만 `lockAtMostFor`를 6시간으로 잡아 둔 이 구조에는 아직 해결되지 않은 반쪽짜리 문제가 남아 있었다.

## 6시간의 복구 공백을 어떻게 줄일까

임대(Lease) 기반 락에는 피할 수 없는 딜레마가 하나 있다. 만료 시간(`lockAtMostFor`)을 작업의 최대 예상 시간보다 길게 잡아야 정상 실행 도중 다른 서버가 끼어들지 못하지만, 정작 서버가 죽었을 때는 그 만료 시간이 고스란히 **복구 불능 시간**이 된다는 점이다.

새벽 3시 10분에 배치를 한창 돌리던 1번 서버가 배포나 `OOM`으로 강제 종료(`kill -9`)됐다고 가정해 보자. 프로세스가 즉시 사라졌으니 락 해제 쿼리는 실행되지 못하고, `shedlock` 테이블의 `lock_until`은 오전 9시로 남는다. 살아 있는 2번 서버는 오전 9시까지 락에 손도 대지 못한다. 더구나 스케줄이 하루 한 번(03:00)뿐이라면 그날 남은 신간 도서 수집은 다음 날 새벽까지 통째로 누락된다. 그렇다고 `lockAtMostFor`만 무작정 10분으로 줄이면, 두 시간 동안 정상 실행 중인 배치의 락이 10분 만에 풀려 두 서버가 동시에 도는 사고가 터진다.

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">서버 강제 종료(kill -9) 시 락 만료와 이어받기 흐름 비교</p>
    <p class="bv-subtitle">6시간 고정 락(AS-IS)과 10분 만료·5분 자동 연장 + 완료 기록 테이블(TO-BE)의 복구 동작</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 364" role="img" aria-label="AS-IS 6시간 고정 락에서는 1번 kill -9 발생 시 해제 SQL이 실행되지 않아 2번 오전 9시까지 락이 막히고 당일 수집이 누락되지만, TO-BE에서는 1번 연장 중단 후 최대 10분 뒤 락이 풀리고 2번 다음 30분 주기에 다른 서버가 완료 기록을 확인해 이어받아 완주하는 흐름 비교 다이어그램">
    <!-- Before: Bad case -->
    <rect x="16" y="12" width="728" height="126" rx="14" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <rect x="32" y="26" width="128" height="24" rx="12" fill="var(--bv-bad)" />
    <text x="96" y="42" text-anchor="middle" fill="#ffffff" font-size="11.5" font-weight="600">AS-IS · 6시간 고정 락</text>
    <text x="172" y="42" fill="var(--bv-bad-ink)" font-size="12.5" font-weight="500">서버가 죽어도 테이블엔 '오전 9시까지 잠금'이 그대로 남는다</text>

    <rect x="32" y="68" width="166" height="52" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="115" y="90" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">1번 서버 · 03:00 시작</text>
    <text x="115" y="108" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">오전 9시까지 미리 잠금</text>

    <line x1="204" y1="94" x2="250" y2="94" stroke="var(--bv-bad)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />

    <rect x="256" y="68" width="150" height="52" rx="10" fill="var(--bv-node)" stroke="var(--bv-bad-border)" />
    <circle cx="256" cy="68" r="11" fill="var(--bv-bad)" />
    <text x="256" y="72" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">1</text>
    <text x="331" y="90" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12.5" font-weight="600">kill -9 강제 종료</text>
    <text x="331" y="108" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">잠금 해제 쿼리 실행 못 함</text>

    <line x1="412" y1="94" x2="458" y2="94" stroke="var(--bv-bad)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />

    <rect x="464" y="68" width="262" height="52" rx="10" fill="var(--bv-node)" stroke="var(--bv-bad-border)" />
    <circle cx="464" cy="68" r="11" fill="var(--bv-bad)" />
    <text x="464" y="72" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">2</text>
    <text x="595" y="90" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12.5" font-weight="600">오전 9시까지 아무도 못 들어감</text>
    <text x="595" y="108" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">하루 1번 스케줄 → 그날 수집 통째로 누락</text>

    <!-- After: Good case -->
    <rect x="16" y="156" width="728" height="194" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <rect x="32" y="172" width="188" height="24" rx="12" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="126" y="188" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11.5" font-weight="600">TO-BE · 10분 만료 + 5분 연장</text>
    <text x="232" y="188" fill="var(--bv-muted)" font-size="12.5" font-weight="500">살아 있을 때만 연장하고, 죽으면 곧 풀려 다른 서버가 이어받는다</text>

    <!-- Row 1: Server 1 -->
    <rect x="32" y="212" width="180" height="52" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="122" y="234" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">1번 서버 · 정상 실행</text>
    <text x="122" y="252" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">5분마다 만료 시각 연장</text>

    <line x1="218" y1="238" x2="262" y2="238" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />

    <rect x="268" y="212" width="180" height="52" rx="10" fill="var(--bv-node)" stroke="var(--bv-bad-border)" />
    <circle cx="268" cy="212" r="11" fill="var(--bv-good)" />
    <text x="268" y="216" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">1</text>
    <text x="358" y="234" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">죽으면 연장 스레드도 중단</text>
    <text x="358" y="252" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">최대 10분 뒤 잠금이 저절로 풀림</text>

    <line x1="454" y1="238" x2="498" y2="238" stroke="var(--bv-good)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />

    <rect x="504" y="212" width="222" height="52" rx="10" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <circle cx="504" cy="212" r="11" fill="var(--bv-good)" />
    <text x="504" y="216" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">2</text>
    <text x="615" y="234" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12.5" font-weight="600">2번 서버 · 다음 30분 주기 진입</text>
    <text x="615" y="252" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11.5">완료 도장 없음 확인 → 남은 수집 완주</text>

    <!-- Bottom status line inside After -->
    <rect x="32" y="280" width="694" height="50" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="379" y="301" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">완주 후 완료 테이블에 오늘 날짜 기록</text>
    <text x="379" y="319" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">남은 03:00~06:30 주기는 완료 도장을 보고 외부 API 호출 없이 즉시 종료</text>
  </svg>
  <div class="bv-banner bv-banner--good">2대 서버 kill -9 실측 검증 · 종료 35초 뒤 2번 서버가 락을 획득해 80건 전량 완주 (중복 조회 1건)</div>
</figure>

이 모순을 풀려면 처음부터 긴 만료 시간을 주는 대신, **짧은 만료 시간을 주고 살아 있는 동안에만 주기적으로 연장**해야 한다. 기존 6시간 고정 락에서는 프로세스가 죽는 순간 해제 쿼리가 사라지면서(①) 오전 9시까지 다른 서버의 진입이 통째로 막혔다(②). 반면 바뀐 구조에서는 ShedLock의 `KeepAliveLockProvider`로 만료 시간을 **10분(`PT10M`)**으로 줄이고, 살아 있는 동안만 5분마다 만료 시각을 뒤로 밀어 준다. 만약 프로세스가 `kill -9`로 죽으면 연장 스레드도 함께 멈추므로 늦어도 10분 뒤에는 잠금이 저절로 풀리고(①), 다음 30분 주기에 깨어난 2번 서버가 남은 수집을 이어받아 완주한다(②). 10분이라는 값은 일시적인 GC 멈춤이나 짧은 DB 지연에는 흔들리지 않으면서도 30분 재시도 주기와 겹치지 않도록 1:3의 여유를 둔 시간이다.

```java
@Bean
LockProvider newBookLockProvider(
    final LockProvider baseLockProvider,
    final ScheduledExecutorService lockKeepAliveExecutor,
    final MeterRegistry registry
) {
    LockProvider keepAlive = new KeepAliveLockProvider(baseLockProvider, lockKeepAliveExecutor);
    return new ExtendFailureCountingLockProvider(keepAlive, registry);
}

@Scheduled(cron = "${app.new-book.collection-cron:0 0/30 3-6 * * *}", zone = "Asia/Seoul", scheduler = "newBookImportExecutor")
@SchedulerLock(
    name = LOCK_NAME,
    lockAtMostFor = "${app.new-book.lock-at-most-for:PT10M}",
    lockAtLeastFor = "${app.new-book.lock-at-least-for:PT1M}"
)
public void importNewBooks() {
    LockAssert.assertLocked();
    imports.importNewBooks(LocalDate.now(ZoneId.of("Asia/Seoul")));
}
```

락이 10분 만에 풀리게 만들었더라도 스케줄 자체가 하루 한 번뿐이라면 이어받을 기회가 없다. 그래서 스케줄을 새벽 03:00부터 06:30까지 **30분 간격으로 여러 번 진입**하도록 바꿨다. 그러자 곧바로 다음 질문이 따라왔다. 장애 없이 첫 시도에 수집이 끝난 날에도 30분마다 배치가 다시 돌면 외부 API 호출 예산을 헛되이 낭비하지 않을까?

## 끝난 날과 멈춘 날을 가르는 기준

재시도 주기를 열었으면 '오늘 할 일을 다 끝낸 상태'와 '하다가 죽어서 이어받아야 하는 상태'를 명확히 갈라 주어야 한다. 이를 위해 당일 수집 완료 여부를 기록하는 `new_book_import_completion` 테이블을 두었다. 배치가 정상적으로 모든 후보를 처리했거나 일일 호출 한도를 모두 소진했을 때만 이 테이블에 오늘 날짜를 적는다. 그 뒤에 찾아오는 30분 주기 스케줄들은 완료 기록을 확인하자마자 외부 API를 한 건도 부르지 않고 조용히 종료한다.

여기서 가장 세심하게 다듬어야 했던 부분은 **어떤 실패에서 완료 도장을 찍지 않고 다음 서버에 기회를 넘길 것인가**였다. 서버 강제 종료나 외부 API의 일시적인 호출 제한(`429`), 네트워크 타임아웃, 일시적인 DB 오류는 당연히 완료 기록을 남기지 않아야 30분 뒤 다른 서버가 이어받을 수 있다. 반면 API 인증키 자체가 만료되었거나 잘못 설정된 날에는 30분마다 재시도해 봤자 실패 로그와 경보만 쌓일 뿐이다.

까다로웠던 점은 연동 중인 두 공공 도서 API가 인증키 오류를 `401`이나 `403` 상태 코드가 아니라 **`HTTP 200` 응답 본문 안의 에러 코드**로 내려보낸다는 사실이었다. 문서만 믿고 추측할 수 없어 잘못된 인증키로 실제 API를 호출해 보았고, 국립중앙도서관은 `010`·`011` 코드를, 정보나루는 `authErr` 문자열을 본문에 담아 보낸다는 점을 직접 확인해 오류 분류기에 반영했다. 확실한 인증키 오류가 확인된 날에는 즉시 완료 처리와 함께 운영 경보를 남기고 당일 재시도를 멈춘다.

실제로 로컬에서 애플리케이션 서버 두 대를 띄워 놓고, 1번 서버가 후보 80건을 한창 수집하는 도중 `kill -9`로 프로세스를 강제 종료해 보았다.[^2] 1번 서버가 살아 있던 동안에는 자동 연장 덕분에 2번 서버가 진입을 건너뛰었지만, 1번 서버를 죽이자 만료 시간이 지난 뒤 **35초 만에 2번 서버가 락을 넘겨받아 남은 도서를 끝까지 등록**했다. 1번 서버가 미처 저장하지 못하고 죽었던 마지막 도서 1건만 상세 조회가 한 번 더 일어났을 뿐, 80건 전량이 누락 없이 채워졌고 이후 스케줄은 완료 기록을 보고 조용히 멈췄다.

물론 이 구조에도 의식하고 있어야 할 경계와 맞지 않는 경우가 분명히 있다. 먼저 ShedLock은 줄을 서서 내 차례를 기다리는 잠금이 아니라, 이미 누군가 잡고 있으면 즉시 포기하고 돌아가는 **스케줄러 전용 잠금**이다. 따라서 주문 결제나 재고 차감처럼 동시에 들어온 사용자 요청을 순서대로 모두 처리해 주어야 하는 온라인 API에는 절대 쓰면 안 된다. 또한 서버는 살아 있는데 DB 장애로 10분 동안 연장에 계속 실패하면 두 서버가 잠시 겹쳐 돌 수 있으므로, 반드시 ISBN 고유 제약 같은 DB 층의 멱등 방어선과 외부 HTTP 읽기 타임아웃이 한 쌍으로 묶여 있어야 안전하다.

## 마치며

돌이켜보면 분산 락을 고르는 일은 건물에 자물쇠를 다는 일과 비슷하다. 잠깐 자리를 비울 때 거는 걸쇠와 밤새 문을 지켜야 하는 전자 도어락은 구조부터 다를 수밖에 없다. 수 분 안에 끝나는 작업이라면 MySQL Named Lock도 단순하고 훌륭한 도구지만, 몇 시간씩 외부 네트워크를 기다리는 배치에서는 커넥션 점유와 조용한 락 해제가 언제든 중복 실행의 빌미가 된다.

정기 배치에 락을 걸 때는 도구의 유명세보다 세 가지 질문을 먼저 던져 보는 편이 훨씬 유익하다. 이 작업이 끝날 때까지 얼마나 걸리는가, 중간에 DB 연결만 잠깐 끊기면 어떤 일이 벌어지는가, 그리고 실행 중이던 프로세스가 예고 없이 사라졌을 때 누가 어떻게 남은 일을 이어받을 것인가.

커넥션과 락의 수명을 분리하고, 짧은 만료와 주기적 연장, 그리고 완료 기록으로 재시도의 경계를 닫아 두자 비로소 새벽 배포나 돌발 종료에도 마음 졸이지 않는 배치가 되었다. 결국 안정적인 배치란 한 번도 죽지 않는 프로세스를 바라는 것이 아니라, 언제 죽더라도 다음 주자가 자연스럽게 바통을 이어받을 수 있는 구조를 만드는 일에 가깝다.

[^1]: 후보 1건당 상세 조회·등록 평균 소요 시간 실측치 0.342초(로컬 일일 한도 500건 기준 174초)를 최근 30일 후보 19,508건에 대입하면 약 1시간 52분, 일일 한도 30,000건을 모두 소진할 경우 약 2시간 51분이 걸린다.
[^2]: 강제 종료 이어받기 실험은 실제 MySQL과 지연 시간을 모사한 외부 API 대역 서버에 애플리케이션 인스턴스 2대를 연결하고, 후보 80건·락 만료 30초·스케줄 주기 10초로 시간 축만 압축해 검증했다. 만료 시간을 다시 6시간으로 늘리거나 자동 연장을 끄면 같은 테스트가 즉시 실패한다.
