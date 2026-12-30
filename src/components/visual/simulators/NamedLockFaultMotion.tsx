import React from "react";

export type FaultMode = "zombie" | "implicitRelease";

export default function NamedLockFaultMotion({ mode }: { mode: FaultMode }) {
	const isZombie = mode === "zombie";
	const pillTitle = isZombie
		? "비정상 종료 시 좀비 커넥션 · Zombie Connection"
		: "세션 단절 시 암시적 잠금 해제 · Implicit Lock Release";

	const bottomBannerText = isZombie
		? "인스턴스는 강제 종료됐지만 MySQL에 좀비 세션이 남아 잠금이 고착되고, 정상 인스턴스의 실행까지 막힙니다"
		: "인스턴스는 살아 있는데 유휴 DB 세션만 끊어지면서 잠금이 암시적으로 풀려, 두 인스턴스가 동시에 배치를 실행합니다";

	return (
		<div className="bv-sim" role="img" aria-label={`${pillTitle} 시퀀스 다이어그램`}>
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
					{pillTitle}
				</span>
			</div>

			<div
				className="bv-sim__stage"
				style={{ padding: "0.95rem 0.85rem 0.85rem", overflowX: "auto" }}
			>
				{isZombie ? (
					<svg
						viewBox="0 0 720 374"
						style={{ display: "block", width: "100%", height: "auto", minWidth: "560px" }}
						aria-hidden="true"
					>
						<defs>
							<marker
								id="arr-zom-ink"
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
								id="arr-zom-muted"
								viewBox="0 0 10 10"
								refX="8"
								refY="5"
								markerWidth="6"
								markerHeight="6"
								orient="auto-start-reverse"
							>
								<path d="M 0 1 L 10 5 L 0 9 z" fill="var(--bv-muted)" />
							</marker>
							<marker
								id="arr-zom-bad"
								viewBox="0 0 10 10"
								refX="8"
								refY="5"
								markerWidth="6"
								markerHeight="6"
								orient="auto-start-reverse"
							>
								<path d="M 0 1 L 10 5 L 0 9 z" fill="var(--bv-bad)" />
							</marker>
						</defs>

						{/* Actors (monochrome baseline) */}
						<rect
							x="26"
							y="8"
							width="192"
							height="46"
							rx="10"
							fill="var(--bv-node)"
							stroke="var(--bv-border-strong)"
							strokeWidth="1.4"
						/>
						<text x="122" y="28" textAnchor="middle" fill="var(--bv-ink)" fontSize="12" fontWeight="700">
							1번 인스턴스 (배치 실행)
						</text>
						<text x="122" y="44" textAnchor="middle" fill="var(--bv-muted)" fontSize="10.5" fontWeight="600">
							세션 A 보유 프로세스
						</text>

						<rect
							x="264"
							y="8"
							width="192"
							height="46"
							rx="10"
							fill="var(--bv-node)"
							stroke="var(--bv-border-strong)"
							strokeWidth="1.4"
						/>
						<text x="360" y="28" textAnchor="middle" fill="var(--bv-ink)" fontSize="12" fontWeight="700">
							MySQL · 이름 잠금
						</text>
						<text x="360" y="44" textAnchor="middle" fill="var(--bv-muted)" fontSize="10.5" fontWeight="600">
							'new_book_import' (세션 귀속)
						</text>

						<rect
							x="502"
							y="8"
							width="192"
							height="46"
							rx="10"
							fill="var(--bv-node)"
							stroke="var(--bv-border-strong)"
							strokeWidth="1.4"
						/>
						<text x="598" y="28" textAnchor="middle" fill="var(--bv-ink)" fontSize="12" fontWeight="700">
							2번 인스턴스 (정상 대기)
						</text>
						<text x="598" y="44" textAnchor="middle" fill="var(--bv-muted)" fontSize="10.5" fontWeight="600">
							다음 스케줄 진입
						</text>

						{/* Lifelines */}
						<line x1="122" y1="54" x2="122" y2="140" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="122" y1="208" x2="122" y2="362" stroke="var(--bv-border)" strokeWidth="1.4" strokeDasharray="3 6" />
						<line x1="360" y1="54" x2="360" y2="362" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="598" y1="54" x2="598" y2="362" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />

						{/* Normal lock hold bar before crash */}
						<rect
							x="115"
							y="78"
							width="14"
							height="52"
							rx="4"
							fill="var(--bv-group)"
							stroke="var(--bv-border-strong)"
							strokeWidth="1.4"
						/>

						{/* Zombie session bar stuck on MySQL after crash */}
						<rect
							x="353"
							y="168"
							width="14"
							height="184"
							rx="4"
							fill="var(--bv-bad-tint)"
							stroke="var(--bv-bad)"
							strokeWidth="1.5"
						/>

						{/* Step 1: Normal GET_LOCK (monochrome) */}
						<line
							x1="130"
							y1="86"
							x2="350"
							y2="86"
							stroke="var(--bv-ink)"
							strokeWidth="1.8"
							markerEnd="url(#arr-zom-ink)"
						/>
						<text x="240" y="79" textAnchor="middle" fill="var(--bv-ink)" fontSize="11" fontWeight="700">
							1. GET_LOCK('new_book_import', 0)
						</text>
						<line
							x1="352"
							y1="110"
							x2="132"
							y2="110"
							stroke="var(--bv-muted)"
							strokeWidth="1.5"
							strokeDasharray="4 3"
							markerEnd="url(#arr-zom-muted)"
						/>
						<text x="240" y="104" textAnchor="middle" fill="var(--bv-muted)" fontSize="10.5" fontWeight="700">
							1 반환 (세션 A가 잠금 획득 후 배치 시작)
						</text>

						{/* Step 2: Crash on Instance 1 + lost FIN/RST on dedicated Y band (no box at x=264 here!) */}
						<rect
							x="20"
							y="140"
							width="204"
							height="68"
							rx="10"
							fill="var(--bv-bad-tint)"
							stroke="var(--bv-bad)"
							strokeWidth="1.6"
						/>
						<text x="122" y="161" textAnchor="middle" fill="var(--bv-bad-ink)" fontSize="11.5" fontWeight="700">
							2. OOM Kill · 호스트 장애
						</text>
						<text x="122" y="179" textAnchor="middle" fill="var(--bv-ink)" fontSize="10.5" fontWeight="600">
							프로세스 즉시 소멸
						</text>
						<text x="122" y="196" textAnchor="middle" fill="var(--bv-bad-ink)" fontSize="10" fontWeight="600">
							finally의 RELEASE_LOCK 미실행
						</text>

						<line
							x1="226"
							y1="174"
							x2="350"
							y2="174"
							stroke="var(--bv-bad)"
							strokeWidth="1.7"
							strokeDasharray="4 4"
						/>
						<text x="288" y="164" textAnchor="middle" fill="var(--bv-bad-ink)" fontSize="10" fontWeight="700">
							FIN / RST 미전달
						</text>

						{/* Resulting zombie session box on MySQL placed cleanly below y=214 */}
						<rect
							x="258"
							y="216"
							width="204"
							height="64"
							rx="10"
							fill="var(--bv-bad-tint)"
							stroke="var(--bv-bad)"
							strokeWidth="1.5"
						/>
						<text x="360" y="238" textAnchor="middle" fill="var(--bv-bad-ink)" fontSize="11" fontWeight="700">
							좀비 세션 A 잔류 (잠금 고착)
						</text>
						<text x="360" y="256" textAnchor="middle" fill="var(--bv-ink)" fontSize="10">
							죽은 연결을 활성 상태로 인식해
						</text>
						<text x="360" y="271" textAnchor="middle" fill="var(--bv-muted)" fontSize="10">
							TCP keepalive 만료 전까지 유지
						</text>

						{/* Step 3: Healthy Instance 2 blocked below y=300 */}
						<line
							x1="592"
							y1="308"
							x2="374"
							y2="308"
							stroke="var(--bv-ink)"
							strokeWidth="1.8"
							markerEnd="url(#arr-zom-ink)"
						/>
						<text x="484" y="301" textAnchor="middle" fill="var(--bv-ink)" fontSize="11" fontWeight="700">
							3. GET_LOCK('new_book_import', 0)
						</text>
						<line
							x1="374"
							y1="336"
							x2="590"
							y2="336"
							stroke="var(--bv-bad)"
							strokeWidth="1.7"
							strokeDasharray="4 3"
							markerEnd="url(#arr-zom-bad)"
						/>
						<text x="484" y="329" textAnchor="middle" fill="var(--bv-bad-ink)" fontSize="10.5" fontWeight="700">
							0 반환 · 정상 인스턴스까지 실행 불가
						</text>
					</svg>
				) : (
					<svg
						viewBox="0 0 720 356"
						style={{ display: "block", width: "100%", height: "auto", minWidth: "560px" }}
						aria-hidden="true"
					>
						<defs>
							<marker
								id="arr-imp-ink"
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
								id="arr-imp-muted"
								viewBox="0 0 10 10"
								refX="8"
								refY="5"
								markerWidth="6"
								markerHeight="6"
								orient="auto-start-reverse"
							>
								<path d="M 0 1 L 10 5 L 0 9 z" fill="var(--bv-muted)" />
							</marker>
							<marker
								id="arr-imp-bad"
								viewBox="0 0 10 10"
								refX="8"
								refY="5"
								markerWidth="6"
								markerHeight="6"
								orient="auto-start-reverse"
							>
								<path d="M 0 1 L 10 5 L 0 9 z" fill="var(--bv-bad)" />
							</marker>
						</defs>

						{/* Actors (monochrome baseline) */}
						<rect
							x="26"
							y="8"
							width="192"
							height="46"
							rx="10"
							fill="var(--bv-node)"
							stroke="var(--bv-border-strong)"
							strokeWidth="1.4"
						/>
						<text x="122" y="28" textAnchor="middle" fill="var(--bv-ink)" fontSize="12" fontWeight="700">
							1번 인스턴스 (배치 실행)
						</text>
						<text x="122" y="44" textAnchor="middle" fill="var(--bv-muted)" fontSize="10.5" fontWeight="600">
							외부 도서 API 호출 중
						</text>

						<rect
							x="264"
							y="8"
							width="192"
							height="46"
							rx="10"
							fill="var(--bv-node)"
							stroke="var(--bv-border-strong)"
							strokeWidth="1.4"
						/>
						<text x="360" y="28" textAnchor="middle" fill="var(--bv-ink)" fontSize="12" fontWeight="700">
							MySQL · 이름 잠금
						</text>
						<text x="360" y="44" textAnchor="middle" fill="var(--bv-muted)" fontSize="10.5" fontWeight="600">
							'new_book_import' (세션 귀속)
						</text>

						<rect
							x="502"
							y="8"
							width="192"
							height="46"
							rx="10"
							fill="var(--bv-node)"
							stroke="var(--bv-border-strong)"
							strokeWidth="1.4"
						/>
						<text x="598" y="28" textAnchor="middle" fill="var(--bv-ink)" fontSize="12" fontWeight="700">
							2번 인스턴스 (스케줄 진입)
						</text>
						<text x="598" y="44" textAnchor="middle" fill="var(--bv-muted)" fontSize="10.5" fontWeight="600">
							새 커넥션 B
						</text>

						{/* Lifelines */}
						<line x1="122" y1="54" x2="122" y2="344" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="360" y1="54" x2="360" y2="344" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />
						<line x1="598" y1="54" x2="598" y2="344" stroke="var(--bv-border-strong)" strokeWidth="1.6" strokeDasharray="5 5" />

						{/* Step 1: Normal GET_LOCK + external API work (monochrome) */}
						<rect
							x="115"
							y="80"
							width="14"
							height="76"
							rx="4"
							fill="var(--bv-group)"
							stroke="var(--bv-border-strong)"
							strokeWidth="1.4"
						/>
						<line
							x1="130"
							y1="86"
							x2="350"
							y2="86"
							stroke="var(--bv-ink)"
							strokeWidth="1.8"
							markerEnd="url(#arr-imp-ink)"
						/>
						<text x="240" y="79" textAnchor="middle" fill="var(--bv-ink)" fontSize="11" fontWeight="700">
							1. GET_LOCK('new_book_import', 0)
						</text>
						<line
							x1="352"
							y1="110"
							x2="132"
							y2="110"
							stroke="var(--bv-muted)"
							strokeWidth="1.5"
							strokeDasharray="4 3"
							markerEnd="url(#arr-imp-muted)"
						/>
						<text x="240" y="104" textAnchor="middle" fill="var(--bv-muted)" fontSize="10.5" fontWeight="700">
							1 반환 (외부 HTTP 통신 동안 세션 A는 유휴 상태)
						</text>

						{/* Step 2: Idle DB session drops -> Implicit Lock Release (red) */}
						<line
							x1="132"
							y1="156"
							x2="348"
							y2="156"
							stroke="var(--bv-bad)"
							strokeWidth="1.7"
							strokeDasharray="4 4"
						/>
						<text x="240" y="147" textAnchor="middle" fill="var(--bv-bad-ink)" fontSize="10.5" fontWeight="700">
							2. wait_timeout · 프록시 단절로 유휴 세션 A 종료
						</text>

						<rect
							x="252"
							y="168"
							width="216"
							height="56"
							rx="10"
							fill="var(--bv-bad-tint)"
							stroke="var(--bv-bad)"
							strokeWidth="1.5"
						/>
						<text x="360" y="190" textAnchor="middle" fill="var(--bv-bad-ink)" fontSize="11" fontWeight="700">
							암시적 잠금 해제 발생
						</text>
						<text x="360" y="209" textAnchor="middle" fill="var(--bv-muted)" fontSize="10">
							세션 종료 즉시 이름 잠금 자동 반납
						</text>

						{/* Step 3: Instance 2 acquires lock while Instance 1 is still running */}
						<line
							x1="592"
							y1="246"
							x2="370"
							y2="246"
							stroke="var(--bv-ink)"
							strokeWidth="1.8"
							markerEnd="url(#arr-imp-ink)"
						/>
						<text x="482" y="239" textAnchor="middle" fill="var(--bv-ink)" fontSize="11" fontWeight="700">
							3. GET_LOCK('new_book_import', 0)
						</text>
						<line
							x1="368"
							y1="270"
							x2="590"
							y2="270"
							stroke="var(--bv-bad)"
							strokeWidth="1.7"
							strokeDasharray="4 3"
							markerEnd="url(#arr-imp-bad)"
						/>
						<text x="482" y="263" textAnchor="middle" fill="var(--bv-bad-ink)" fontSize="10.5" fontWeight="700">
							1 반환! (잠금이 비어 있어 새로 선점)
						</text>

						{/* Simultaneous duplicate execution boxes on Instance 1 and Instance 2 */}
						<rect
							x="16"
							y="264"
							width="212"
							height="68"
							rx="10"
							fill="var(--bv-bad-tint)"
							stroke="var(--bv-bad)"
							strokeWidth="1.6"
						/>
						<text x="122" y="286" textAnchor="middle" fill="var(--bv-bad-ink)" fontSize="11" fontWeight="700">
							잠금 상실을 모른 채 실행 지속
						</text>
						<text x="122" y="305" textAnchor="middle" fill="var(--bv-ink)" fontSize="10">
							도서 저장은 다른 커넥션을 써서
						</text>
						<text x="122" y="320" textAnchor="middle" fill="var(--bv-muted)" fontSize="10">
							배치 스레드가 멈추지 않고 진행
						</text>

						<rect
							x="492"
							y="282"
							width="212"
							height="50"
							rx="10"
							fill="var(--bv-bad-tint)"
							stroke="var(--bv-bad)"
							strokeWidth="1.6"
						/>
						<text x="598" y="303" textAnchor="middle" fill="var(--bv-bad-ink)" fontSize="11" fontWeight="700">
							동일 배치 중복 실행 진입
						</text>
						<text x="598" y="320" textAnchor="middle" fill="var(--bv-ink)" fontSize="10">
							두 인스턴스 동시 API 호출 충돌
						</text>
					</svg>
				)}
			</div>

			<div className="bv-sim__log bv-sim__log--bad" style={{ fontWeight: 600, textAlign: "center" }}>
				{bottomBannerText}
			</div>
		</div>
	);
}
