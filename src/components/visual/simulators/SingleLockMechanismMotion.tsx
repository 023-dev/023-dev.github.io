import React, { useEffect, useState } from "react";

export type LockKind = "pessimistic" | "redis" | "named";

interface DiagramSpec {
	pillTitle: string;
	verdictLabel: string;
	verdictTone: "good" | "bad" | "neutral";
	centerHeader: string;
	centerSub: string;
	stepsTotal: number;
	stepCaptions: string[];
	bottomBannerTone: "good" | "bad" | "neutral";
	bottomBannerText: string;
}

const SPECS: Record<LockKind, DiagramSpec> = {
	pessimistic: {
		pillTitle: "비관적 락 · Pessimistic Locking",
		verdictLabel: "1차 검토: 제외 (장기 트랜잭션)",
		verdictTone: "bad",
		centerHeader: "MySQL 데이터 행",
		centerSub: "Row Lock (트랜잭션 귀속)",
		stepsTotal: 4,
		stepCaptions: [
			"① 1번 인스턴스가 SELECT ... FOR UPDATE로 제어용 행을 잠그며 트랜잭션을 시작합니다.",
			"② 2번 인스턴스도 같은 행에 접근하지만 이미 행이 잠겨 있어 쿼리가 블로킹 대기(WAIT)에 들어갑니다.",
			"③ 1번이 외부 도서 API를 순차 호출합니다. 중간에 커밋하면 잠금이 풀리므로 배치 내내 트랜잭션을 닫지 못합니다.",
			"④ 배치가 모두 끝나 COMMIT해야 비로소 잠금이 풀리며, 긴 대기 동안 타임아웃과 DB 부하가 누적됩니다.",
		],
		bottomBannerTone: "bad",
		bottomBannerText:
			"⚠ 잠금 수명 = 트랜잭션 수명 · 외부 HTTP 응답을 기다리는 내내 DB 트랜잭션과 커넥션이 열려 있어야 합니다",
	},
	redis: {
		pillTitle: "Redis 분산 락 · In-Memory TTL Lock",
		verdictLabel: "1차 검토: 보류 (추가 인프라 운영)",
		verdictTone: "neutral",
		centerHeader: "별도 Redis 노드",
		centerSub: "인메모리 Key + 만료 시간(TTL)",
		stepsTotal: 4,
		stepCaptions: [
			"① 1번 인스턴스가 SET lock_key NX PX 명령으로 만료 시간(TTL)이 달린 잠금 키를 인메모리에서 선점합니다.",
			"② 2번 인스턴스는 키가 이미 존재하는 것을 즉시 확인하고 블로킹 대기 없이 해당 주기를 건너뜁니다.",
			"③ DB 트랜잭션과 분리되어 있어, 도서 1권을 저장할 때만 MySQL에 짧은 트랜잭션을 열고 바로 커밋합니다.",
			"④ 배치 완료 후 본인 소유 키를 삭제합니다. 동작은 깔끔하지만 배치 하나를 위해 Redis 고가용성 구성이 필요합니다.",
		],
		bottomBannerTone: "neutral",
		bottomBannerText:
			"ℹ DB 트랜잭션과 분리되어 동작은 깔끔하지만, 하루 한 번 도는 배치 하나 때문에 별도 Redis와 페일오버를 운영해야 합니다",
	},
	named: {
		pillTitle: "MySQL 네임드 락 · Named Lock (GET_LOCK)",
		verdictLabel: "1차 검토: 채택 (추가 인프라 없이 TX 분리)",
		verdictTone: "good",
		centerHeader: "MySQL 서버 · 이름 잠금",
		centerSub: "'new_book_import' (세션 귀속)",
		stepsTotal: 4,
		stepCaptions: [
			"① 1번 인스턴스가 잠금 전용 커넥션에서 GET_LOCK('new_book_import', 0)을 호출해 1(성공)을 반환받습니다.",
			"② 동시에 진입한 2번 인스턴스는 대기 시간 0초 조건에 따라 즉시 0(실패)을 반환받고 조용히 종료합니다.",
			"③ 도서 저장은 별도 커넥션의 짧은 트랜잭션으로 건별 COMMIT하며, 그 동안에도 이름 잠금은 풀리지 않고 유지됩니다.",
			"④ 배치가 끝나면 처음 잠금을 잡았던 바로 그 커넥션에서 RELEASE_LOCK을 호출해 1(해제)을 확인하고 반납합니다.",
		],
		bottomBannerTone: "good",
		bottomBannerText:
			"✓ 기존 MySQL만으로 동작하며 도서별 짧은 COMMIT이 가능해 1차 채택 (단, 배치가 끝날 때까지 잠금 세션 1개를 유지)",
	},
};

export default function SingleLockMechanismMotion({ kind }: { kind: LockKind }) {
	const spec = SPECS[kind];
	const [activeStep, setActiveStep] = useState(0);

	useEffect(() => {
		const timer = window.setInterval(() => {
			setActiveStep((prev) => (prev + 1) % spec.stepsTotal);
		}, 2500);
		return () => window.clearInterval(timer);
	}, [spec.stepsTotal]);

	const op = (step: number) => (activeStep === step ? 1 : activeStep > step ? 0.86 : 0.34);
	const isCur = (step: number) => activeStep === step;

	return (
		<div className="bv-sim" role="img" aria-label={`${spec.pillTitle} 시퀀스 다이어그램`}>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					gap: "0.75rem",
					flexWrap: "wrap",
					marginBottom: "0.9rem",
				}}
			>
				<span
					style={{
						display: "inline-flex",
						alignItems: "center",
						padding: "0.3rem 0.85rem",
						borderRadius: "999px",
						background: "var(--bv-ink)",
						color: "var(--bv-node)",
						fontSize: "0.8rem",
						fontWeight: 700,
						letterSpacing: "-0.01em",
					}}
				>
					{spec.pillTitle}
				</span>

				<span
					className={`bv-sim__pill ${
						spec.verdictTone === "good"
							? "bv-sim__pill--good"
							: spec.verdictTone === "bad"
								? "bv-sim__pill--bad"
								: ""
					}`}
					style={{ fontSize: "0.75rem", padding: "0.22rem 0.65rem" }}
				>
					{spec.verdictLabel}
				</span>
			</div>

			<div
				className="bv-sim__stage"
				style={{ padding: "0.95rem 0.85rem 0.8rem", overflowX: "auto" }}
			>
				{kind === "pessimistic" && (
					<svg
						className="bv-svg"
						viewBox="0 0 720 356"
						style={{ minWidth: "560px" }}
						aria-hidden="true"
					>
						<defs>
							<marker
								id="arr-pess-ink"
								viewBox="0 0 10 10"
								refX="8"
								refY="5"
								markerWidth="6"
								markerHeight="6"
								orient="auto-start-reverse"
							>
								<path d="M 0 1 L 10 5 L 0 9 z" fill="var(--bv-ink)" />
							</marker>
							<marker
								id="arr-pess-bad"
								viewBox="0 0 10 10"
								refX="8"
								refY="5"
								markerWidth="6"
								markerHeight="6"
								orient="auto-start-reverse"
							>
								<path d="M 0 1 L 10 5 L 0 9 z" fill="var(--bv-bad)" />
							</marker>
							<marker
								id="arr-pess-muted"
								viewBox="0 0 10 10"
								refX="8"
								refY="5"
								markerWidth="6"
								markerHeight="6"
								orient="auto-start-reverse"
							>
								<path d="M 0 1 L 10 5 L 0 9 z" fill="var(--bv-muted)" />
							</marker>
						</defs>

						{/* Top Actor Headers */}
						<rect
							x="28"
							y="8"
							width="184"
							height="46"
							rx="10"
							fill="var(--bv-good-tint)"
							stroke="var(--bv-good-border)"
							strokeWidth="1.4"
						/>
						<text x="120" y="28" textAnchor="middle" fill="var(--bv-ink)" fontSize="12" fontWeight="700">
							1번 인스턴스 (배치 실행)
						</text>
						<text x="120" y="44" textAnchor="middle" fill="var(--bv-good-ink)" fontSize="10.5" fontWeight="600">
							Transaction A
						</text>

						<rect
							x="268"
							y="8"
							width="184"
							height="46"
							rx="10"
							fill="var(--bv-node)"
							stroke="var(--bv-border-strong)"
							strokeWidth="1.4"
						/>
						<text x="360" y="28" textAnchor="middle" fill="var(--bv-ink)" fontSize="12" fontWeight="700">
							{spec.centerHeader}
						</text>
						<text x="360" y="44" textAnchor="middle" fill="var(--bv-muted)" fontSize="10.5" fontWeight="600">
							{spec.centerSub}
						</text>

						<rect
							x="508"
							y="8"
							width="184"
							height="46"
							rx="10"
							fill="var(--bv-node)"
							stroke="var(--bv-border-strong)"
							strokeWidth="1.4"
						/>
						<text x="600" y="28" textAnchor="middle" fill="var(--bv-ink)" fontSize="12" fontWeight="700">
							2번 인스턴스 (동시 스케줄)
						</text>
						<text x="600" y="44" textAnchor="middle" fill="var(--bv-muted)" fontSize="10.5" fontWeight="600">
							Transaction B
						</text>

						{/* Lifelines */}
						<line x1="120" y1="54" x2="120" y2="342" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="360" y1="54" x2="360" y2="342" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="600" y1="54" x2="600" y2="342" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />

						{/* Long TX bar along Instance 1 lifeline */}
						<rect
							x="113"
							y="82"
							width="14"
							height="226"
							rx="4"
							fill="var(--bv-bad-tint)"
							stroke="var(--bv-bad)"
							strokeWidth={isCur(2) ? "2" : "1.3"}
						/>

						{/* Step 1: SELECT FOR UPDATE */}
						<g style={{ opacity: op(0), transition: "opacity 0.35s ease" }}>
							<line
								x1="128"
								y1="86"
								x2="350"
								y2="86"
								stroke="var(--bv-ink)"
								strokeWidth={isCur(0) ? "2.2" : "1.6"}
								markerEnd="url(#arr-pess-ink)"
							/>
							<text x="239" y="79" textAnchor="middle" fill="var(--bv-ink)" fontSize="11" fontWeight="700">
								1. SELECT ... FOR UPDATE
							</text>
							<line
								x1="352"
								y1="112"
								x2="130"
								y2="112"
								stroke="var(--bv-muted)"
								strokeWidth="1.5"
								strokeDasharray="4 3"
								markerEnd="url(#arr-pess-muted)"
							/>
							<text x="239" y="106" textAnchor="middle" fill="var(--bv-good-ink)" fontSize="10.5" fontWeight="700">
								행 배타 잠금 획득 (TX 열림)
							</text>
						</g>

						{/* Step 2: Instance 2 blocked */}
						<g style={{ opacity: op(1), transition: "opacity 0.35s ease" }}>
							<line
								x1="594"
								y1="142"
								x2="370"
								y2="142"
								stroke="var(--bv-bad)"
								strokeWidth={isCur(1) ? "2.2" : "1.6"}
								markerEnd="url(#arr-pess-bad)"
							/>
							<text x="482" y="135" textAnchor="middle" fill="var(--bv-ink)" fontSize="11" fontWeight="700">
								2. SELECT ... FOR UPDATE
							</text>
							<rect
								x="412"
								y="156"
								width="162"
								height="54"
								rx="9"
								fill="var(--bv-bad-tint)"
								stroke="var(--bv-bad)"
								strokeWidth={isCur(1) ? "2" : "1.3"}
							/>
							<text x="493" y="177" textAnchor="middle" fill="var(--bv-bad-ink)" fontSize="11.5" fontWeight="700">
								⏳ WAIT (행 잠금 대기)
							</text>
							<text x="493" y="196" textAnchor="middle" fill="var(--bv-muted)" fontSize="10">
								1번 TX가 끝날 때까지 블로킹
							</text>
						</g>

						{/* Step 3: Long external API loop */}
						<g style={{ opacity: op(2), transition: "opacity 0.35s ease" }}>
							<rect
								x="18"
								y="164"
								width="206"
								height="88"
								rx="10"
								fill="var(--bv-bad-tint)"
								stroke="var(--bv-bad)"
								strokeWidth={isCur(2) ? "2.2" : "1.4"}
							/>
							<text x="121" y="186" textAnchor="middle" fill="var(--bv-bad-ink)" fontSize="11.5" fontWeight="700">
								🔒 하나의 거대한 트랜잭션 고정
							</text>
							<text x="121" y="206" textAnchor="middle" fill="var(--bv-ink)" fontSize="10.5" fontWeight="600">
								3. 외부 도서 API 수천 번 호출
							</text>
							<text x="121" y="223" textAnchor="middle" fill="var(--bv-muted)" fontSize="10">
								중간 COMMIT 시 잠금이 풀려
							</text>
							<text x="121" y="238" textAnchor="middle" fill="var(--bv-bad-ink)" fontSize="10" fontWeight="600">
								끝날 때까지 커넥션·TX 반납 불가
							</text>
						</g>

						{/* Step 4: Final commit & timeout */}
						<g style={{ opacity: op(3), transition: "opacity 0.35s ease" }}>
							<line
								x1="128"
								y1="294"
								x2="350"
								y2="294"
								stroke="var(--bv-ink)"
								strokeWidth={isCur(3) ? "2.2" : "1.6"}
								markerEnd="url(#arr-pess-ink)"
							/>
							<text x="239" y="287" textAnchor="middle" fill="var(--bv-ink)" fontSize="11" fontWeight="700">
								4. 배치 전체 종료 후에야 COMMIT
							</text>
							<line
								x1="368"
								y1="320"
								x2="590"
								y2="320"
								stroke="var(--bv-bad)"
								strokeWidth="1.6"
								strokeDasharray="4 3"
								markerEnd="url(#arr-pess-bad)"
							/>
							<text x="480" y="313" textAnchor="middle" fill="var(--bv-bad-ink)" fontSize="10.5" fontWeight="700">
								Lock wait timeout 위험 또는 뒤늦은 진입
							</text>
						</g>
					</svg>
				)}

				{kind === "redis" && (
					<svg
						className="bv-svg"
						viewBox="0 0 720 356"
						style={{ minWidth: "560px" }}
						aria-hidden="true"
					>
						<defs>
							<marker
								id="arr-red-good"
								viewBox="0 0 10 10"
								refX="8"
								refY="5"
								markerWidth="6"
								markerHeight="6"
								orient="auto-start-reverse"
							>
								<path d="M 0 1 L 10 5 L 0 9 z" fill="var(--bv-good)" />
							</marker>
							<marker
								id="arr-red-ink"
								viewBox="0 0 10 10"
								refX="8"
								refY="5"
								markerWidth="6"
								markerHeight="6"
								orient="auto-start-reverse"
							>
								<path d="M 0 1 L 10 5 L 0 9 z" fill="var(--bv-ink)" />
							</marker>
							<marker
								id="arr-red-muted"
								viewBox="0 0 10 10"
								refX="8"
								refY="5"
								markerWidth="6"
								markerHeight="6"
								orient="auto-start-reverse"
							>
								<path d="M 0 1 L 10 5 L 0 9 z" fill="var(--bv-muted)" />
							</marker>
						</defs>

						{/* Top Headers (4 lanes visually: Inst1, Redis, MySQL mini, Inst2) */}
						<rect
							x="20"
							y="8"
							width="164"
							height="46"
							rx="10"
							fill="var(--bv-good-tint)"
							stroke="var(--bv-good-border)"
							strokeWidth="1.4"
						/>
						<text x="102" y="28" textAnchor="middle" fill="var(--bv-ink)" fontSize="12" fontWeight="700">
							1번 인스턴스
						</text>
						<text x="102" y="44" textAnchor="middle" fill="var(--bv-good-ink)" fontSize="10.5" fontWeight="600">
							배치 스케줄러
						</text>

						<rect
							x="212"
							y="8"
							width="160"
							height="46"
							rx="10"
							fill="var(--bv-node)"
							stroke="var(--bv-good-border)"
							strokeWidth="1.4"
						/>
						<text x="292" y="28" textAnchor="middle" fill="var(--bv-ink)" fontSize="12" fontWeight="700">
							별도 Redis 노드
						</text>
						<text x="292" y="44" textAnchor="middle" fill="var(--bv-good-ink)" fontSize="10.5" fontWeight="600">
							추가 인프라 · TTL 키
						</text>

						<rect
							x="396"
							y="8"
							width="128"
							height="46"
							rx="10"
							fill="var(--bv-node)"
							stroke="var(--bv-border-strong)"
							strokeWidth="1.4"
						/>
						<text x="460" y="28" textAnchor="middle" fill="var(--bv-ink)" fontSize="12" fontWeight="700">
							MySQL
						</text>
						<text x="460" y="44" textAnchor="middle" fill="var(--bv-muted)" fontSize="10.5" fontWeight="600">
							도서 테이블
						</text>

						<rect
							x="548"
							y="8"
							width="152"
							height="46"
							rx="10"
							fill="var(--bv-node)"
							stroke="var(--bv-border-strong)"
							strokeWidth="1.4"
						/>
						<text x="624" y="28" textAnchor="middle" fill="var(--bv-ink)" fontSize="12" fontWeight="700">
							2번 인스턴스
						</text>
						<text x="624" y="44" textAnchor="middle" fill="var(--bv-muted)" fontSize="10.5" fontWeight="600">
							동시 스케줄러
						</text>

						{/* Lifelines */}
						<line x1="102" y1="54" x2="102" y2="342" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="292" y1="54" x2="292" y2="342" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="460" y1="54" x2="460" y2="342" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="624" y1="54" x2="624" y2="342" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />

						{/* Step 1: SET NX PX */}
						<g style={{ opacity: op(0), transition: "opacity 0.35s ease" }}>
							<line
								x1="108"
								y1="86"
								x2="282"
								y2="86"
								stroke="var(--bv-good)"
								strokeWidth={isCur(0) ? "2.2" : "1.6"}
								markerEnd="url(#arr-red-good)"
							/>
							<text x="195" y="79" textAnchor="middle" fill="var(--bv-ink)" fontSize="11" fontWeight="700">
								1. SET lock_key NX PX
							</text>
							<line
								x1="284"
								y1="110"
								x2="112"
								y2="110"
								stroke="var(--bv-muted)"
								strokeWidth="1.5"
								strokeDasharray="4 3"
								markerEnd="url(#arr-red-muted)"
							/>
							<text x="195" y="104" textAnchor="middle" fill="var(--bv-good-ink)" fontSize="10.5" fontWeight="700">
								OK (인메모리 선점 · DB 점유 0)
							</text>
						</g>

						{/* Step 2: Instance 2 skip */}
						<g style={{ opacity: op(1), transition: "opacity 0.35s ease" }}>
							<line
								x1="618"
								y1="138"
								x2="302"
								y2="138"
								stroke="var(--bv-ink)"
								strokeWidth={isCur(1) ? "2.2" : "1.6"}
								markerEnd="url(#arr-red-ink)"
							/>
							<text x="542" y="131" textAnchor="middle" fill="var(--bv-ink)" fontSize="10.5" fontWeight="700">
								2. SET lock_key NX
							</text>
							<rect
								x="546"
								y="152"
								width="156"
								height="46"
								rx="9"
								fill="var(--bv-node)"
								stroke="var(--bv-border-strong)"
							/>
							<text x="624" y="172" textAnchor="middle" fill="var(--bv-ink)" fontSize="11" fontWeight="700">
								즉시 스킵 (대기 없음)
							</text>
							<text x="624" y="188" textAnchor="middle" fill="var(--bv-muted)" fontSize="10">
								키 존재 확인 후 바로 종료
							</text>
						</g>

						{/* Step 3: Per-book short TX to MySQL + Redis HA note */}
						<g style={{ opacity: op(2), transition: "opacity 0.35s ease" }}>
							<rect
								x="20"
								y="188"
								width="164"
								height="68"
								rx="9"
								fill="var(--bv-good-tint)"
								stroke="var(--bv-good-border)"
								strokeWidth={isCur(2) ? "2" : "1.3"}
							/>
							<text x="102" y="210" textAnchor="middle" fill="var(--bv-good-ink)" fontSize="11" fontWeight="700">
								3. 외부 API 순차 호출
							</text>
							<text x="102" y="228" textAnchor="middle" fill="var(--bv-ink)" fontSize="10">
								도서 1권 저장할 때만
							</text>
							<text x="102" y="243" textAnchor="middle" fill="var(--bv-muted)" fontSize="10">
								MySQL에 짧은 TX 실행
							</text>

							<line
								x1="184"
								y1="222"
								x2="450"
								y2="222"
								stroke="var(--bv-good)"
								strokeWidth={isCur(2) ? "2.2" : "1.6"}
								markerEnd="url(#arr-red-good)"
							/>
							<text x="376" y="214" textAnchor="middle" fill="var(--bv-good-ink)" fontSize="10.5" fontWeight="700">
								도서별 짧은 INSERT · 즉시 COMMIT
							</text>

							<rect
								x="212"
								y="240"
								width="160"
								height="48"
								rx="8"
								fill="var(--bv-node)"
								stroke="var(--bv-border-strong)"
							/>
							<text x="292" y="260" textAnchor="middle" fill="var(--bv-ink)" fontSize="10.5" fontWeight="700">
								별도 클러스터 관리 비용
							</text>
							<text x="292" y="276" textAnchor="middle" fill="var(--bv-muted)" fontSize="9.5">
								마스터 페일오버·Watchdog 운영
							</text>
						</g>

						{/* Step 4: DEL key */}
						<g style={{ opacity: op(3), transition: "opacity 0.35s ease" }}>
							<line
								x1="108"
								y1="316"
								x2="282"
								y2="316"
								stroke="var(--bv-ink)"
								strokeWidth={isCur(3) ? "2.2" : "1.6"}
								markerEnd="url(#arr-red-ink)"
							/>
							<text x="195" y="309" textAnchor="middle" fill="var(--bv-ink)" fontSize="11" fontWeight="700">
								4. 소유 토큰 검증 후 DEL (또는 TTL 만료)
							</text>
						</g>
					</svg>
				)}

				{kind === "named" && (
					<svg
						className="bv-svg"
						viewBox="0 0 720 356"
						style={{ minWidth: "560px" }}
						aria-hidden="true"
					>
						<defs>
							<marker
								id="arr-nam-good"
								viewBox="0 0 10 10"
								refX="8"
								refY="5"
								markerWidth="6"
								markerHeight="6"
								orient="auto-start-reverse"
							>
								<path d="M 0 1 L 10 5 L 0 9 z" fill="var(--bv-good)" />
							</marker>
							<marker
								id="arr-nam-ink"
								viewBox="0 0 10 10"
								refX="8"
								refY="5"
								markerWidth="6"
								markerHeight="6"
								orient="auto-start-reverse"
							>
								<path d="M 0 1 L 10 5 L 0 9 z" fill="var(--bv-ink)" />
							</marker>
							<marker
								id="arr-nam-muted"
								viewBox="0 0 10 10"
								refX="8"
								refY="5"
								markerWidth="6"
								markerHeight="6"
								orient="auto-start-reverse"
							>
								<path d="M 0 1 L 10 5 L 0 9 z" fill="var(--bv-muted)" />
							</marker>
						</defs>

						{/* Top Actor Headers */}
						<rect
							x="28"
							y="8"
							width="192"
							height="46"
							rx="10"
							fill="var(--bv-good-tint)"
							stroke="var(--bv-good-border)"
							strokeWidth="1.4"
						/>
						<text x="124" y="28" textAnchor="middle" fill="var(--bv-ink)" fontSize="12" fontWeight="700">
							1번 인스턴스 (배치 실행)
						</text>
						<text x="124" y="44" textAnchor="middle" fill="var(--bv-good-ink)" fontSize="10.5" fontWeight="600">
							잠금 커넥션 A + 저장용 TX 분리
						</text>

						<rect
							x="264"
							y="8"
							width="192"
							height="46"
							rx="10"
							fill="var(--bv-node)"
							stroke="var(--bv-good-border)"
							strokeWidth="1.4"
						/>
						<text x="360" y="28" textAnchor="middle" fill="var(--bv-ink)" fontSize="12" fontWeight="700">
							{spec.centerHeader}
						</text>
						<text x="360" y="44" textAnchor="middle" fill="var(--bv-good-ink)" fontSize="10.5" fontWeight="600">
							{spec.centerSub}
						</text>

						<rect
							x="500"
							y="8"
							width="192"
							height="46"
							rx="10"
							fill="var(--bv-node)"
							stroke="var(--bv-border-strong)"
							strokeWidth="1.4"
						/>
						<text x="596" y="28" textAnchor="middle" fill="var(--bv-ink)" fontSize="12" fontWeight="700">
							2번 인스턴스 (동시 스케줄)
						</text>
						<text x="596" y="44" textAnchor="middle" fill="var(--bv-muted)" fontSize="10.5" fontWeight="600">
							커넥션 B
						</text>

						{/* Lifelines */}
						<line x1="124" y1="54" x2="124" y2="342" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="360" y1="54" x2="360" y2="342" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="596" y1="54" x2="596" y2="342" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />

						{/* Session A hold bar */}
						<rect
							x="117"
							y="82"
							width="14"
							height="232"
							rx="4"
							fill="var(--bv-good-tint)"
							stroke="var(--bv-good)"
							strokeWidth="1.4"
						/>

						{/* Step 1: GET_LOCK -> 1 */}
						<g style={{ opacity: op(0), transition: "opacity 0.35s ease" }}>
							<line
								x1="132"
								y1="86"
								x2="350"
								y2="86"
								stroke="var(--bv-good)"
								strokeWidth={isCur(0) ? "2.2" : "1.6"}
								markerEnd="url(#arr-nam-good)"
							/>
							<text x="241" y="79" textAnchor="middle" fill="var(--bv-ink)" fontSize="11" fontWeight="700">
								1. GET_LOCK('new_book_import', 0)
							</text>
							<line
								x1="352"
								y1="110"
								x2="134"
								y2="110"
								stroke="var(--bv-muted)"
								strokeWidth="1.5"
								strokeDasharray="4 3"
								markerEnd="url(#arr-nam-muted)"
							/>
							<text x="241" y="104" textAnchor="middle" fill="var(--bv-good-ink)" fontSize="10.5" fontWeight="700">
								✓ 1 반환 (세션 A가 이름 잠금 획득)
							</text>
						</g>

						{/* Step 2: Instance 2 GET_LOCK -> 0 */}
						<g style={{ opacity: op(1), transition: "opacity 0.35s ease" }}>
							<line
								x1="590"
								y1="138"
								x2="370"
								y2="138"
								stroke="var(--bv-ink)"
								strokeWidth={isCur(1) ? "2.2" : "1.6"}
								markerEnd="url(#arr-nam-ink)"
							/>
							<text x="480" y="131" textAnchor="middle" fill="var(--bv-ink)" fontSize="11" fontWeight="700">
								2. GET_LOCK('new_book_import', 0)
							</text>
							<line
								x1="368"
								y1="162"
								x2="588"
								y2="162"
								stroke="var(--bv-muted)"
								strokeWidth="1.5"
								strokeDasharray="4 3"
								markerEnd="url(#arr-nam-muted)"
							/>
							<text x="480" y="156" textAnchor="middle" fill="var(--bv-muted)" fontSize="10.5" fontWeight="700">
								0 반환 (대기 없이 즉시 종료)
							</text>
						</g>

						{/* Step 3: Per-book TX commit while Session A holds lock */}
						<g style={{ opacity: op(2), transition: "opacity 0.35s ease" }}>
							<rect
								x="20"
								y="188"
								width="208"
								height="76"
								rx="10"
								fill="var(--bv-good-tint)"
								stroke="var(--bv-good)"
								strokeWidth={isCur(2) ? "2.1" : "1.4"}
							/>
							<text x="124" y="210" textAnchor="middle" fill="var(--bv-good-ink)" fontSize="11.5" fontWeight="700">
								🔒 세션 A 잠금 유지 (TX 독립)
							</text>
							<text x="124" y="229" textAnchor="middle" fill="var(--bv-ink)" fontSize="10.5" fontWeight="600">
								3. 외부 API 호출 + 도서별 저장
							</text>
							<text x="124" y="247" textAnchor="middle" fill="var(--bv-muted)" fontSize="10">
								저장 TX가 COMMIT돼도 락 유지
							</text>

							<line
								x1="228"
								y1="226"
								x2="350"
								y2="226"
								stroke="var(--bv-good)"
								strokeWidth={isCur(2) ? "2.2" : "1.6"}
								markerEnd="url(#arr-nam-good)"
							/>
							<text x="290" y="217" textAnchor="middle" fill="var(--bv-good-ink)" fontSize="10" fontWeight="700">
								별도 TX 건별 COMMIT
							</text>
						</g>

						{/* Step 4: RELEASE_LOCK on same Session A */}
						<g style={{ opacity: op(3), transition: "opacity 0.35s ease" }}>
							<line
								x1="132"
								y1="298"
								x2="350"
								y2="298"
								stroke="var(--bv-good)"
								strokeWidth={isCur(3) ? "2.2" : "1.6"}
								markerEnd="url(#arr-nam-good)"
							/>
							<text x="241" y="290" textAnchor="middle" fill="var(--bv-ink)" fontSize="11" fontWeight="700">
								4. 동일 세션 A에서 RELEASE_LOCK(...)
							</text>
							<line
								x1="352"
								y1="322"
								x2="134"
								y2="322"
								stroke="var(--bv-muted)"
								strokeWidth="1.5"
								strokeDasharray="4 3"
								markerEnd="url(#arr-nam-muted)"
							/>
							<text x="241" y="316" textAnchor="middle" fill="var(--bv-good-ink)" fontSize="10.5" fontWeight="700">
								✓ 1 반환 (정상 해제 후 커넥션 반납)
							</text>
						</g>
					</svg>
				)}

				{/* Step indicator bar inside diagram */}
				<div
					style={{
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						gap: "0.75rem",
						marginTop: "0.65rem",
						paddingTop: "0.6rem",
						borderTop: "1px solid var(--bv-border)",
					}}
				>
					<span style={{ fontSize: "0.8rem", color: "var(--bv-ink)", fontWeight: 600 }}>
						{spec.stepCaptions[activeStep]}
					</span>
					<div style={{ display: "flex", gap: "0.3rem", flexShrink: 0 }}>
						{[0, 1, 2, 3].map((i) => (
							<span
								key={i}
								style={{
									width: i === activeStep ? "18px" : "7px",
									height: "7px",
									borderRadius: "999px",
									background:
										i === activeStep
											? spec.verdictTone === "bad"
												? "var(--bv-bad)"
												: "var(--bv-good)"
											: "var(--bv-border-strong)",
									transition: "all 0.25s ease",
								}}
							/>
						))}
					</div>
				</div>
			</div>

			{/* ByteByteGo-style bottom takeaway banner */}
			<div
				className={
					spec.bottomBannerTone === "good"
						? "bv-sim__log bv-sim__log--good"
						: spec.bottomBannerTone === "bad"
							? "bv-sim__log bv-sim__log--bad"
							: "bv-sim__log"
				}
				style={{ fontWeight: 600, textAlign: "center" }}
			>
				{spec.bottomBannerText}
			</div>
		</div>
	);
}
