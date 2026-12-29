---
visible: true
title: "여러 서버에서 배치를 단 한 번만 돌리는 법"
description: "다중 서버 환경에서 최선이라 믿고 골랐던 세션 기반 락이 왜 장애 순간에 발목을 잡는지 짚고, 테이블의 시간으로 잠금을 옮겨낸다."
heroImage: "./thumbnail.png"
date: 2026-12-24 08:33:06
tags:
  - ShedLock
  - Named Lock
  - 배치
  - MySQL
  - 분산락
---

신간 도서 등록 및 입고를 하는 시스템을 만드는 과정에서 매일 새로 출간되는 책들을 수작업으로 등록할 수 없어 자연스럽게 정기 배치를 만들게 된다. 우리가 만든 신간 도서 등록 배치는 하루 한 번 새벽마다 외부 공공 도서 API(국립중앙도서관·정보나루)에서 최근 출간 후보를 모아 상세 정보를 조회하고 카탈로그에 등록하는 작업이었다. 일일 API 호출 한도인 30,000건 안에서 후보를 차례대로 조회하고 저장하다 보니, 한 번 돌기 시작하면 끝날 때까지 두세 시간이 걸리는 제법 호흡이 긴 배치였다.[^1]

애플리케이션 서버가 한 대뿐일 때는 스프링의 `@Scheduled` 어노테이션 하나면 아무런 고민이 없었다. 문제는 무중단 배포와 가용성을 위해 서버를 두 대 이상으로 늘리는 순간 시작된다. 약속된 새벽 시각이 되면 모든 인스턴스의 스케줄러가 동시에 깨어나 똑같은 외부 API를 중복으로 호출한다. 하루치 호출 예산은 순식간에 반 토막이 나고, 같은 도서를 두 서버가 동시에 밀어 넣으면서 중복 키 충돌과 불필요한 예외 로그가 쏟아진다.

결국 다중 인스턴스 환경에서 정기 배치를 운영하려면 **"서버가 몇 대로 늘어나든 이번 주기의 배치는 오직 한 대만 실행한다"**는 잠금 장치가 필요했다.

## 배치를 하나만 돌리는 세 가지 방법

여러 서버 중 단 한 대만 작업을 수행하게 만든다고 할 때 가장 먼저 떠올릴 수 있는 선택지는 크게 세 가지였다. 데이터베이스 행을 잠그는 **비관적 락**, 외부 인메모리 저장소를 쓰는 **분산 락**, 그리고 MySQL의 **네임드 락(Named Lock)**이다. 각각의 방식이 두세 시간짜리 외부 API 배치에 얼마나 어울리는지 하나씩 대입해 보았다.

먼저 `SELECT ... FOR UPDATE`로 대표되는 **비관적 락(Pessimistic Lock)**은 후보에서 가장 먼저 덜어냈다. 비관적 락은 특정 데이터 행을 트랜잭션이 끝날 때까지 배타적으로 붙잡아 두는 방식이다. 선착순 쿠폰 수량이나 포인트 잔액처럼 수십 밀리초 안에 끝나는 짧은 행 경합에서는 가장 직관적이고 확실하게 동작한다. 하지만 신간 등록 배치는 특정 행 하나를 수정하는 일이 아니라 외부 도서 서버에 수만 번 HTTP 요청을 보내는 작업이다. 이 배치 전체를 하나의 거대한 트랜잭션으로 묶어 잠금을 유지하려 들면, 외부 네트워크 응답을 기다리는 두세 시간 내내 트랜잭션과 커넥션이 열린 채 유지되어 데이터베이스 전체의 성능을 갉아먹게 된다.

두 번째 후보인 **Redis 기반 분산 락**(Lettuce나 Redisson 등)은 만료 시간(TTL)을 가진 잠금을 인메모리에서 빠르게 처리할 수 있다는 점에서 깔끔한 방식이었다. 초당 수백, 수천 건의 요청이 동시에 몰리는 온라인 API 경합이라면 단연 유력한 선택지다. 다만 하루에 딱 한 번 도는 내부 수집 배치를 잠그자고 잠금 전용 Redis 구성을 얹고, 마스터 장애 시 예비 노드로 역할이 넘어가는 전환(페일오버) 과정의 락 유실 가능성까지 별도로 관리하는 것은 당시 시스템 규모에 비해 배보다 배꼽이 더 큰 선택처럼 보였다.

그렇게 마지막에 남은 선택지가 바로 **MySQL Named Lock(`GET_LOCK` / `RELEASE_LOCK`)**이었다. 네임드 락은 테이블이나 데이터 행이 아니라 `'new_book_import'` 같은 임의의 문자열 이름 자체에 잠금을 획득하고 반납하는 기능이다.

```sql
-- 'new_book_import'라는 이름의 잠금을 획득 시도
SELECT GET_LOCK('new_book_import', 0);

-- (신간 후보 조회 및 도서별 개별 트랜잭션 저장 수행)

-- 작업 완료 후 반드시 명시적으로 잠금 해제
SELECT RELEASE_LOCK('new_book_import');
```

당시 네임드 락이 유독 매력적으로 보였던 이유는 두 가지였다. 첫째는 별도의 인프라를 새로 구축하지 않고도 이미 사용 중인 MySQL만으로 분산 환경의 추상적인 작업 단위를 잠글 수 있다는 점이었다. 둘째는 **트랜잭션과의 독립성**이었다. 바깥에서 네임드 락을 한 번 잡아 두면, 배치 내부에서 도서 한 권을 등록할 때마다 짧은 저장 트랜잭션이 수천 번 커밋되거나 롤백되더라도 잠금은 풀리지 않고 끝까지 유지된다.

실제로 `try-finally` 구문으로 `GET_LOCK`과 `RELEASE_LOCK`을 감싸 도입해 보니 결과는 만족스러웠다. 스케줄 시각에 두 서버가 동시에 진입해도 먼저 `1`을 반환받은 서버 한 대만 배치를 실행하고, 다른 서버는 조용히 물러났다. 한동안은 현재 아키텍처에서 가장 단순하고 군더더기 없는 최선의 선택이라고 믿어 의심치 않았다.

## 세션에 묶인 잠금의 한계

평온하던 믿음에 균열이 간 것은 다중 인스턴스 운영 환경에서 벌어질 수 있는 장애와 재배포 시나리오를 놓고 잠금 코드를 다시 점검하면서부터였다. [네임드 락을 도입했다가 다시 코드를 뜯어보며 한계를 마주한 한 개발자의 회고](https://velog.io/@hds650588/Named-Lock-%EB%8C%80%EC%8B%A0-ShedLock-%EC%82%AC%EC%9A%A9%ED%95%98%EC%9E%90)처럼, 처음엔 최선이라고 확신했던 구조가 비정상 상황 앞에서는 전혀 안전하지 않다는 사실이 뒤늦게 눈에 들어왔다.

아이러니하게도 발목을 잡은 원인은 처음 네임드 락을 고르게 만들었던 바로 그 핵심 특징에 있었다.

> 네임드 락은 트랜잭션에는 의존하지 않지만, 그 대신 **데이터베이스 세션(커넥션)**에 전적으로 의존한다.

MySQL에서 특정 이름의 네임드 락은 오직 `GET_LOCK`을 호출한 바로 그 DB 세션 하나만이 소유할 수 있다. 잠금이 풀리는 조건 역시 그 세션에서 `RELEASE_LOCK`을 명시적으로 호출하거나, 세션 자체가 종료되어 암시적으로 해제되는 경우뿐이다.

수 초 안에 끝나는 가벼운 작업에서는 이 성질이 큰 문제를 일으키지 않는다. 하지만 두세 시간 동안 외부 도서 API를 호출하는 배치에서는 당장 커넥션 풀부터 발목이 잡혔다. 배치가 외부 서버의 HTTP 응답을 기다리는 긴 시간 동안 정작 DB 쿼리는 거의 실행되지 않는데도, **잠금을 쥐고 있는 DB 커넥션 1개는 커넥션 풀(HikariCP)로 반납되지 못한 채 배치 내내 독점**되어야 했다. 게다가 획득과 해제를 반드시 동일한 커넥션에서 실행해야 하므로, 비즈니스 로직 바깥에서 물리 커넥션을 직접 붙잡고 `try-finally`로 생명주기를 관리하는 코드가 서비스 계층에 지저분하게 얽혔다.

하지만 커넥션 하나를 오래 붙잡고 있는 비효율은 진짜 문제의 예고편에 불과했다.

## 만약 서버가 비정상 종료된다면?

세션과 잠금의 운명이 한 줄로 묶여 있는 구조는 애플리케이션이 비정상적으로 종료되거나 네트워크가 흔들리는 순간 양방향으로 치명적인 구멍을 드러낸다.

<figure class="bv-figure">
  <div class="bv-header">
   <p class="bv-title">MySQL Named Lock 아키텍처와 세션 귀속이 만드는 두 가지 장애 지점</p>
   <p class="bv-subtitle">외부 API를 호출하는 내내 DB 세션을 붙잡고 있어야 하며, 비정상 다운과 연결 순단에서 정반대의 장애가 터진다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 340" role="img" aria-label="1번 인스턴스가 외부 도서 API를 호출하는 동안 HikariCP 커넥션 1개를 고정 점유해 MySQL Named Lock을 유지할 때, 1번 비정상 서버 다운 시 좀비 커넥션이 남아 2번 인스턴스까지 막히고, 2번 유휴 연결 단절 시 잠금이 조용히 풀려 중복 실행되는 문제 아키텍처 도식">
   <!-- Top Left: Instance 1 -->
   <rect x="18" y="14" width="224" height="142" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
   <text x="34" y="38" fill="var(--bv-ink)" font-size="12.5" font-weight="700">1번 인스턴스 (배치 실행 서버)</text>
   <rect x="34" y="50" width="192" height="44" rx="9" fill="var(--bv-node)" stroke="var(--bv-border)" />
   <text x="130" y="70" text-anchor="middle" fill="var(--bv-ink)" font-size="11.5" font-weight="600">외부 도서 API 순차 호출</text>
   <text x="130" y="86" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">2~3시간 동안 외부 HTTP 응답 대기</text>
   <rect x="34" y="102" width="192" height="42" rx="9" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
   <text x="130" y="121" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="11.5" font-weight="600">HikariCP 커넥션 1개 내내 독점</text>
   <text x="130" y="136" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">세션을 반납하면 락이 풀려 반환 불가</text>
   <!-- Connector Instance 1 -> MySQL -->
   <line x1="248" y1="85" x2="282" y2="85" stroke="var(--bv-bad)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" />
   <text x="265" y="74" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="10.5" font-weight="600">세션 묶임</text>
   <!-- Top Center: MySQL Session Lock -->
   <rect x="288" y="14" width="212" height="142" rx="14" fill="var(--bv-group)" stroke="var(--bv-border-strong)" />
   <text x="394" y="38" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="700">MySQL · Named Lock</text>
   <rect x="304" y="50" width="180" height="94" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
   <text x="394" y="75" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="700">'new_book_import'</text>
   <text x="394" y="96" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="11" font-weight="600">트랜잭션 무관 · 세션에 귀속</text>
   <text x="394" y="114" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">RELEASE_LOCK 또는</text>
   <text x="394" y="129" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">세션 종료 시에만 해제</text>
   <!-- Connector MySQL -> Instance 2 -->
   <line x1="506" y1="85" x2="540" y2="85" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" />
   <text x="523" y="74" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5" font-weight="600">진입 대기</text>
   <!-- Top Right: Instance 2 -->
   <rect x="546" y="14" width="196" height="142" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
   <text x="644" y="38" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="700">2번 인스턴스</text>
   <rect x="562" y="50" width="164" height="94" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
   <text x="644" y="80" text-anchor="middle" fill="var(--bv-ink)" font-size="11.5" font-weight="600">동일 시각 스케줄러</text>
   <text x="644" y="101" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">1번 세션이 락을 쥔 동안</text>
   <text x="644" y="117" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">GET_LOCK 실패 (0 반환)</text>
   <!-- Vertical fault arrows -->
   <path d="M350 156 L194 182" fill="none" stroke="var(--bv-bad)" stroke-width="1.8" stroke-dasharray="2 4" stroke-linecap="round" />
   <path d="M438 156 L566 182" fill="none" stroke="var(--bv-bad)" stroke-width="1.8" stroke-dasharray="2 4" stroke-linecap="round" />
   <!-- Bottom Left Failure 1: Zombie Connection -->
   <rect x="18" y="186" width="352" height="140" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
   <circle cx="30" cy="186" r="11" fill="var(--bv-bad)" />
   <text x="30" y="190" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">1</text>
   <rect x="48" y="198" width="76" height="20" rx="5" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
   <text x="86" y="212" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="10.5" font-weight="700">장애 케이스 1</text>
   <text x="134" y="213" fill="var(--bv-ink)" font-size="12" font-weight="700">서버 비정상 다운 · 네트워크 단절</text>
   <rect x="34" y="228" width="320" height="84" rx="10" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
   <text x="194" y="251" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12" font-weight="700">죽은 세션이 남는 '좀비 커넥션'으로 잠금 고착</text>
   <text x="194" y="272" text-anchor="middle" fill="var(--bv-ink)" font-size="11">RELEASE_LOCK도 TCP 종료 신호도 DB에 닿지 못함</text>
   <text x="194" y="293" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="11" font-weight="600">결과 → 락이 풀리지 않아 살아 있는 2번 서버도 실행 불가</text>
   <!-- Bottom Right Failure 2: Silent Release -->
   <rect x="390" y="186" width="352" height="140" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
   <circle cx="402" cy="186" r="11" fill="var(--bv-bad)" />
   <text x="402" y="190" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">2</text>
   <rect x="420" y="198" width="76" height="20" rx="5" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
   <text x="458" y="212" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="10.5" font-weight="700">장애 케이스 2</text>
   <text x="506" y="213" fill="var(--bv-ink)" font-size="12" font-weight="700">앱은 생존 · 유휴 DB 연결만 단절</text>
   <rect x="406" y="228" width="320" height="84" rx="10" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
   <text x="566" y="251" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12" font-weight="700">MySQL이 세션 종료로 간주해 잠금을 조용히 해제</text>
   <text x="566" y="272" text-anchor="middle" fill="var(--bv-ink)" font-size="11">wait_timeout · 프록시 순단으로 DB 커넥션만 먼저 끊김</text>
   <text x="566" y="293" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="11" font-weight="600">결과 → 1번이 도는 도중에 2번 서버까지 중복 실행 진입</text>
  </svg>
</figure>

첫 번째는 [앞서 언급한 네임드 락 전환 사례](https://velog.io/@hds650588/Named-Lock-%EB%8C%80%EC%8B%A0-ShedLock-%EC%82%AC%EC%9A%A9%ED%95%98%EC%9E%90)에서도 핵심 한계로 꼽는 **비정상 종료 시의 좀비 커넥션(Zombie Connection) 문제**다(①). 잠금을 쥔 애플리케이션 서버나 컨테이너 호스트가 갑자기 다운되거나 네트워크가 단절되면, 코드에 적어 둔 `try-finally`의 `RELEASE_LOCK`은 실행될 기회조차 얻지 못한다. 특히 정상적인 연결 종료 패킷조차 DB에 전달되지 못한 채 연결이 비정상 상태로 붕 뜨면, 데이터베이스 쪽에는 이미 사라진 서버의 세션이 아직 끊기지 않은 것처럼 남는다. 이 좀비 세션이 정리되기 전까지 네임드 락은 그대로 잠겨 있고, 그 락을 이어받아 일을 해야 할 다른 인스턴스의 스케줄러까지 꼼짝없이 발이 묶인다.

두 번째는 정반대 방향에서 터지는 **조용한 잠금 해제 문제**다(②). 이번에는 1번 서버 프로세스 자체는 멀쩡히 살아 외부 도서 API를 호출하고 있는데, 작업이 길어지는 사이 방화벽·프록시 타임아웃이나 MySQL의 유휴 연결 제한(`wait_timeout`), 혹은 DB 페일오버로 인해 해당 커넥션만 끊어졌다고 해 보자. MySQL은 세션이 닫혔으니 잠금도 끝난 것으로 판단하고 네임드 락을 암시적으로 풀어 버린다. 정작 1번 서버의 배치 스레드는 자기 잠금이 풀린 줄도 모른 채 외부 API를 계속 두드리고 있는데, 잠금이 비었다고 판단한 2번 서버가 똑같은 배치를 새로 시작하며 중복 실행 사고가 터진다.

한쪽에서는 서버가 죽었는데도 잠금이 안 풀려 다음 실행을 막고, 다른 한쪽에서는 서버가 살아 있는데도 잠금이 조용히 풀려 중복 실행을 부른다. 두 문제의 뿌리는 정확히 같았다. **잠금의 수명을 언제든 유령이 되거나 끊어질 수 있는 '네트워크 세션'에 맡겨 두었기 때문**이다.

## 커넥션 대신 테이블의 시간으로 잠그기

세션에서 잠금을 떼어 내기 위해 도입한 도구가 오픈소스 스케줄러 잠금 라이브러리인 **ShedLock**이다. [dkswnkk의 ShedLock 내부 동작 정리](https://dkswnkk.tistory.com/731)와 [네임드 락 대체 사례](https://velog.io/@hds650588/Named-Lock-%EB%8C%80%EC%8B%A0-ShedLock-%EC%82%AC%EC%9A%A9%ED%95%98%EC%9E%90)에서 공통으로 짚어 주듯, ShedLock은 커넥션을 붙잡고 버티는 대신 **외부 저장소에 '이 작업을 언제까지 잠가 둘 것인가'라는 시간 정보를 기록해 잠금을 관리**한다.[^2]

ShedLock을 MySQL과 연결하면 네임드 락의 세션 의존 구조가 아래처럼 아주 단순한 테이블 하나로 대체된다.

```sql
CREATE TABLE shedlock (
    name       VARCHAR(64)  NOT NULL,
    lock_until TIMESTAMP(3) NOT NULL,
    locked_at  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    locked_by  VARCHAR(255) NOT NULL,
    PRIMARY KEY (name)
);
```

[dkswnkk의 글](https://dkswnkk.tistory.com/731)에 잘 정리되어 있듯 ShedLock의 내부 동작은 **잠금 획득 → 잠금 유지(필요시 갱신) → 잠금 해제**의 단계로 흘러간다. 여기서 눈여겨볼 중요한 특징은 스케줄러가 실행될 때마다 테이블에 새 행을 계속 쌓는(`INSERT`) 방식이 아니라는 점이다. 최초 한 번 행이 만들어진 뒤에는 작업 이름(`name`)을 기본키로 삼아 **기존 잠금 레코드 단 한 줄의 `lock_until` 시각만 `UPDATE`하며 재사용**한다. 덕분에 스케줄이 수천 번 돌아도 잠금 테이블이 비대해지거나 DB에 부하를 주지 않는다.

잠금을 얻는 과정도 폴링이나 대기 없이 단 한 번의 조건부 `UPDATE`(`WHERE name = ? AND lock_until <= 현재시각`)로 끝난다. 먼저 쿼리를 성공시켜 `lock_until`을 미래 시각으로 밀어 놓은 단 한 대의 인스턴스만 배치를 실행하고, 반영 행 수가 `0`이 나온 나머지 인스턴스들은 기다리지 않고 즉시 해당 주기를 건너뛴다.

| 비교 기준 | MySQL Named Lock (`GET_LOCK`) | ShedLock (MySQL 시간 기반) |
| --- | --- | --- |
| **잠금의 주인** | 데이터베이스 세션(커넥션)이 소유 | `shedlock` 테이블의 만료 시각(`lock_until`) |
| **배치 중 커넥션 점유** | 작업이 끝날 때까지 커넥션 1개 내내 독점 | 획득·해제 쿼리 순간에만 쓰고 풀에 즉시 반납 |
| **서버 비정상 다운** | 좀비 커넥션 잔류 시 다른 스케줄러까지 봉쇄 | `lockAtMostFor`가 지나면 시간 만료로 자동 해제 |
| **일시적 연결 순단** | 세션 종료로 잠금이 조용히 풀려 중복 실행 위험 | 만료 시각 전까지 테이블에 잠금 상태가 그대로 유지 |
| **비즈니스 코드 분리** | 물리 커넥션 유지·`try-finally` 해제 코드 침투 | `@SchedulerLock` 어노테이션으로 도메인과 완전 분리 |

앞서 네임드 락을 무너뜨렸던 장애 시나리오들도 시간 기반 속성 두 가지와 DB 기준 시계 설정으로 깔끔하게 닫힌다.

<figure class="bv-figure">
  <div class="bv-header">
   <p class="bv-title">ShedLock 전환 후의 시간 기반(Lease) 단일 배치 실행 아키텍처</p>
   <p class="bv-subtitle">커넥션은 잠금 시각을 갱신하는 찰나에만 쓰고 즉시 반납하며, 서버 다운과 시계 오차를 시간 경계로 방어한다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 324" role="img" aria-label="1번 인스턴스가 shedlock 테이블의 단일 레코드에 lock_until만 짧게 UPDATE하고 커넥션을 즉시 HikariCP 풀에 반납한 채 외부 API 배치를 단독 실행하고, 2번 인스턴스는 즉시 건너뛰며, 서버 비정상 다운 시에도 lockAtMostFor 만료로 안전하게 잠금이 해제되는 아키텍처 도식">
   <!-- Top Left: Instance 1 -->
   <rect x="18" y="16" width="224" height="150" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
   <circle cx="30" cy="16" r="11" fill="var(--bv-good)" />
   <text x="30" y="20" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">1</text>
   <text x="48" y="40" fill="var(--bv-ink)" font-size="12.5" font-weight="700">1번 인스턴스 · 잠금 선점</text>
   <rect x="34" y="52" width="192" height="46" rx="9" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
   <text x="130" y="72" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11.5" font-weight="700">짧은 UPDATE 후 커넥션 즉시 반납</text>
   <text x="130" y="89" text-anchor="middle" fill="var(--bv-good-ink)" font-size="10.5">배치 실행 중 DB 커넥션 점유 0개</text>
   <rect x="34" y="106" width="192" height="46" rx="9" fill="var(--bv-node)" stroke="var(--bv-border)" />
   <text x="130" y="126" text-anchor="middle" fill="var(--bv-ink)" font-size="11.5" font-weight="600">외부 도서 API 배치 단독 실행</text>
   <text x="130" y="143" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">@SchedulerLock으로 도메인 코드 분리</text>
   <!-- Connector Instance 1 -> MySQL -->
   <line x1="248" y1="90" x2="280" y2="90" stroke="var(--bv-good)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" />
   <text x="264" y="78" text-anchor="middle" fill="var(--bv-good-ink)" font-size="10.5" font-weight="700">1행 갱신</text>
   <!-- Top Center: MySQL shedlock table -->
   <rect x="286" y="16" width="224" height="150" rx="14" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
   <text x="398" y="40" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12.5" font-weight="700">MySQL · shedlock 단일 행</text>
   <rect x="302" y="52" width="192" height="98" rx="10" fill="var(--bv-node)" stroke="var(--bv-good-border)" />
   <text x="398" y="76" text-anchor="middle" fill="var(--bv-ink)" font-size="11.5" font-weight="700">name = 'new_book_import'</text>
   <text x="398" y="97" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11" font-weight="600">lock_until = 미래 만료 시각 기록</text>
   <text x="398" y="117" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">새 행 누적 없이 단일 레코드 재사용</text>
   <text x="398" y="135" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">usingDbTime() · DB 서버 시계 기준</text>
   <!-- Connector MySQL -> Instance 2 -->
   <line x1="516" y1="90" x2="548" y2="90" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" />
   <text x="532" y="78" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5" font-weight="600">0행 반영</text>
   <!-- Top Right: Instance 2 -->
   <rect x="554" y="16" width="188" height="150" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
   <text x="648" y="40" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="700">2번 인스턴스 · 건너뜀</text>
   <rect x="568" y="52" width="160" height="98" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
   <text x="648" y="81" text-anchor="middle" fill="var(--bv-ink)" font-size="11.5" font-weight="600">lock_until &gt; 현재 확인</text>
   <text x="648" y="103" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">블로킹 대기 없이 즉시 종료</text>
   <text x="648" y="122" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">외부 API 중복 호출 0건</text>
   <!-- Bottom Group: Time-bounded Resilience -->
   <rect x="18" y="186" width="724" height="122" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
   <circle cx="30" cy="186" r="11" fill="var(--bv-good)" />
   <text x="30" y="190" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">2</text>
   <text x="48" y="210" fill="var(--bv-ink)" font-size="12" font-weight="700">세션 상태와 무관하게 시간 경계(lockAtMostFor · lockAtLeastFor)로 잠금 수명 통제</text>
   <rect x="36" y="224" width="334" height="68" rx="10" fill="var(--bv-node)" stroke="var(--bv-good-border)" />
   <text x="203" y="249" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11.5" font-weight="700">서버 비정상 다운 시 → lockAtMostFor 만료 해제</text>
   <text x="203" y="270" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">좀비 커넥션이 남아도 약속된 최대 시간이 지나면 다음 스케줄 정상 동작</text>
   <rect x="390" y="224" width="334" height="68" rx="10" fill="var(--bv-node)" stroke="var(--bv-good-border)" />
   <text x="557" y="249" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11.5" font-weight="700">연결 순단 · 서버 간 시계 오차 → lockAtLeastFor 방어</text>
   <text x="557" y="270" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">중간 연결이 끊겨도 테이블 시각까지 잠금 유지 · 조기 종료 중복 실행 차단</text>
  </svg>
</figure>

전환된 구조에서는 잠금을 획득하고 해제하는 찰나에만 아주 짧은 트랜잭션을 열었다가 커넥션을 곧바로 풀에 반납한다(①). 배치가 두세 시간 동안 외부 도서 API와 통신하더라도 HikariCP 커넥션 풀에는 아무런 부담을 주지 않는다.

장애 대응 방식도 훨씬 예측 가능해진다(②). 배치를 돌리던 서버가 갑자기 다운되어 해제 쿼리를 날리지 못하더라도, `@SchedulerLock`의 **`lockAtMostFor`(최대 잠금 유지 시간)**에 지정한 시각이 지나면 잠금은 알아서 풀린다. 좀비 커넥션 때문에 다음 스케줄이 영원히 멈춰 서는 일이 사라지는 것이다(단, 정상 실행 도중 잠금이 먼저 풀려 다른 서버가 끼어들지 않도록 이 값은 작업의 예상 최대 실행 시간보다 넉넉하게 잡아야 한다). 반대로 작업이 예상보다 너무 빨리 끝났을 때 서버마다 시스템 시계가 미세하게 달라 다른 인스턴스가 뒤늦게 중복 실행하는 문제는 **`lockAtLeastFor`(최소 잠금 유지 시간)**가 막아 준다. 여기에 `JdbcTemplateLockProvider`의 `usingDbTime()` 옵션까지 켜 두면 각 애플리케이션 서버의 로컬 시계가 아니라 **MySQL 서버의 현재 시각을 단일 기준**으로 삼기 때문에 서버 간 시계 오차 걱정까지 덜 수 있다.

```java
@Configuration(proxyBeanMethods = false)
@EnableSchedulerLock(defaultLockAtMostFor = "PT6H")
public class SchedulerLockConfig {

    @Bean
    LockProvider lockProvider(final JdbcTemplate jdbcTemplate) {
        return new JdbcTemplateLockProvider(
            JdbcTemplateLockProvider.Configuration.builder()
                .withJdbcTemplate(jdbcTemplate)
                .usingDbTime()
                .build()
        );
    }
}
```

```java
@Scheduled(cron = "0 0 3 * * *", zone = "Asia/Seoul")
@SchedulerLock(
    name = "new_book_import",
    lockAtMostFor = "PT6H",
    lockAtLeastFor = "PT1M"
)
public void importNewBooks() {
    LockAssert.assertLocked();
    newBookImportService.importNewBooks(LocalDate.now(ZoneId.of("Asia/Seoul")));
}
```

코드를 옮기고 나니 설계상 또 하나의 큰 이점이 따라왔다. [Velog의 전환기](https://velog.io/@hds650588/Named-Lock-%EB%8C%80%EC%8B%A0-ShedLock-%EC%82%AC%EC%9A%A9%ED%95%98%EC%9E%90)에서도 짚고 있듯, 비즈니스 서비스(`NewBookImportService`) 안에 침투해 있던 물리 커넥션 제어와 `try-finally` 잠금 해제 코드가 완전히 사라지고 스케줄러 진입점의 `@SchedulerLock` 어노테이션 하나로 관심사가 깔끔하게 분리되었다. 또한 잠금 저장소를 다루는 방식이 `LockProvider` 인터페이스로 추상화되어 있어, 훗날 잠금 저장소를 MySQL에서 Redis나 다른 저장소로 바꾸더라도 도메인 코드는 단 한 줄도 고칠 필요가 없다.

물론 ShedLock을 도입할 때도 분명히 구분해 두어야 할 경계는 있다. ShedLock은 어디까지나 **'여러 스케줄러 중 하나만 실행하고 나머지는 건너뛰게 만드는 도구'**이지, 대기열을 만들어 모든 요청을 순서대로 처리해 주는 일반 분산 락이 아니다. 이미 누군가 잠금을 쥐고 있으면 뒤따라온 호출은 기다리지 않고 그 자리에서 포기해 버리므로, 선착순 주문이나 재고 차감처럼 동시에 들어온 사용자 요청을 빠짐없이 처리해야 하는 온라인 API에 가져다 쓰면 요청이 통째로 유실된다. 또한 외부 API 응답 지연으로 실제 배치가 `lockAtMostFor`보다 길어지면 만료 직후 다른 서버가 진입할 여지가 남으므로, 외부 HTTP 호출 타임아웃과 도서 ISBN 고유 제약 같은 DB 층의 마지막 방어선은 늘 함께 두어야 안전하다.

## 마치며

돌이켜보면 기술 선택에서 가장 위험한 순간은 도구가 당장 에러를 뿜을 때가 아니라, 별다른 탈 없이 조용히 잘 돌아가는 것처럼 보일 때다. 처음 네임드 락을 적용했을 때도 그랬다. 새로운 인프라를 얹지 않고 익숙한 MySQL만으로 중복 실행을 막았으니 현재 구조에서 더할 나위 없는 최선이라고 믿었지만, 시선을 정상 경로에서 '서버가 비정상적으로 멈추거나 연결이 흔들리는 순간'으로 옮기자 가장 큰 장점이었던 세션 귀속이 그대로 가장 아픈 약점이 되어 돌아왔다.

다중 인스턴스 환경에서 배치를 단 한 번만 돌리기 위해 잠금 방식을 고를 때는 구현의 간편함보다 수명의 일치 여부를 먼저 물어보아야 한다. 잠가야 하는 대상이 찰나의 데이터 행인지 몇 시간짜리 작업인지, 작업이 도는 내내 DB 커넥션을 붙잡고 있어도 괜찮은지, 그리고 서버가 예고 없이 사라졌을 때 누가 그 잠금을 안전하게 거두어 줄 것인지를 따져 보면 답은 자연스럽게 좁혀진다.

잠금의 주인을 불안정한 네트워크 세션에서 테이블 위의 약속된 시간으로 옮겨 놓자, 커넥션 풀의 낭비도 비즈니스 코드에 얽혀 있던 잠금 관리도 함께 걷혔다. 결국 안정적인 배치 구조란 절대 끊기지 않는 연결을 바라는 것이 아니라, 연결이 끊기고 서버가 멈추더라도 잠금의 수명만큼은 예측 가능한 시간 안에 머물도록 경계를 그어 두는 일에 가깝다.

[^1]: 후보 1건당 상세 조회·등록 평균 소요 시간 실측치(0.342초)를 최근 30일 출간 후보(약 1.9만 건)와 일일 호출 한도 30,000건에 대입하면 전체 실행 시간은 약 2~3시간에 달한다. 배치 도중 자정이 넘어 일일 호출 한도 집계가 꼬이지 않도록 기본 실행 시각은 새벽 3시로 고정했다.
[^2]: ShedLock의 잠금 획득·유지·해제 흐름과 `JdbcTemplateLockProvider`·단일 레코드 `UPDATE` 동작은 dkswnkk의 [ShedLock으로 다중 인스턴스 환경에서 단일 스케줄러 동작 보장하기](https://dkswnkk.tistory.com/731)를, MySQL Named Lock의 세션 의존성과 비정상 종료 시 좀비 커넥션 한계 및 `LockProvider` 추상화 관점은 hds650588의 [Named Lock 대신 ShedLock을 사용했어야지](https://velog.io/@hds650588/Named-Lock-%EB%8C%80%EC%8B%A0-ShedLock-%EC%82%AC%EC%9A%A9%ED%95%98%EC%9E%90)를 참고해 우리 배치 맥락에 맞게 재구성했다.
