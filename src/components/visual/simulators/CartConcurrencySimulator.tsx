import React, { useState } from "react";

type Tab = "idempotency" | "gaplock";

export default function CartConcurrencySimulator() {
	const [tab, setTab] = useState<Tab>("idempotency");
	const [useKey, setUseKey] = useState<boolean>(false);
	const [qty, setQty] = useState<number>(1);
	const [attempts, setAttempts] = useState<number>(0);
	const [lastEvent, setLastEvent] = useState<string>(
		"'응답 끊김 발생 (같은 키로 재전송 도착)' 버튼을 눌러 서버 커밋 직후 네트워크 응답만 유실된 상황을 재현해 보세요."
	);

	const [pkDeleteMode, setPkDeleteMode] = useState<boolean>(false);
	const [memberBState, setMemberBState] = useState<"idle" | "blocked" | "passed">("idle");

	const resetCart = (nextUseKey = useKey) => {
		setUseKey(nextUseKey);
		setQty(1);
		setAttempts(0);
		setLastEvent(
			nextUseKey
				? "단일 트랜잭션 Idempotency-Key가 켜졌습니다. 이제 응답 끊김 재전송 버튼을 여러 번 눌러 보세요."
				: "멱등 키가 꺼져 있습니다. 커밋 직후 응답이 끊겨 재전송이 들어올 때마다 수량이 어떻게 변하는지 확인해 보세요."
		);
	};

	const simulateDroppedResponse = () => {
		const nextAttempt = attempts + 1;
		setAttempts(nextAttempt);
		if (!useKey) {
			const nextQty = qty + 1;
			setQty(nextQty);
			setLastEvent(
				`[${nextAttempt}회차 동일 요청 도착] 서버는 이미 앞선 요청을 커밋해 @Version이 올라간 상태라 충돌 없이 또 1권이 추가됩니다 (기대 수량: 2권 / 실제 DB 수량: ${nextQty}권).`
			);
		} else {
			const nextQty = attempts === 0 ? 2 : qty;
			setQty(nextQty);
			setLastEvent(
				attempts === 0
					? "[1회차 도착 · 응답 유실] 상품 담기(+1권)와 cart_add_requests 키 기록이 한 트랜잭션으로 커밋되었습니다 (응답만 도중에 끊김)."
					: `[${nextAttempt}회차 재전송 도착] 같은 트랜잭션 안에서 이미 처리된 키임을 확인하고 재고 검사·추가 담기 없이 즉시 200 OK를 반환합니다 (수량 ${nextQty}권 유지).`
			);
		}
	};

	const runConcurrentCleanup = (usePk: boolean) => {
		setPkDeleteMode(usePk);
		setMemberBState(usePk ? "passed" : "blocked");
	};

	return (
		<div className="bv-sim" role="region" aria-label="장바구니 중복 담기 및 InnoDB 갭 락 시뮬레이터">
			<div className="bv-sim__top">
				<div>
					<div className="bv-sim__eyebrow">
						<span className="bv-sim__dot" /> Interactive Lab
					</div>
					<p className="bv-sim__title">커밋 직후 응답 끊김 및 삭제 0건 InnoDB 갭 락 실험</p>
					<p className="bv-sim__subtitle">
						낙관적 락(@Version)이 있는 상태에서 네트워크 재전송과 만료 키 정리 쿼리를 직접 비교해 보세요.
					</p>
				</div>
				<div className="bv-sim__stat">
					<span className="bv-sim__stat-label">
						{tab === "idempotency" ? "장바구니 DB 수량" : "다른 회원 담기 상태"}
					</span>
					<span
						className={`bv-sim__stat-value ${
							tab === "idempotency"
								? qty > 2
									? "bv-sim__stat-value--bad"
									: attempts > 0 && useKey
										? "bv-sim__stat-value--good"
										: ""
								: memberBState === "blocked"
									? "bv-sim__stat-value--bad"
									: memberBState === "passed"
										? "bv-sim__stat-value--good"
										: ""
						}`}
					>
						{tab === "idempotency"
							? `${qty}권 (기대 2권)`
							: memberBState === "blocked"
								? "갭 락 대기"
								: memberBState === "passed"
									? "대기 없음"
									: "실행 전"}
					</span>
				</div>
			</div>

			<div className="bv-sim__toolbar">
				<div className="bv-sim__modes">
					<button
						type="button"
						className={`bv-sim__mode ${tab === "idempotency" ? "is-active" : ""}`}
						onClick={() => setTab("idempotency")}
					>
						실험 1 · 커밋 직후 응답 끊김
					</button>
					<button
						type="button"
						className={`bv-sim__mode ${tab === "gaplock" ? "is-active" : ""}`}
						onClick={() => setTab("gaplock")}
					>
						실험 2 · 만료 키 0건 DELETE 갭 락
					</button>
				</div>
			</div>

			{tab === "idempotency" ? (
				<>
					<div className="bv-sim__toolbar" style={{ marginTop: "-0.25rem" }}>
						<div className="bv-sim__modes">
							<button
								type="button"
								className={`bv-sim__mode ${!useKey ? "is-active-bad" : ""}`}
								onClick={() => resetCart(false)}
							>
								AS-IS · @Version만 사용
							</button>
							<button
								type="button"
								className={`bv-sim__mode ${useKey ? "is-active-good" : ""}`}
								onClick={() => resetCart(true)}
							>
								TO-BE · 단일 트랜잭션 Idempotency-Key
							</button>
						</div>

						<div className="bv-sim__actions">
							<button
								type="button"
								className="bv-sim__btn bv-sim__btn--primary"
								onClick={simulateDroppedResponse}
							>
								응답 끊김 발생 (같은 키로 재전송 도착)
							</button>
							<button
								type="button"
								className="bv-sim__btn bv-sim__btn--ghost"
								onClick={() => resetCart(useKey)}
							>
								초기화
							</button>
						</div>
					</div>

					<div className="bv-sim__stage">
						<div className="bv-sim__grid">
							<div className="bv-sim__panel">
								<div className="bv-sim__panel-head">
									<span className="bv-sim__panel-title">사용자 클릭 의도</span>
									<span className="bv-sim__pill">1회 클릭 (+1권)</span>
								</div>
								<div className="bv-sim__panel-body">
									기존 수량 1권 · 기대 수량 <strong>2권</strong>
									<br />
									서버 도착 횟수: <strong>{attempts}회</strong> (재전송 포함)
								</div>
							</div>

							<div
								className={`bv-sim__panel ${
									qty > 2 ? "bv-sim__panel--bad" : attempts > 1 && useKey ? "bv-sim__panel--good" : ""
								}`}
							>
								<div className="bv-sim__panel-head">
									<span className="bv-sim__panel-title">MySQL 장바구니 결과</span>
									<span
										className={`bv-sim__pill ${
											qty > 2
												? "bv-sim__pill--bad"
												: attempts > 1 && useKey
													? "bv-sim__pill--good"
													: ""
										}`}
									>
										{qty > 2 ? `${qty - 2}권 중복 누적` : attempts > 0 ? "정합성 유지" : "대기"}
									</span>
								</div>
								<div className="bv-sim__metric">{qty}권</div>
								<div className="bv-sim__panel-body">
									{useKey
										? "cart_add_requests 테이블과 단일 트랜잭션 결합"
										: "이미 커밋된 뒤 도착한 요청은 @Version이 막지 못함"}
								</div>
							</div>
						</div>
					</div>

					<div
						className={`bv-sim__log ${
							qty > 2 ? "bv-sim__log--bad" : attempts > 1 && useKey ? "bv-sim__log--good" : ""
						}`}
					>
						{lastEvent}
					</div>
				</>
			) : (
				<>
					<div className="bv-sim__toolbar" style={{ marginTop: "-0.25rem" }}>
						<div className="bv-sim__modes">
							<button
								type="button"
								className={`bv-sim__mode ${!pkDeleteMode ? "is-active-bad" : ""}`}
								onClick={() => runConcurrentCleanup(false)}
							>
								AS-IS · 범위 조건 DELETE 즉시 실행
							</button>
							<button
								type="button"
								className={`bv-sim__mode ${pkDeleteMode ? "is-active-good" : ""}`}
								onClick={() => runConcurrentCleanup(true)}
							>
								TO-BE · 잠금 없는 SELECT 후 기본키 삭제
							</button>
						</div>
						<div className="bv-sim__actions">
							<button
								type="button"
								className="bv-sim__btn bv-sim__btn--primary"
								onClick={() => runConcurrentCleanup(pkDeleteMode)}
							>
								회원 A·B 동시 담기 실행 (만료 키 0건)
							</button>
						</div>
					</div>

					<div className="bv-sim__stage">
						<div className="bv-sim__grid">
							<div className="bv-sim__panel">
								<div className="bv-sim__panel-head">
									<span className="bv-sim__panel-title">회원 A 트랜잭션</span>
									<span className="bv-sim__pill">만료 키 0건</span>
								</div>
								<div className="bv-sim__panel-body">
									{pkDeleteMode
										? "SELECT id ... WHERE created_at < ? 실행 후 0건 확인, DELETE 생략"
										: "DELETE ... WHERE cart_id = A AND created_at < ? 실행, 삭제 0건이지만 빈 구간 잠금"}
								</div>
							</div>

							<div
								className={`bv-sim__panel ${
									memberBState === "blocked"
										? "bv-sim__panel--bad"
										: memberBState === "passed"
											? "bv-sim__panel--good"
											: ""
								}`}
							>
								<div className="bv-sim__panel-head">
									<span className="bv-sim__panel-title">다른 회원 B의 새 키 INSERT</span>
									<span
										className={`bv-sim__pill ${
											memberBState === "blocked"
												? "bv-sim__pill--bad"
												: memberBState === "passed"
													? "bv-sim__pill--good"
													: ""
										}`}
									>
										{memberBState === "blocked"
											? "갭 락 대기"
											: memberBState === "passed"
												? "즉시 완료"
												: "대기"}
									</span>
								</div>
								<div className="bv-sim__panel-body">
									{memberBState === "blocked"
										? "삭제할 만료 키가 한 건도 없는데도 InnoDB REPEATABLE READ의 갭 락 때문에 회원 A가 커밋할 때까지 대기합니다."
										: "빈 인덱스 구간에 잠금을 걸지 않으므로 다른 회원의 동시 장바구니 담기가 방해받지 않습니다."}
								</div>
							</div>
						</div>
					</div>

					<div
						className={`bv-sim__log ${
							memberBState === "blocked"
								? "bv-sim__log--bad"
								: memberBState === "passed"
									? "bv-sim__log--good"
									: ""
						}`}
					>
						{memberBState === "blocked"
							? "삭제할 행이 0건이어도 범위 조건 DELETE는 인덱스 빈 구간을 잠급니다. 위의 'TO-BE · 잠금 없는 SELECT 후 기본키 삭제'로 전환해 비교해 보세요."
							: memberBState === "passed"
								? "잠금 없는 일반 SELECT로 만료된 기본키만 먼저 조회하면, 대부분 0건인 요청에서 불필요한 갭 락이 사라집니다."
								: "위의 동시 담기 실행 버튼을 눌러 두 방식의 잠금 차이를 확인해 보세요."}
					</div>
				</>
			)}
		</div>
	);
}
