import React from "react";

export type LockKind = "pessimistic" | "redis" | "named" | "shedlock";

interface DiagramSpec {
	pillTitle: string;
	centerHeader: string;
	centerSub: string;
	bottomBannerTone: "good" | "bad" | "neutral";
	bottomBannerText: string;
}

const SPECS: Record<LockKind, DiagramSpec> = {
	pessimistic: {
		pillTitle: "비관적 락 · Pessimistic Locking",
		centerHeader: "MySQL 데이터 행",
		centerSub: "Row Lock (트랜잭션 귀속)",
		bottomBannerTone: "bad",
		bottomBannerText:
			"⚠ 잠금 수명 = 트랜잭션 수명 · 외부 HTTP 응답을 기다리는 내내 DB 트랜잭션과 커넥션이 열려 있어야 합니다",
	},
	redis: {
		pillTitle: "Redis 분산 락 · In-Memory TTL Lock",
		centerHeader: "별도 Redis 노드",
		centerSub: "인메모리 Key + 만료 시간(TTL)",
		bottomBannerTone: "neutral",
		bottomBannerText:
			"DB 트랜잭션과 분리되어 동작은 깔끔하지만, 하루 한 번 도는 배치 하나 때문에 별도 Redis와 페일오버를 운영해야 합니다",
	},
	named: {
		pillTitle: "MySQL 네임드 락 · Named Lock (GET_LOCK)",
		centerHeader: "MySQL 서버 · 이름 잠금",
		centerSub: "'new_book_import' (세션 귀속)",
		bottomBannerTone: "good",
		bottomBannerText:
			"✓ 기존 MySQL만으로 동작하며 도서별 짧은 COMMIT이 가능해 1차 채택 (단, 배치가 끝날 때까지 잠금 세션 1개를 유지)",
	},
	shedlock: {
		pillTitle: "ShedLock · 시간 기반 테이블 잠금 (Lease)",
		centerHeader: "MySQL · shedlock 테이블",
		centerSub: "단일 행 만료 시각 (lock_until)",
		bottomBannerTone: "good",
		bottomBannerText:
			"✓ 획득·해제 순간에만 커넥션을 쓰고 즉시 반납하며, 서버 다운과 유휴 연결 단절을 테이블의 시간 경계로 방어합니다",
	},
};

export default function SingleLockMechanismMotion({ kind }: { kind: LockKind }) {
	const spec = SPECS[kind];

	return (
		<div className="bv-sim" role="img" aria-label={`${spec.pillTitle} 시퀀스 다이어그램`}>
			<div
				style={{
					display: "flex",
					justifyContent: "center",
					marginBottom: "0.9rem",
				}}
			>
				<span
					style={{
						display: "inline-flex",
						alignItems: "center",
						padding: "0.32rem 0.95rem",
						borderRadius: "999px",
						background: "var(--bv-ink)",
						color: "var(--bv-node)",
						fontSize: "0.8125rem",
						fontWeight: 700,
						letterSpacing: "-0.01em",
					}}
				>
					{spec.pillTitle}
				</span>
			</div>

			<div
				className="bv-sim__stage"
				style={{ padding: "0.95rem 0.85rem 0.85rem", overflowX: "auto" }}
			>
				{kind === "pessimistic" && (
					<svg
						viewBox="0 0 720 346"
						style={{ display: "block", width: "100%", height: "auto", minWidth: "560px" }}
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

						<line x1="120" y1="54" x2="120" y2="336" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="360" y1="54" x2="360" y2="336" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="600" y1="54" x2="600" y2="336" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />

						<rect
							x="113"
							y="82"
							width="14"
							height="226"
							rx="4"
							fill="var(--bv-bad-tint)"
							stroke="var(--bv-bad)"
							strokeWidth="1.5"
						/>

						<line
							x1="128"
							y1="86"
							x2="350"
							y2="86"
							stroke="var(--bv-ink)"
							strokeWidth="1.8"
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

						<line
							x1="594"
							y1="142"
							x2="370"
							y2="142"
							stroke="var(--bv-bad)"
							strokeWidth="1.8"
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
							strokeWidth="1.5"
						/>
						<text x="493" y="177" textAnchor="middle" fill="var(--bv-bad-ink)" fontSize="11.5" fontWeight="700">
							⏳ WAIT (행 잠금 대기)
						</text>
						<text x="493" y="196" textAnchor="middle" fill="var(--bv-muted)" fontSize="10">
							1번 TX가 끝날 때까지 블로킹
						</text>

						<rect
							x="18"
							y="164"
							width="206"
							height="88"
							rx="10"
							fill="var(--bv-bad-tint)"
							stroke="var(--bv-bad)"
							strokeWidth="1.6"
						/>
						<text x="121" y="186" textAnchor="middle" fill="var(--bv-bad-ink)" fontSize="11.5" fontWeight="700">
							🔒 하나의 거대한 트랜잭션 고정
						</text>
						<text x="121" y="206" textAnchor="middle" fill="var(--bv-ink)" fontSize="10.5" fontWeight="600">
							3. 외부 도서 API 순차 호출
						</text>
						<text x="121" y="223" textAnchor="middle" fill="var(--bv-muted)" fontSize="10">
							중간 COMMIT 시 잠금이 풀려
						</text>
						<text x="121" y="238" textAnchor="middle" fill="var(--bv-bad-ink)" fontSize="10" fontWeight="600">
							끝날 때까지 커넥션·TX 반납 불가
						</text>

						<line
							x1="128"
							y1="294"
							x2="350"
							y2="294"
							stroke="var(--bv-ink)"
							strokeWidth="1.8"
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
					</svg>
				)}

				{kind === "redis" && (
					<svg
						viewBox="0 0 720 346"
						style={{ display: "block", width: "100%", height: "auto", minWidth: "560px" }}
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

						<line x1="102" y1="54" x2="102" y2="336" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="292" y1="54" x2="292" y2="336" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="460" y1="54" x2="460" y2="336" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="624" y1="54" x2="624" y2="336" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />

						<line
							x1="108"
							y1="86"
							x2="282"
							y2="86"
							stroke="var(--bv-good)"
							strokeWidth="1.8"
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

						<line
							x1="618"
							y1="138"
							x2="302"
							y2="138"
							stroke="var(--bv-ink)"
							strokeWidth="1.8"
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

						<rect
							x="20"
							y="188"
							width="164"
							height="68"
							rx="9"
							fill="var(--bv-good-tint)"
							stroke="var(--bv-good-border)"
							strokeWidth="1.5"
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
							strokeWidth="1.8"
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

						<line
							x1="108"
							y1="316"
							x2="282"
							y2="316"
							stroke="var(--bv-ink)"
							strokeWidth="1.8"
							markerEnd="url(#arr-red-ink)"
						/>
						<text x="195" y="309" textAnchor="middle" fill="var(--bv-ink)" fontSize="11" fontWeight="700">
							4. 소유 토큰 검증 후 DEL (또는 TTL 만료)
						</text>
					</svg>
				)}

				{kind === "named" && (
					<svg
						viewBox="0 0 720 346"
						style={{ display: "block", width: "100%", height: "auto", minWidth: "560px" }}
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

						<line x1="124" y1="54" x2="124" y2="336" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="360" y1="54" x2="360" y2="336" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="596" y1="54" x2="596" y2="336" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />

						<rect
							x="117"
							y="82"
							width="14"
							height="232"
							rx="4"
							fill="var(--bv-good-tint)"
							stroke="var(--bv-good)"
							strokeWidth="1.5"
						/>

						<line
							x1="132"
							y1="86"
							x2="350"
							y2="86"
							stroke="var(--bv-good)"
							strokeWidth="1.8"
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

						<line
							x1="590"
							y1="138"
							x2="370"
							y2="138"
							stroke="var(--bv-ink)"
							strokeWidth="1.8"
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

						<rect
							x="20"
							y="188"
							width="208"
							height="76"
							rx="10"
							fill="var(--bv-good-tint)"
							stroke="var(--bv-good)"
							strokeWidth="1.6"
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
							strokeWidth="1.8"
							markerEnd="url(#arr-nam-good)"
						/>
						<text x="290" y="217" textAnchor="middle" fill="var(--bv-good-ink)" fontSize="10" fontWeight="700">
							별도 TX 건별 COMMIT
						</text>

						<line
							x1="132"
							y1="298"
							x2="350"
							y2="298"
							stroke="var(--bv-good)"
							strokeWidth="1.8"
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
					</svg>
				)}

				{kind === "shedlock" && (
					<svg
						viewBox="0 0 720 346"
						style={{ display: "block", width: "100%", height: "auto", minWidth: "560px" }}
						aria-hidden="true"
					>
						<defs>
							<marker
								id="arr-shed-good"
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
								id="arr-shed-ink"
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
								id="arr-shed-muted"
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

						<rect
							x="24"
							y="8"
							width="192"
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
							@SchedulerLock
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
							x="504"
							y="8"
							width="192"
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
							@SchedulerLock
						</text>

						<line x1="120" y1="54" x2="120" y2="336" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="360" y1="54" x2="360" y2="336" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="600" y1="54" x2="600" y2="336" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />

						{/* Short connection borrow #1 (acquire only) */}
						<rect
							x="113"
							y="78"
							width="14"
							height="40"
							rx="4"
							fill="var(--bv-good-tint)"
							stroke="var(--bv-good)"
							strokeWidth="1.5"
						/>

						<line
							x1="130"
							y1="86"
							x2="350"
							y2="86"
							stroke="var(--bv-good)"
							strokeWidth="1.8"
							markerEnd="url(#arr-shed-good)"
						/>
						<text x="240" y="79" textAnchor="middle" fill="var(--bv-ink)" fontSize="11" fontWeight="700">
							1. 조건부 UPDATE (lock_until &lt;= 현재)
						</text>
						<line
							x1="352"
							y1="110"
							x2="132"
							y2="110"
							stroke="var(--bv-muted)"
							strokeWidth="1.5"
							strokeDasharray="4 3"
							markerEnd="url(#arr-shed-muted)"
						/>
						<text x="240" y="104" textAnchor="middle" fill="var(--bv-good-ink)" fontSize="10.5" fontWeight="700">
							✓ 1행 갱신 성공 · 커넥션 즉시 반납
						</text>

						<line
							x1="592"
							y1="138"
							x2="370"
							y2="138"
							stroke="var(--bv-ink)"
							strokeWidth="1.8"
							markerEnd="url(#arr-shed-ink)"
						/>
						<text x="480" y="131" textAnchor="middle" fill="var(--bv-ink)" fontSize="11" fontWeight="700">
							2. 동일 조건부 UPDATE 시도
						</text>
						<line
							x1="368"
							y1="162"
							x2="590"
							y2="162"
							stroke="var(--bv-muted)"
							strokeWidth="1.5"
							strokeDasharray="4 3"
							markerEnd="url(#arr-shed-muted)"
						/>
						<text x="480" y="156" textAnchor="middle" fill="var(--bv-muted)" fontSize="10.5" fontWeight="700">
							0행 반영 (대기 없이 즉시 스킵)
						</text>

						{/* Middle execution: 0 lock connection held */}
						<rect
							x="20"
							y="186"
							width="200"
							height="74"
							rx="10"
							fill="var(--bv-good-tint)"
							stroke="var(--bv-good)"
							strokeWidth="1.6"
						/>
						<text x="120" y="208" textAnchor="middle" fill="var(--bv-good-ink)" fontSize="11.5" fontWeight="700">
							잠금용 DB 커넥션 점유 0개
						</text>
						<text x="120" y="227" textAnchor="middle" fill="var(--bv-ink)" fontSize="10.5" fontWeight="600">
							3. 외부 API 호출 + 도서별 저장
						</text>
						<text x="120" y="245" textAnchor="middle" fill="var(--bv-muted)" fontSize="10">
							유휴 연결이 끊겨도 잠금 유지
						</text>

						<rect
							x="264"
							y="186"
							width="192"
							height="74"
							rx="10"
							fill="var(--bv-node)"
							stroke="var(--bv-good-border)"
							strokeWidth="1.4"
						/>
						<text x="360" y="208" textAnchor="middle" fill="var(--bv-good-ink)" fontSize="11" fontWeight="700">
							테이블에 lock_until 시각 유지
						</text>
						<text x="360" y="227" textAnchor="middle" fill="var(--bv-ink)" fontSize="10.5">
							서버가 중간에 강제 종료되어도
						</text>
						<text x="360" y="245" textAnchor="middle" fill="var(--bv-muted)" fontSize="10">
							lockAtMostFor 지나면 자동 만료
						</text>

						{/* Short connection borrow #2 (release only) */}
						<rect
							x="113"
							y="288"
							width="14"
							height="40"
							rx="4"
							fill="var(--bv-good-tint)"
							stroke="var(--bv-good)"
							strokeWidth="1.5"
						/>

						<line
							x1="130"
							y1="296"
							x2="350"
							y2="296"
							stroke="var(--bv-good)"
							strokeWidth="1.8"
							markerEnd="url(#arr-shed-good)"
						/>
						<text x="240" y="288" textAnchor="middle" fill="var(--bv-ink)" fontSize="11" fontWeight="700">
							4. 짧은 UPDATE로 lock_until을 현재로 갱신
						</text>
						<line
							x1="352"
							y1="320"
							x2="132"
							y2="320"
							stroke="var(--bv-muted)"
							strokeWidth="1.5"
							strokeDasharray="4 3"
							markerEnd="url(#arr-shed-muted)"
						/>
						<text x="240" y="314" textAnchor="middle" fill="var(--bv-good-ink)" fontSize="10.5" fontWeight="700">
							✓ 잠금 해제 후 커넥션 반납 (lockAtLeastFor 보장)
						</text>
					</svg>
				)}
			</div>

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
