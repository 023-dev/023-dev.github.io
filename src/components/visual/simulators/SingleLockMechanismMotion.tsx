import React, { useEffect, useState } from "react";

export type LockKind = "pessimistic" | "redis" | "named";

interface StepSpec {
	phase: string;
	s1Pill: string;
	s1Tone: "good" | "bad" | "neutral";
	s1Title: string;
	s1Desc: string;
	midPill: string;
	midTone: "good" | "bad" | "neutral";
	midTitle: string;
	midDesc: string;
	s2Pill: string;
	s2Tone: "good" | "bad" | "neutral";
	s2Title: string;
	s2Desc: string;
	txPercent: number;
	txBad: boolean;
	connPercent: number;
	connBad: boolean;
	caption: string;
}

const SPECS: Record<
	LockKind,
	{
		title: string;
		subtitle: string;
		statLabel: string;
		statValue: string;
		statTone: "good" | "bad" | "neutral";
		midName: string;
		steps: [StepSpec, StepSpec, StepSpec];
	}
> = {
	pessimistic: {
		title: "비관적 락 (SELECT ... FOR UPDATE) 동작 흐름",
		subtitle: "행 잠금이 트랜잭션 수명에 묶여 있어 외부 API를 호출하는 내내 트랜잭션과 커넥션을 닫지 못합니다.",
		statLabel: "1차 검토 결과",
		statValue: "제외 (장기 트랜잭션)",
		statTone: "bad",
		midName: "MySQL 데이터 행",
		steps: [
			{
				phase: "1/3 · 트랜잭션 시작 및 행 배타 잠금",
				s1Pill: "TX 열림",
				s1Tone: "good",
				s1Title: "FOR UPDATE 행 선점",
				s1Desc: "배치 제어용 행을 잠그며 트랜잭션을 시작합니다.",
				midPill: "Row Lock",
				midTone: "good",
				midTitle: "트랜잭션에 귀속된 잠금",
				midDesc: "COMMIT 또는 ROLLBACK 시 즉시 잠금이 풀립니다.",
				s2Pill: "대기",
				s2Tone: "bad",
				s2Title: "잠금 해제 대기 (Blocked)",
				s2Desc: "같은 행에 접근하며 쿼리가 블로킹됩니다.",
				txPercent: 100,
				txBad: true,
				connPercent: 100,
				connBad: true,
				caption: "1번 인스턴스가 행 잠금을 잡았지만, 잠금을 유지하려면 배치가 끝날 때까지 이 트랜잭션을 커밋할 수 없습니다.",
			},
			{
				phase: "2/3 · 외부 도서 API 순차 호출 (트랜잭션 유지 강제)",
				s1Pill: "장기 TX 지속",
				s1Tone: "bad",
				s1Title: "외부 HTTP 대기 중에도 TX 고정",
				s1Desc: "도서 건별 커밋이 불가능해 하나의 거대한 TX로 묶입니다.",
				midPill: "부하 누적",
				midTone: "bad",
				midTitle: "Undo 로그 · 커넥션 내내 점유",
				midDesc: "네트워크 지연이 곧바로 DB 트랜잭션 길이로 전이됩니다.",
				s2Pill: "타임아웃",
				s2Tone: "bad",
				s2Title: "Lock wait timeout 위험",
				s2Desc: "대기 한도를 넘기며 불필요한 잠금 대기 예외가 발생합니다.",
				txPercent: 100,
				txBad: true,
				connPercent: 100,
				connBad: true,
				caption: "외부 도서 서버 응답을 기다리는 시간 내내 DB 트랜잭션과 커넥션이 열린 채로 묶여 DB 전반에 부담을 줍니다.",
			},
			{
				phase: "3/3 · 배치 종료 후 전체 커밋",
				s1Pill: "COMMIT",
				s1Tone: "neutral",
				s1Title: "전체 작업 종료 후에야 해제",
				s1Desc: "중간에 예외가 나면 앞서 처리한 도서까지 함께 롤백됩니다.",
				midPill: "잠금 해제",
				midTone: "neutral",
				midTitle: "행 잠금 반납",
				midDesc: "트랜잭션 종료와 함께 비로소 잠금이 풀립니다.",
				s2Pill: "대기 해제",
				s2Tone: "neutral",
				s2Title: "뒤늦게 쿼리 진입",
				s2Desc: "별도 완료 상태 확인이 없으면 연이어 실행될 여지가 남습니다.",
				txPercent: 10,
				txBad: false,
				connPercent: 10,
				connBad: false,
				caption: "짧은 재고 차감에는 확실하지만, 외부 HTTP 호출이 반복되는 배치에는 맞지 않아 후보에서 제외했습니다.",
			},
		],
	},
	redis: {
		title: "Redis 기반 분산 락 (TTL 키 선점) 동작 흐름",
		subtitle: "DB 트랜잭션과 완전히 분리되어 깔끔하게 동작하지만, 배치 하나를 위해 별도 인메모리 인프라를 운영해야 합니다.",
		statLabel: "1차 검토 결과",
		statValue: "보류 (인프라 비용)",
		statTone: "neutral",
		midName: "Redis 인메모리 노드",
		steps: [
			{
				phase: "1/3 · 만료 시간(TTL)을 가진 인메모리 키 선점",
				s1Pill: "선점 성공",
				s1Tone: "good",
				s1Title: "SET lock_key NX PX",
				s1Desc: "DB 커넥션을 쓰지 않고 인메모리에서 즉시 잠금을 잡습니다.",
				midPill: "TTL 활성",
				midTone: "good",
				midTitle: "메모리에 잠금 키 보관",
				midDesc: "만료 시간이 함께 기록되어 영구 고착을 방지합니다.",
				s2Pill: "즉시 스킵",
				s2Tone: "neutral",
				s2Title: "선점 실패 확인 후 종료",
				s2Desc: "대기하지 않고 해당 스케줄 주기를 건너뜁니다.",
				txPercent: 0,
				txBad: false,
				connPercent: 0,
				connBad: false,
				caption: "잠금 획득과 경쟁 서버 차단이 모두 인메모리에서 밀리초 단위로 끝납니다.",
			},
			{
				phase: "2/3 · 외부 API 호출 및 도서별 짧은 트랜잭션 저장",
				s1Pill: "건별 짧은 TX",
				s1Tone: "good",
				s1Title: "외부 호출과 DB 저장 분리",
				s1Desc: "도서 1권을 저장할 때만 커넥션을 잠깐 빌리고 반납합니다.",
				midPill: "Watchdog 갱신",
				midTone: "neutral",
				midTitle: "별도 노드 고가용성 관리 필요",
				midDesc: "마스터 장애로 복제본 승격(페일오버) 시 락 유실 대비가 필요합니다.",
				s2Pill: "유휴",
				s2Tone: "neutral",
				s2Title: "중복 실행 없음",
				s2Desc: "다음 스케줄 시각까지 대기합니다.",
				txPercent: 18,
				txBad: false,
				connPercent: 18,
				connBad: false,
				caption: "DB 자원 효율은 좋지만, 하루 한 번 도는 배치 때문에 Redis 클러스터·센티넬 구성과 페일오버까지 관리하는 부담이 따릅니다.",
			},
			{
				phase: "3/3 · 작업 완료 후 잠금 키 삭제",
				s1Pill: "해제 완료",
				s1Tone: "good",
				s1Title: "소유자 검증 후 키 삭제",
				s1Desc: "Lua 스크립트로 본인이 잡은 키만 안전하게 제거합니다.",
				midPill: "비어 있음",
				midTone: "neutral",
				midTitle: "잠금 해제 (다운 시 TTL 만료)",
				midDesc: "온라인 대규모 경합이라면 가장 유력한 구조입니다.",
				s2Pill: "유휴",
				s2Tone: "neutral",
				s2Title: "대기 중",
				s2Desc: "다음 주기 대기",
				txPercent: 0,
				txBad: false,
				connPercent: 0,
				connBad: false,
				caption: "초당 수천 건이 몰리는 API 경합에는 적합하지만, 하루 한 번 도는 내부 배치에는 현재 규모 대비 과한 구성이라 판단했습니다.",
			},
		],
	},
	named: {
		title: "MySQL Named Lock (GET_LOCK / RELEASE_LOCK) 동작 흐름",
		subtitle: "추가 인프라 없이 문자열 이름에 잠금을 걸며, 내부 도서 저장 트랜잭션이 커밋되어도 잠금이 유지됩니다.",
		statLabel: "1차 검토 결과",
		statValue: "1차 채택",
		statTone: "good",
		midName: "MySQL 서버 (이름 잠금)",
		steps: [
			{
				phase: "1/3 · GET_LOCK('new_book_import', 0) 호출",
				s1Pill: "1 반환 (성공)",
				s1Tone: "good",
				s1Title: "잠금 전용 커넥션에서 획득",
				s1Desc: "대기 시간 0초로 호출해 '1'을 반환받고 배치를 시작합니다.",
				midPill: "세션 귀속",
				midTone: "good",
				midTitle: "'new_book_import' 이름 잠금",
				midDesc: "테이블 행이 아니라 호출한 DB 세션(커넥션)에 잠금이 묶입니다.",
				s2Pill: "0 반환 (스킵)",
				s2Tone: "neutral",
				s2Title: "타임아웃 0초 → 즉시 종료",
				s2Desc: "이미 잠긴 이름임을 확인하고 '0'을 받아 조용히 물러납니다.",
				txPercent: 0,
				txBad: false,
				connPercent: 100,
				connBad: false,
				caption: "기존 MySQL만으로 분산 잠금이 동작합니다. 1을 받은 서버만 진입하고 0을 받은 서버는 대기 없이 종료됩니다.",
			},
			{
				phase: "2/3 · 외부 API 호출 + 별도 트랜잭션으로 도서 건별 커밋",
				s1Pill: "건별 커밋 성공",
				s1Tone: "good",
				s1Title: "도서 저장 TX와 잠금 세션 분리",
				s1Desc: "저장 트랜잭션이 수백 번 커밋·롤백돼도 이름 잠금은 유지됩니다.",
				midPill: "세션 유지 중",
				midTone: "good",
				midTitle: "트랜잭션과 독립적으로 유지",
				midDesc: "단, 잠금을 쥔 커넥션 1개는 끝날 때까지 풀에 반납할 수 없습니다.",
				s2Pill: "유휴",
				s2Tone: "neutral",
				s2Title: "중복 호출 없음",
				s2Desc: "1번 세션이 살아 있는 동안 진입하지 않습니다.",
				txPercent: 20,
				txBad: false,
				connPercent: 100,
				connBad: false,
				caption: "비관적 락과 달리 내부 도서 저장 트랜잭션을 짧게 끊어 커밋할 수 있어 정상 흐름에서는 아주 깔끔하게 동작합니다.",
			},
			{
				phase: "3/3 · 동일 커넥션에서 RELEASE_LOCK('new_book_import') 호출",
				s1Pill: "1 반환 (해제)",
				s1Tone: "good",
				s1Title: "획득했던 바로 그 세션에서 해제",
				s1Desc: "다른 커넥션에서 호출하면 0이 반환되어 풀리지 않으므로 동일 세션을 보장해야 합니다.",
				midPill: "잠금 반납",
				midTone: "neutral",
				midTitle: "명시적 해제 후 커넥션 반환",
				midDesc: "정상 종료 시나리오에서는 추가 인프라 없이 원하는 목표를 달성합니다.",
				s2Pill: "유휴",
				s2Tone: "neutral",
				s2Title: "다음 주기 대기",
				s2Desc: "정상 대기",
				txPercent: 0,
				txBad: false,
				connPercent: 0,
				connBad: false,
				caption: "주의할 점은 트랜잭션이 끝나도 자동 해제되지 않으며 반드시 GET_LOCK을 호출한 동일 커넥션에서 RELEASE_LOCK을 호출해야 한다는 점입니다.",
			},
		],
	},
};

function toneClass(base: string, tone: "good" | "bad" | "neutral") {
	if (tone === "good") return `${base} ${base}--good`;
	if (tone === "bad") return `${base} ${base}--bad`;
	return base;
}

export default function SingleLockMechanismMotion({ kind }: { kind: LockKind }) {
	const spec = SPECS[kind];
	const [idx, setIdx] = useState(0);

	useEffect(() => {
		const timer = window.setInterval(() => {
			setIdx((prev) => (prev + 1) % 3);
		}, 2700);
		return () => window.clearInterval(timer);
	}, []);

	const step = spec.steps[idx];

	return (
		<div className="bv-sim" role="img" aria-label={spec.title}>
			<div className="bv-sim__top">
				<div>
					<p className="bv-sim__title">{spec.title}</p>
					<p className="bv-sim__subtitle">{spec.subtitle}</p>
				</div>
				<div className="bv-sim__stat">
					<span className="bv-sim__stat-label">{spec.statLabel}</span>
					<span
						className={
							spec.statTone === "good"
								? "bv-sim__stat-value bv-sim__stat-value--good"
								: spec.statTone === "bad"
									? "bv-sim__stat-value bv-sim__stat-value--bad"
									: "bv-sim__stat-value"
						}
					>
						{spec.statValue}
					</span>
				</div>
			</div>

			<div className="bv-sim__stage">
				<div
					style={{
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						gap: "0.5rem",
						marginBottom: "0.75rem",
						paddingBottom: "0.55rem",
						borderBottom: "1px solid var(--bv-border)",
					}}
				>
					<span style={{ fontSize: "0.8125rem", fontWeight: 700, color: "var(--bv-ink)" }}>
						{step.phase}
					</span>
					<div style={{ display: "flex", gap: "0.35rem", alignItems: "center" }}>
						{[0, 1, 2].map((dot) => (
							<span
								key={dot}
								style={{
									display: "inline-block",
									width: dot === idx ? "20px" : "7px",
									height: "7px",
									borderRadius: "999px",
									background:
										dot === idx
											? spec.statTone === "bad"
												? "var(--bv-bad)"
												: "var(--bv-good)"
											: "var(--bv-border-strong)",
									transition: "all 0.3s ease",
								}}
							/>
						))}
					</div>
				</div>

				<div className="bv-sim__grid">
					<div className={toneClass("bv-sim__panel", step.s1Tone)}>
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">1번 인스턴스</span>
							<span className={toneClass("bv-sim__pill", step.s1Tone)}>{step.s1Pill}</span>
						</div>
						<div style={{ fontSize: "0.82rem", fontWeight: 700, marginBottom: "0.22rem" }}>
							{step.s1Title}
						</div>
						<div className="bv-sim__panel-body">{step.s1Desc}</div>
					</div>

					<div className={toneClass("bv-sim__panel", step.midTone)}>
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">{spec.midName}</span>
							<span className={toneClass("bv-sim__pill", step.midTone)}>{step.midPill}</span>
						</div>
						<div style={{ fontSize: "0.82rem", fontWeight: 700, marginBottom: "0.22rem" }}>
							{step.midTitle}
						</div>
						<div className="bv-sim__panel-body">{step.midDesc}</div>
					</div>

					<div className={toneClass("bv-sim__panel", step.s2Tone)}>
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">2번 인스턴스</span>
							<span className={toneClass("bv-sim__pill", step.s2Tone)}>{step.s2Pill}</span>
						</div>
						<div style={{ fontSize: "0.82rem", fontWeight: 700, marginBottom: "0.22rem" }}>
							{step.s2Title}
						</div>
						<div className="bv-sim__panel-body">{step.s2Desc}</div>
					</div>
				</div>

				<div
					style={{
						marginTop: "0.75rem",
						padding: "0.6rem 0.8rem",
						borderRadius: "10px",
						background: "var(--bv-node)",
						border: "1px solid var(--bv-border)",
						display: "grid",
						gap: "0.35rem",
					}}
				>
					<div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
						<span
							style={{
								width: "84px",
								flexShrink: 0,
								fontSize: "0.73rem",
								fontWeight: 600,
								color: "var(--bv-muted)",
							}}
						>
							DB 트랜잭션
						</span>
						<div className="bv-sim__bar-track" style={{ marginTop: 0, flex: 1 }}>
							<div
								className={`bv-sim__bar-fill ${step.txBad ? "bv-sim__bar-fill--bad" : ""}`}
								style={{ width: `${step.txPercent}%` }}
							/>
						</div>
					</div>
					<div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
						<span
							style={{
								width: "84px",
								flexShrink: 0,
								fontSize: "0.73rem",
								fontWeight: 600,
								color: "var(--bv-muted)",
							}}
						>
							DB 커넥션
						</span>
						<div className="bv-sim__bar-track" style={{ marginTop: 0, flex: 1 }}>
							<div
								className={`bv-sim__bar-fill ${
									step.connBad
										? "bv-sim__bar-fill--bad"
										: step.connPercent === 100
											? "bv-sim__bar-fill--neutral"
											: ""
								}`}
								style={{ width: `${step.connPercent}%` }}
							/>
						</div>
					</div>
				</div>
			</div>

			<div
				className={
					spec.statTone === "bad" && idx === 1
						? "bv-sim__log bv-sim__log--bad"
						: spec.statTone === "good" && idx === 1
							? "bv-sim__log bv-sim__log--good"
							: "bv-sim__log"
				}
			>
				{step.caption}
			</div>
		</div>
	);
}
