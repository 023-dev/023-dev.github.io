---
visible: true
title: "장시간 배치에서 Named Lock을 ShedLock으로 교체하고 서버 강제 종료 이어받기까지"
description: "수 시간 걸리는 신간 도서 등록 배치에서 MySQL Named Lock의 커넥션 점유·조용한 락 해제 위험을 ShedLock(MySQL lease)으로 해결하고, KeepAliveLockProvider와 완료 기록 테이블로 kill -9 장애 시 같은 날 다른 서버가 이어받도록 개선한 기록입니다."
heroImage: "./thumbnail.png"
date: 2026-12-24 08:33:06
tags:
  - 북적북적
  - ShedLock
  - Named Lock
  - 배치
  - MySQL
  - 분산락
series: "북적북적 개발기"
---

다중 서버 환경에서 하루 1회 실행되는 신간 도서 등록 배치의 중복 실행을 막기 위해 처음 도입했던 **MySQL Named Lock(`GET_LOCK`)을 ShedLock(MySQL lease)으로 교체**했습니다. 이어 실행 중 서버가 강제 종료(`kill -9`)되면 락이 6시간 남아 당일 수집이 통째로 빠지던 한계를 **`KeepAliveLockProvider`(10분 만료·5분 자동 연장) + 완료 기록 테이블 + 30분 재시도**로 보완해, 실제 2대 서버 강제 종료 실험에서 35초 뒤 다른 서버가 80건을 이어받아 완주하는 것을 검증했습니다.

| 단계 | 핵심 문제 | 해결 전략 | 검증 결과 | 관련 PR (머지일) |
| --- | --- | --- | --- | --- |
| 1. 초기 도입 | 다중 서버에서 신간 배치 중복 실행 방지 필요 | MySQL Named Lock(`GET_LOCK`) + 일일 호출 예산(V77) | 단위 1,296건·통합 232건·격리 MySQL 5건 통과 | #579 (2026-11-12) |
| 2. ShedLock 교체 | 몇 시간 배치 중 DB 커넥션이 끊기면 Named Lock이 조용히 해제됨 | ShedLock 7.11.0(`usingDbTime()`), V82 `shedlock` 테이블, 실행 시각 03:00 | 로컬 2대 2분 간격 4회 모두 단일 실행, 단위 1,362건·통합 241건 통과 | #611 (2026-12-02) |
| 3. 강제 종료 이어받기 | 서버 종료 시 6시간 락 잔류로 당일 수집 누락 | `KeepAliveLockProvider`(`PT10M`, 5분 연장), V92 완료 기록, 03:00~06:30 30분 재시도 | 2대 서버 `kill -9` 실험: 35초 뒤 이어받아 80건 완주(중복 조회 1건) | #732 (2026-12-24) |

---

## 1. 문제 상황: 몇 시간짜리 배치에 MySQL Named Lock이 위험했던 이유

신간 도서 등록 배치는 외부 도서 API(국립중앙도서관·정보나루)에서 최근 30일 후보를 수집해 상세 조회와 등록을 순차 처리합니다. 일일 호출 한도 30,000건을 기준으로 보면 **실행 시간이 2~3시간에 달하는 장시간 배치**입니다(실측 기준 후보 건당 평균 0.342초, 19,508건 환산 약 1시간 52분).

초기(PR #579)에는 MySQL Named Lock(`GET_LOCK`)으로 중복 실행을 막았습니다. 하지만 서버 2대 이상 운영을 앞두고 다시 점검해 보니, Named Lock은 장시간 배치에 치명적인 약점이 있었습니다.

- **배치 내내 DB 커넥션 1개를 점유합니다**: Named Lock은 세션(연결)에 귀속되므로, 외부 API 호출이 몇 시간 이어지는 동안에도 해당 DB 커넥션을 반환할 수 없습니다.
- **연결이 끊기면 락이 조용히 풀립니다**: 배치를 돌리는 서버 프로세스는 살아 있는데 프록시 타임아웃·`wait_timeout`·네트워크 순단·failover로 DB 연결만 끊어지면, MySQL이 즉시 락을 해제해 **다른 서버가 같은 배치를 동시에 시작**할 수 있습니다.

---

## 2. 락 방식 비교와 ShedLock(MySQL) 선택 근거 (PR #611)

보호 대상(데이터 행인지, 작업 실행인지), 점유 시간, 커넥션 유지 여부, 장애 시 동작을 기준으로 세 방식을 비교했습니다.

| 비교 항목 | Named Lock (`GET_LOCK`) | 비관적 락 (`SELECT ... FOR UPDATE`) | ShedLock (MySQL Lease) |
| --- | --- | --- | --- |
| **동작 원리** | 이름 단위 세션 락 (연결 소유) | 트랜잭션 동안 행 배타 락 | `shedlock` 테이블에 `lock_until`을 기록하는 lease |
| **실행 중 자원 점유** | 배치 내내 같은 DB 연결 점유 | 배치 내내 트랜잭션 유지 | 획득·해제 SQL 순간만 짧은 연결 사용 |
| **서버 생존 + 연결 끊김** | **락이 조용히 풀려 중복 실행 위험** | 트랜잭션 깨짐 | **영향 없음** |
| **프로세스 강제 종료** | OS 소켓 종료로 즉시 해제 | 롤백되며 해제 | `lockAtMostFor`까지 대기 |
| **적합한 곳** | DB 직결, 수 분 이내 짧은 작업 | 재고·쿠폰·잔액 같은 짧은 행 경합 | **여러 서버의 정기 배치** |

### [ 1) 왜 비관적 락이나 Redis가 아니라 MySQL ShedLock이었을까? ]

- **비관적 락 제외**: 행 충돌은 이미 조건부 UPDATE(일일 호출 한도)와 DB 고유 제약(도서 ISBN 중복)이 막고 있어, 몇 시간짜리 트랜잭션을 열 이유가 없었습니다.
- **Redis 대신 MySQL 선택**: Redis provider도 같은 lease 방식이고 하루 1회 배치라 성능 차이는 없습니다. 판단 기준은 **락이 보호하는 상태가 어디에 있는가**였습니다. 호출 한도와 도서 고유 제약이 모두 MySQL에 있으므로 MySQL을 쓰면 장애 지점이 늘지 않고, 커밋된 락이 Redis failover처럼 유실되지 않으며, `shedlock` 테이블에서 누가 언제까지 락을 잡았는지 바로 확인할 수 있습니다.

### [ 2) ShedLock 7.11.0 내부 동작과 설정 ]

ShedLock은 폴링하지 않고 스케줄 시점에 한 번만 획득을 시도하며, 실패하면 조용히 건너뜁니다. `usingDbTime()`을 켜면 서버 간 시계 오차 없이 MySQL `UTC_TIMESTAMP(3)` 기준으로 동작하며, `UPDATE ... WHERE name = ? AND lock_until <= UTC_TIMESTAMP(3)` 단일 문장으로 확인과 기록을 원자적으로 처리합니다(`REQUIRES_NEW` 짧은 트랜잭션). 해제 시에도 행을 지우지 않고 `lock_until`을 `max(locked_at + lockAtLeastFor, now)`로 갱신합니다.

공통 락 설정은 `SchedulerLockConfig`(`src/main/java/com/book/common/config/scheduler/SchedulerLockConfig.java`)에 두고, 도메인 서비스(`NewBookImportService`)에서 락 의존성을 완전히 제거해 스케줄러 경계(`@SchedulerLock`)로 밀어냈습니다.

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

    @Bean
    LockingTaskExecutorListener schedulerLockListener(final MeterRegistry registry) {
        return new SchedulerLockListener(registry);
    }
}
```

```java
@Scheduled(cron = "${app.new-book.collection-cron:0 0 3 * * *}", zone = "Asia/Seoul", scheduler = "newBookImportExecutor")
@SchedulerLock(name = LOCK_NAME, lockAtMostFor = "${app.new-book.lock-at-most-for:PT6H}",
    lockAtLeastFor = "${app.new-book.lock-at-least-for:PT5M}")
public void importNewBooks() {
    LockAssert.assertLocked();
    imports.importNewBooks(LocalDate.now(ZoneId.of("Asia/Seoul")));
}
```

- **기본 실행 시각 변경(16:00 → 새벽 03:00)**: 6시간을 다 써도 자정을 넘기지 않아 배치 도중 일일 호출 한도 날짜가 바뀌는 문제를 막았습니다.
- **관측성 보강**: `SchedulerLockListener`로 획득·건너뜀을 `scheduler.lock.attempts` 지표로 남기고, 배치 실행 결과·외부 API 오류 코드·일일 한도를 Micrometer로 연결했습니다.
- **검증**: `./gradlew check`(단위 1,362건, 통합 241건), `mysqlMigrationTest` 197건 통과 및 로컬 2개 인스턴스(실제 API, 2분 간격 4회)에서 매번 1대만 실행됨을 확인했습니다.

---

## 3. 남은 한계와 2차 개선: `kill -9` 시 같은 날 다른 서버가 이어받기 (PR #732)

ShedLock으로 교체하면서 연결 끊김 위험은 사라졌지만, **ShedLock 고유의 약점**이 그대로 남았습니다.

`lockAtMostFor`가 **6시간**이면 배치를 실행하던 서버가 배포나 OOM으로 강제 종료될 때 6시간 동안 아무 서버도 락을 잡지 못합니다. 게다가 스케줄이 하루 1회(03:00)뿐이어서, 결국 **그날 남은 신간 수집이 다음 날까지 통째로 누락**됩니다.

그렇다고 `lockAtMostFor`만 무작정 10분으로 줄이면, 1~2시간 걸리는 정상 실행 도중 락이 풀려 다른 서버가 중복 실행하는 사고가 납니다.

### [ 1) `KeepAliveLockProvider`로 짧은 만료 + 실행 중 자동 연장 ]

신간 배치 전용으로 `KeepAliveLockProvider`를 감싸, **`lockAtMostFor`를 6시간에서 10분(`PT10M`)**으로 줄이고 **`lockAtLeastFor`를 1분(`PT1M`)**으로 조정했습니다.

- 배치와 분리된 스레드가 `lockAtMostFor`의 절반 주기(**5분**)마다 락을 자동 연장합니다.
- 10분은 일시적인 GC·DB 지연 여유를 주면서도 30분 재시도 주기와 겹치지 않도록(1:3 비율) 정한 값입니다.
- 락 연장 실패는 `ExtendFailureCountingLockProvider`로 감싸 `scheduler.lock.extend.failures` 지표로 관측합니다.

### [ 2) 완료 기록 테이블(V92)과 03:00~06:30 30분 재시도·오류 분류 ]

같은 날 여러 번 시도하려면 "이미 끝난 날"과 "중단돼서 이어받아야 하는 날"을 구분해야 합니다. Flyway V92로 `new_book_import_completion` 테이블을 추가해 완료된 날짜를 기록하고, 스케줄을 **03:00~06:30 사이 30분 간격**으로 바꿨습니다.

| 구분 | 해당 사유 | 처리 방식 |
| --- | --- | --- |
| **그날 종료 (완료 기록)** | 정상 종료, 일일 한도 소진, 확인된 인증키 오류(국립중앙도서관 `010`·`011`, 정보나루 `authErr`) | `new_book_import_completion` 기록 후 이후 시도는 알림 없이 건너뜀 |
| **같은 날 재시도** | 서버 강제 종료, 호출 제한(`429`), 기타 HTTP·본문 오류, 일시 오류, 연속 5회 조회 실패, DB 오류, 3시간 실행 상한 초과 | 완료 기록을 남기지 않아 30분 뒤 다른 서버가 이어받음 |

특히 두 외부 API는 **인증키 오류를 HTTP 200 본문으로 반환**하는 특성이 있어, 잘못된 키로 실제 API를 호출해 `010`·`011`·`authErr` 응답을 직접 확인한 뒤 오류 분류에 반영했습니다. 또한 하루 한도 30,000건(약 2.9시간)을 고려해 3시간을 넘기면 다음 후보로 넘어가기 전에 중단하는 실행 상한도 두었습니다.

---

## 4. 검증 결과: 서버 2대 `kill -9` 강제 종료 실험

실제 MySQL과 가짜 외부 API(후보 80건, 락 30초, 10초 간격 시도)로 서버 2대를 띄워 강제 종료 이어받기를 직접 검증했습니다.

1. **자동 연장 확인**: 1번 서버가 45초 동안 배치를 실행하는 사이 락이 자동 연장됐고, 2번 서버는 실행을 건너뛰었습니다.
2. **`kill -9` 이어받기**: 1번 서버를 `kill -9`로 강제 종료하자 **35초 뒤 2번 서버가 락을 획득해 남은 후보를 이어받아 80건 전부를 등록**했습니다(중복 상세 호출은 1건).
3. **완료 후 건너뛰기**: 완료 기록이 남은 뒤 들어온 스케줄 시도는 알림 없이 건너뛰었습니다.
4. **회귀 방지**: 이어받기 테스트에서 락 만료를 6시간으로 되돌리거나 락 연장을 제거하면 테스트가 실패하는 것까지 확인했습니다.

이외에도 최신 커밋 기준 `./gradlew check`(단위 1,571건, 통합 260건)와 `mysqlMigrationTest`의 `NewBookImportIntegrationTest` 3건이 통과했습니다.

---

## 5. 한계와 트레이드오프

- **연장 실패 시 중복 실행 가능성**: 10분 안에 락 연장이 실패하면 두 서버가 동시에 실행될 수 있습니다. 이때 도서 고유 제약과 일일 호출 한도 정합성은 DB가 지키고, 외부 API 호출만 일부 중복됩니다.
- **실행 상한의 경계**: 3시간 실행 상한은 후보 처리 사이에서 확인하므로, 단일 외부 HTTP 호출 자체가 응답 없이 무한 대기하면 락이 계속 연장될 수 있어 HTTP 클라이언트 타임아웃 설정과 함께 관리해야 합니다.
- **이어받기 시 호출 예산 소비**: 이어받은 서버는 상세 정보가 없던 ISBN을 다시 조회하므로, 장애가 난 날에는 일일 호출 한도를 조금 더 사용합니다.
- **미검증 범위**: 긴 GC pause나 DB 연결 장애를 직접 주입한 카오스 테스트는 수행하지 않았고, 하루치 실측(740건 중 로컬 한도 500건, 174초)을 제외한 30일 전체 실행 시간은 계산값입니다.

---

## 6. 마무리

분산 락 선택은 "무엇이 더 유명한가"가 아니라 **작업의 실행 시간과 장애 모드**에 따라 달라집니다.

수 분 안에 끝나는 작업이라면 MySQL Named Lock도 단순하고 좋은 선택이지만, 몇 시간씩 도는 외부 API 배치에서는 커넥션 점유와 조용한 락 해제가 치명적인 위험이 됩니다. **ShedLock(MySQL lease)으로 커넥션과 락 수명을 분리**하고, **짧은 만료 + 자동 연장 + 완료 기록 테이블**로 서버 강제 종료 복구까지 닫아 둔 뒤에야 비로소 밤새 안심하고 돌릴 수 있는 배치 구조가 완성됐습니다.
