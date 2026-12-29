import React, { useEffect, useState } from "react";

type CandidateType = "pessimistic" | "redis" | "named";

const CANDIDATES: Record<
	CandidateType,
	{
		tabLabel: string;
		verdict: string;
		verdictTone: "good" | "bad" | "neutral";
		targetTitle: string;
		targetBadge: string;
		lockSubject: string;
		txLifecycle: string;
		infraCost: string;
		steps: {
			title: string;
			s1Status: string;
			s1Detail: string;
			lockStatus: string;
			lockDetail: string;
			s2Status: string;
			s2Detail: string;
			txBarLabel: string;
			txHoldFull: boolean;
			connHoldFull: boolean;
			log: string;
		}[];
	}
> = {
	pessimistic: {
		tabLabel: "비관적 락 (FOR UPDATE)",
		verdict: "배치 부적합 (장기 트랜잭션)",
		verdictTone: "bad",
		targetTitle: "MySQL 테이블 데이터 행",
		targetBadge: "SELECT ... FOR UPDATE",
		lockSubject: "특정 데이터 행 (Row Lock)",
		txLifecycle: "트랜잭션이 끝날 때까지 묶임",
		infraCost: "추가 인프라 없음 (기존 MySQL)",
		steps: [
			{
				title: "1단계 · 행 잠금 획득",
				s1Status: "트랜잭션 시작 · 행 잠금",
				s1Detail: "배치 상태 행에 SELECT ... FOR UPDATE 실행",
				lockStatus: "트랜잭션에 귀속된 행 잠금",
				lockDetail: "커밋하거나 롤백하는 순간 잠금이 즉시 풀립니다.",
				s2Status: "행 잠금 대기 (Blocked)",
				s2Detail: "같은 행의 잠금이 풀릴 때까지 쿼리 대기",
				txBarLabel: "트랜잭션 열림 · 커넥션 점유 시작",
				txHoldFull: true,
				connHoldFull: true,
				log: "1번 인스턴스가 트랜잭션을 열고 특정 행을 배타적으로 잠급니다. 문제는 이 잠금이 '트랜잭션 수명'과 완전히 묶여 있다는 점입니다.",
			},
			{
				title: "2단계 · 외부 도서 API 순차 호출",
				s1Status: "외부 HTTP 호출 중 (TX 유지 강제)",
				s1Detail: "도서 정보를 건별로 저장하되 큰 트랜잭션을 닫을 수 없음",
				lockStatus: "장기 트랜잭션 + 커넥션 고정 점유",
				lockDetail: "중간에 커밋하면 행 잠금이 풀려 배치 전체를 한 TX로 묶어야 합니다.",
				s2Status: "대기 또는 타임아웃 실패",
				s2Detail: "Lock wait timeout exceeded 발생 위험",
				txBarLabel: "외부 HTTP 대기 내내 트랜잭션 · Undo 로그 · 커넥션 유지",
				txHoldFull: true,
				connHoldFull: true,
				log: "외부 도서 API 응답을 기다리는 내내 트랜잭션을 닫지 못합니다. 짧은 재고 차감에는 적합하지만 외부 I/O가 반복되는 배치에는 DB 부담이 큽니다.",
			},
			{
				title: "3단계 · 전체 커밋 및 잠금 해제",
				s1Status: "COMMIT 후 잠금 해제",
				s1Detail: "배치 전체가 끝나야 트랜잭션 종료 및 커넥션 반납",
				lockStatus: "잠금 해제됨",
				lockDetail: "중간 실패 시 그동안 저장한 도서까지 통째로 롤백될 위험이 있습니다.",
				s2Status: "뒤늦게 잠금 획득",
				s2Detail: "별도 완료 체크가 없으면 이어서 중복 실행될 여지 존재",
				txBarLabel: "배치 종료 시점에야 트랜잭션 닫힘",
				txHoldFull: false,
				connHoldFull: false,
				log: "결론: 트랜잭션과 잠금이 한 몸이라 건별 커밋이 불가능하고 외부 네트워크 대기 시간이 그대로 DB 트랜잭션 길이로 전이되어 제외했습니다.",
			},
		],
	},
	redis: {
		tabLabel: "Redis 분산 락 (TTL)",
		verdict: "현 규모 대비 인프라 과잉",
		verdictTone: "neutral",
		targetTitle: "별도 Redis 인메모리 노드",
		targetBadge: "SET key NX PX",
		lockSubject: "인메모리 키 + 만료 시간 (TTL)",
		txLifecycle: "DB 트랜잭션·커넥션과 완전 분리",
		infraCost: "Redis 구축 및 페일오버 운영 필요",
		steps: [
			{
				title: "1단계 · 인메모리 키 선점",
				s1Status: "락 키 선점 성공",
				s1Detail: "SET batch:new_book NX PX(만료시간) 원자적 획득",
				lockStatus: "Redis 메모리에 잠금 키 보관",
				lockDetail: "MySQL 커넥션을 전혀 쓰지 않고 밀리초 단위로 선점합니다.",
				s2Status: "선점 실패 · 즉시 종료",
				s2Detail: "키가 이미 존재하므로 대기 없이 스킵",
				txBarLabel: "MySQL 트랜잭션·커넥션 점유 없음",
				txHoldFull: false,
				connHoldFull: false,
				log: "1번 인스턴스가 Redis 메모리에 만료 시간(TTL)이 달린 잠금 키를 선점합니다. 2번 인스턴스는 즉시 확인하고 물러납니다.",
			},
			{
				title: "2단계 · 외부 API 호출 + 건별 짧은 저장",
				s1Status: "외부 API 호출 · 도서별 짧은 TX",
				s1Detail: "DB 커넥션은 도서 1권을 INSERT할 때만 잠깐 빌리고 반납",
				lockStatus: "TTL 유지 (Redisson Watchdog 갱신)",
				lockDetail: "다만 마스터 장애로 복제본 승격(페일오버) 시 락 유실 가능성을 고려해야 합니다.",
				s2Status: "유휴 상태",
				s2Detail: "중복 API 호출 없음",
				txBarLabel: "도서 1권 저장 시에만 짧은 TX 반복 (커넥션 풀 여유)",
				txHoldFull: false,
				connHoldFull: false,
				log: "동작 자체는 깔끔합니다. 초당 수천 건이 몰리는 온라인 API 경합이라면 가장 유력하지만, 하루 한 번 도는 배치 하나 때문에 잠금용 Redis 고가용성 구성을 관리해야 합니다.",
			},
			{
				title: "3단계 · 잠금 키 삭제 (또는 TTL 만료)",
				s1Status: "작업 완료 · DEL 키 해제",
				s1Detail: "본인 소유 토큰 확인 후 안전하게 키 삭제",
				lockStatus: "비어 있음 (서버 다운 시에도 TTL 만료)",
				lockDetail: "인프라가 이미 갖춰져 있다면 훌륭하지만 관리 포인트가 하나 더 늘어납니다.",
				s2Status: "대기 중",
				s2Detail: "다음 스케줄 주기 대기",
				txBarLabel: "추가 인메모리 인프라 운영 비용 발생",
				txHoldFull: false,
				connHoldFull: false,
				log: "결론: 기술적으로는 적합하지만, 하루 한 번 실행되는 내부 수집 배치를 잠그기 위해 별도 저장소와 페일오버까지 운영하는 것은 과하다고 판단했습니다.",
			},
		],
	},
	named: {
		tabLabel: "MySQL Named Lock (1차 선택)",
		verdict: "1차 채택 (추가 인프라 없이 TX 분리)",
		verdictTone: "good",
		targetTitle: "MySQL 서버 메모리 (이름 잠금)",
		targetBadge: "GET_LOCK('name', 0)",
		lockSubject: "테이블 행이 아닌 '문자열 이름' (세션 귀속)",
		txLifecycle: "내부 도서 저장 TX가 커밋돼도 잠금 유지",
		infraCost: "추가 인프라 없음 (기존 MySQL 그대로)",
		steps: [
			{
				title: "1단계 · 문자열 이름으로 잠금 선점",
				s1Status: "GET_LOCK → 1 (획득 성공)",
				s1Detail: "SELECT GET_LOCK('new_book_import', 0) 호출",
				lockStatus: "'new_book_import' 잠금 (세션 A 소유)",
				lockDetail: "테이블 행을 잠그지 않고 이름표 자체를 현재 DB 세션이 쥡니다.",
				s2Status: "GET_LOCK → 0 (즉시 종료)",
				s2Detail: "대기 시간 0초로 호출해 실패 즉시 조용히 스킵",
				txBarLabel: "잠금 전용 세션 1개 연결 (일반 트랜잭션과 분리)",
				txHoldFull: false,
				connHoldFull: true,
				log: "기존 MySQL에서 문자열 이름 하나로 잠금을 바로 획득합니다. 2번 서버는 0을 반환받고 대기 없이 빠져나갑니다.",
			},
			{
				title: "2단계 · 외부 API 호출 + 도서별 개별 커밋",
				s1Status: "도서별 짧은 TX 수백~수천 번 커밋!",
				s1Detail: "내부 저장 트랜잭션이 커밋·롤백돼도 네임드 락은 풀리지 않음",
				lockStatus: "세션 A가 잠금 계속 유지",
				lockDetail: "트랜잭션과 독립적이라 비관적 락의 장기 트랜잭션 문제를 피합니다.",
				s2Status: "유휴 상태",
				s2Detail: "중복 호출 없음",
				txBarLabel: "도서 저장 TX는 짧게 커밋 · 단, 잠금용 세션 1개는 계속 유지",
				txHoldFull: false,
				connHoldFull: true,
				log: "비관적 락과 달리 내부에서 도서 1권씩 짧은 트랜잭션을 커밋해도 잠금이 풀리지 않습니다. Redis 없이도 원하던 동작이 깔끔하게 돌아갑니다.",
			},
			{
				title: "3단계 · 명시적 RELEASE_LOCK 반납",
				s1Status: "RELEASE_LOCK → 1 (정상 해제)",
				s1Detail: "try-finally 블록에서 동일 세션으로 잠금 반납",
				lockStatus: "잠금 해제 완료",
				lockDetail: "정상 흐름에서는 완벽해 보였지만, '세션 귀속'이라는 숨은 복병이 남아 있었습니다.",
				s2Status: "대기 중",
				s2Detail: "다음 스케줄 주기 대기",
				txBarLabel: "잠금 해제 후 커넥션 풀 반납",
				txHoldFull: false,
				connHoldFull: false,
				log: "결론: 추가 인프라 없이 트랜잭션 분리까지 만족해 1차 방식으로 채택했습니다. 적어도 '정상 종료'만 일어나는 환경에서는 아무 문제가 없어 보였습니다.",
			},
		],
	},
};

export default function LockCandidatesAnimator() {
	const [selected, setSelected] = useState<CandidateType>("pessimistic");
	const [stepIdx, setStepIdx] = useState<number>(0);
	const [playing, setPlaying] = useState<boolean>(true);

	useEffect(() => {
		if (!playing) return;
		const timer = window.setInterval(() => {
			setStepIdx((prev) => (prev + 1) % 3);
		}, 2600);
		return () => window.clearInterval(timer);
	}, [playing, selected]);

	const selectMode = (next: CandidateType) => {
		setSelected(next);
		setStepIdx(0);
		setPlaying(true);
	};

	const cfg = CANDIDATES[selected];
	const cur = cfg.steps[stepIdx];

	return (
		<div className="bv-sim" role="region" aria-label="배치 중복 실행 방지 잠금 방식 동작 비교 애니메이션">
			<div className="bv-sim__top">
				<div>
					<div className="bv-sim__eyebrow">
						<span className="bv-sim__dot" /> Animated Mechanism
					</div>
					<p className="bv-sim__title">검토한 잠금 방식들이 배치 실행 중에 동작하는 모습</p>
					<p className="bv-sim__subtitle">
						각 방식을 눌러 잠금이 어디에 걸리는지와 외부 API 호출 중 트랜잭션이 어떻게 유지되는지 비교해 보세요.
					</p>
				</div>
				<div className="bv-sim__stat">
					<span className="bv-sim__stat-label">1차 검토 판단</span>
					<span
						className={`bv-sim__stat-value ${
							cfg.verdictTone === "good"
								? "bv-sim__stat-value--good"
								: cfg.verdictTone === "bad"
									? "bv-sim__stat-value--bad"
									: ""
						}`}
					>
						{cfg.verdict}
					</span>
				</div>
			</div>

			<div className="bv-sim__toolbar">
				<div className="bv-sim__modes" role="tablist" aria-label="잠금 후보 선택">
					{(Object.keys(CANDIDATES) as CandidateType[]).map((key) => {
						const item = CANDIDATES[key];
						const isCurrent = selected === key;
						const activeClass = isCurrent
							? item.verdictTone === "good"
								? "is-active-good"
								: item.verdictTone === "bad"
									? "is-active-bad"
									: "is-active"
							: "";
						return (
							<button
								key={key}
								type="button"
								role="tab"
								aria-selected={isCurrent}
								className={`bv-sim__mode ${activeClass}`}
								onClick={() => selectMode(key)}
							>
								{item.tabLabel}
							</button>
						);
					})}
				</div>

				<div className="bv-sim__actions">
					{[0, 1, 2].map((idx) => (
						<button
							key={idx}
							type="button"
							className={`bv-sim__btn ${stepIdx === idx ? "bv-sim__btn--primary" : ""}`}
							onClick={() => {
								setPlaying(false);
								setStepIdx(idx);
							}}
						>
							{idx + 1}단계
						</button>
					))}
					<button
						type="button"
						className="bv-sim__btn bv-sim__btn--ghost"
						onClick={() => setPlaying((p) => !p)}
					>
						{playing ? "일시정지" : "자동 재생"}
					</button>
				</div>
			</div>

			<div className="bv-sim__stage">
				<div
					style={{
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						gap: "0.5rem",
						flexWrap: "wrap",
						marginBottom: "0.75rem",
						paddingBottom: "0.6rem",
						borderBottom: "1px solid var(--bv-border)",
					}}
				>
					<span style={{ fontSize: "0.82rem", fontWeight: 700, color: "var(--bv-ink)" }}>
						{cur.title}
					</span>
					<div style={{ display: "flex", gap: "0.35rem", alignItems: "center" }}>
						{[0, 1, 2].map((i) => (
							<span
								key={i}
								style={{
									display: "inline-block",
									width: i === stepIdx ? "22px" : "8px",
									height: "8px",
									borderRadius: "999px",
									background:
										i === stepIdx
											? cfg.verdictTone === "bad"
												? "var(--bv-bad)"
												: "var(--bv-good)"
											: "var(--bv-border-strong)",
									transition: "all 0.25s ease",
								}}
							/>
						))}
					</div>
				</div>

				<div className="bv-sim__grid">
					<div
						className={`bv-sim__panel ${
							stepIdx === 1 && selected === "pessimistic"
								? "bv-sim__panel--bad"
								: stepIdx <= 1
									? "bv-sim__panel--good"
									: ""
						}`}
					>
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">1번 인스턴스 (실행)</span>
							<span
								className={`bv-sim__pill ${
									stepIdx === 1 && selected === "pessimistic"
										? "bv-sim__pill--bad"
										: "bv-sim__pill--good"
								}`}
							>
								Step {stepIdx + 1}
							</span>
						</div>
						<div
							style={{
								fontSize: "0.82rem",
								fontWeight: 700,
								color: "var(--bv-ink)",
								marginBottom: "0.25rem",
							}}
						>
							{cur.s1Status}
						</div>
						<div className="bv-sim__panel-body">{cur.s1Detail}</div>
					</div>

					<div
						className={`bv-sim__panel ${
							cfg.verdictTone === "bad" && stepIdx === 1
								? "bv-sim__panel--bad"
								: cfg.verdictTone === "good" && stepIdx < 2
									? "bv-sim__panel--good"
									: ""
						}`}
					>
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">{cfg.targetTitle}</span>
							<span className="bv-sim__pill">{cfg.targetBadge}</span>
						</div>
						<div
							style={{
								fontSize: "0.82rem",
								fontWeight: 700,
								color: "var(--bv-ink)",
								marginBottom: "0.25rem",
							}}
						>
							{cur.lockStatus}
						</div>
						<div className="bv-sim__panel-body">{cur.lockDetail}</div>
					</div>

					<div
						className={`bv-sim__panel ${
							selected === "pessimistic" && stepIdx < 2 ? "bv-sim__panel--bad" : ""
						}`}
					>
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">2번 인스턴스 (경합)</span>
							<span
								className={`bv-sim__pill ${
									selected === "pessimistic" && stepIdx < 2 ? "bv-sim__pill--bad" : ""
								}`}
							>
								{selected === "pessimistic" && stepIdx < 2 ? "블로킹 대기" : "즉시 스킵"}
							</span>
						</div>
						<div
							style={{
								fontSize: "0.82rem",
								fontWeight: 700,
								color: "var(--bv-ink)",
								marginBottom: "0.25rem",
							}}
						>
							{cur.s2Status}
						</div>
						<div className="bv-sim__panel-body">{cur.s2Detail}</div>
					</div>
				</div>

				<div
					style={{
						marginTop: "0.8rem",
						padding: "0.7rem 0.85rem",
						borderRadius: "10px",
						background: "var(--bv-node)",
						border: "1px solid var(--bv-border)",
					}}
				>
					<div
						style={{
							display: "flex",
							justifyContent: "space-between",
							alignItems: "center",
							gap: "0.5rem",
							flexWrap: "wrap",
							fontSize: "0.76rem",
							marginBottom: "0.4rem",
						}}
					>
						<span style={{ fontWeight: 700, color: "var(--bv-ink)" }}>
							외부 API 호출 구간에서의 DB 자원 점유
						</span>
						<span style={{ color: "var(--bv-muted)", fontWeight: 600 }}>{cur.txBarLabel}</span>
					</div>

					<div style={{ display: "grid", gap: "0.38rem" }}>
						<div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
							<span
								style={{
									width: "86px",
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
									className={`bv-sim__bar-fill ${
										cur.txHoldFull ? "bv-sim__bar-fill--bad" : ""
									}`}
									style={{
										width:
											selected === "pessimistic"
												? stepIdx < 2
													? "100%"
													: "12%"
												: stepIdx === 1
													? "22%"
													: "0%",
									}}
								/>
							</div>
						</div>
						<div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
							<span
								style={{
									width: "86px",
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
										cur.connHoldFull
											? selected === "pessimistic"
												? "bv-sim__bar-fill--bad"
												: "bv-sim__bar-fill--neutral"
											: ""
									}`}
									style={{
										width: cur.connHoldFull
											? "100%"
											: stepIdx === 1 && selected === "redis"
												? "18%"
												: "0%",
									}}
								/>
							</div>
						</div>
					</div>
				</div>
			</div>

			<div
				className={`bv-sim__log ${
					cfg.verdictTone === "bad" && stepIdx === 1
						? "bv-sim__log--bad"
						: cfg.verdictTone === "good" && stepIdx === 1
							? "bv-sim__log--good"
							: ""
				}`}
			>
				{cur.log}
			</div>
		</div>
	);
}
