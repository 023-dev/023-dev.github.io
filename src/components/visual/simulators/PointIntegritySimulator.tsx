import React, { useState } from "react";

type CheckoutStatus = "IDLE" | "PG_PENDING" | "CONFIRMED" | "RELEASED";

export default function PointIntegritySimulator() {
	const [available, setAvailable] = useState<number>(200);
	const [reserved, setReserved] = useState<number>(0);
	const [recoveryDebt, setRecoveryDebt] = useState<number>(0);
	const [checkout, setCheckout] = useState<CheckoutStatus>("IDLE");
	const [tone, setTone] = useState<"" | "good" | "bad">("");
	const [log, setLog] = useState<string>(
		"초기 잔액 200P 상태에서 '1. 결제 100P 예약 & PG 타임아웃'을 누른 뒤, '2. 리뷰 삭제(-500P 회수)'와 '3. PG 거절 확인 / 신규 적립'을 순서대로 눌러 보세요."
	);

	const resetAll = () => {
		setAvailable(200);
		setReserved(0);
		setRecoveryDebt(0);
		setCheckout("IDLE");
		setTone("");
		setLog("상태를 초기화했습니다 (가용 잔액 200P · 예약 0P · 미회수 원장 0P).");
	};

	const startCheckoutTimeout = () => {
		if (checkout === "PG_PENDING") {
			setTone("bad");
			setLog("이미 미확정 결제(PG_PENDING) 100P가 묶여 있습니다. 결과가 판명되기 전까지는 임의 취소가 차단됩니다.");
			return;
		}
		if (available < 100) {
			setTone("bad");
			setLog("가용 잔액이 100P 미만이라 새 포인트 예약을 잡을 수 없습니다. 먼저 포인트를 적립해 보세요.");
			return;
		}
		setAvailable((v) => v - 100);
		setReserved((v) => v + 100);
		setCheckout("PG_PENDING");
		setTone("bad");
		setLog(
			"[PG 응답 타임아웃 발생] 실패로 단정해 포인트를 돌려주지 않고 RESERVED(100P) 상태로 동결했습니다. 덕분에 뒤늦게 PG 승인이 났더라도 포인트 이중 사용이 일어나지 않습니다."
		);
	};

	const tryUserCancelDuringPending = () => {
		if (checkout !== "PG_PENDING") return;
		setTone("bad");
		setLog(
			"[취소 차단 · HasUnconfirmedCheckoutUseCase] 아직 PG 승인 여부가 미확정(PG_PENDING)이므로 주문 취소와 예약 해제를 보류합니다. 지금 풀어 버리면 나중에 PG 승인 웹훅이 왔을 때 무상 결제가 됩니다."
		);
	};

	const deleteReviewReclaim = () => {
		const target = 500;
		const deductedFromAvailable = Math.min(available, target);
		const unpaid = target - deductedFromAvailable;
		setAvailable((v) => v - deductedFromAvailable);
		setRecoveryDebt((v) => v + unpaid);
		setTone("good");
		setLog(
			`[리뷰 삭제 -500P 회수] 진행 중인 결제 예약분(${reserved}P)은 단 1P도 건드리지 않고 보호한 채, 가용 잔액에서 ${deductedFromAvailable}P만 먼저 빼고 부족분 ${unpaid}P는 미회수 원장(point_recovery)에 기록했습니다 (억지 음수 잔액 없음).`
		);
	};

	const resolvePgRejectedAndSettle = () => {
		if (checkout !== "PG_PENDING") return;
		const freed = reserved;
		const settled = Math.min(recoveryDebt, freed);
		const remainToAvail = freed - settled;
		setReserved(0);
		setRecoveryDebt((d) => d - settled);
		setAvailable((a) => a + remainToAvail);
		setCheckout("RELEASED");
		setTone("good");
		setLog(
			settled > 0
				? `[PG 거절 확인 → 단일 트랜잭션 해제 + FIFO 상계] 묶여 있던 예약 ${freed}P가 풀리는 즉시 같은 비관적 락 안에서 미회수 원장 ${settled}P를 먼저 상계했습니다! 중간에 새 결제가 끼어들 틈이 없습니다.`
				: `[PG 거절 확인 → 예약 해제] 묶여 있던 ${freed}P가 가용 잔액으로 안전하게 복원되었습니다.`
		);
	};

	const resolvePgApproved = () => {
		if (checkout !== "PG_PENDING") return;
		setReserved(0);
		setCheckout("CONFIRMED");
		setTone("good");
		setLog("[PG 승인 뒤늦게 확인 → 예약 확정] 동결해 두었던 RESERVED 100P가 실제 사용(CONFIRMED)으로 안전하게 확정되었습니다.");
	};

	const earnNewPoints = () => {
		const inflow = 300;
		const settled = Math.min(recoveryDebt, inflow);
		const added = inflow - settled;
		setRecoveryDebt((d) => d - settled);
		setAvailable((a) => a + added);
		setTone("good");
		setLog(
			settled > 0
				? `[신규 도서 구매 적립 +${inflow}P] 포인트가 유입되자 미회수 원장에서 오래된 순서(FIFO)로 ${settled}P가 자동 상계되고, 남은 ${added}P가 가용 잔액에 더해졌습니다.`
				: `[신규 도서 구매 적립 +${inflow}P] 미회수 원장 잔액이 없어 ${inflow}P 전액이 가용 잔액으로 적립되었습니다.`
		);
	};

	return (
		<div className="bv-sim" role="region" aria-label="결제 포인트 예약 및 미회수 원장 상계 시뮬레이터">
			<div className="bv-sim__top">
				<div>
					<div className="bv-sim__eyebrow">
						<span className="bv-sim__dot" /> Interactive Lab
					</div>
					<p className="bv-sim__title">PG 타임아웃 예약 동결 & 리뷰 삭제 미회수 원장(FIFO) 상태 머신</p>
					<p className="bv-sim__subtitle">
						불확실한 PG 타임아웃과 잔액 부족 회수가 겹칠 때 세 장부의 숫자가 어떻게 정합성을 지키는지 직접 조작해 보세요.
					</p>
				</div>
				<div className="bv-sim__stat">
					<span className="bv-sim__stat-label">총 보유 (가용 + 예약)</span>
					<span className="bv-sim__stat-value bv-sim__stat-value--good">
						{available + reserved}P {recoveryDebt > 0 ? `(미회수 ${recoveryDebt}P)` : ""}
					</span>
				</div>
			</div>

			<div className="bv-sim__toolbar">
				<div className="bv-sim__actions">
					<button
						type="button"
						className="bv-sim__btn bv-sim__btn--primary"
						onClick={startCheckoutTimeout}
					>
						1. 결제 100P 예약 & PG 타임아웃
					</button>
					{checkout === "PG_PENDING" && (
						<button
							type="button"
							className="bv-sim__btn bv-sim__btn--danger"
							onClick={tryUserCancelDuringPending}
						>
							사용자 임의 취소 시도
						</button>
					)}
					<button type="button" className="bv-sim__btn" onClick={deleteReviewReclaim}>
						2. 리뷰 삭제 (-500P 회수)
					</button>
					{checkout === "PG_PENDING" && (
						<>
							<button type="button" className="bv-sim__btn" onClick={resolvePgRejectedAndSettle}>
								3-A. PG 거절 확인 (해제+상계)
							</button>
							<button type="button" className="bv-sim__btn" onClick={resolvePgApproved}>
								3-B. PG 지연 승인 확인 (확정)
							</button>
						</>
					)}
					<button type="button" className="bv-sim__btn" onClick={earnNewPoints}>
						+300P 신규 적립 유입
					</button>
					<button type="button" className="bv-sim__btn bv-sim__btn--ghost" onClick={resetAll}>
						초기화
					</button>
				</div>
			</div>

			<div className="bv-sim__stage">
				<div className="bv-sim__grid">
					<div className="bv-sim__panel">
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">쓸 수 있는 가용 잔액</span>
							<span className="bv-sim__pill">항상 ≥ 0P 보장</span>
						</div>
						<div className="bv-sim__metric">{available} P</div>
						<div className="bv-sim__panel-body">억지 음수 잔액(-300P)을 절대 허용하지 않습니다.</div>
					</div>

					<div
						className={`bv-sim__panel ${
							reserved > 0 ? "bv-sim__panel--bad" : checkout === "CONFIRMED" ? "bv-sim__panel--good" : ""
						}`}
					>
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">결제 예약 동결분 (RESERVED)</span>
							<span
								className={`bv-sim__pill ${
									reserved > 0 ? "bv-sim__pill--bad" : "bv-sim__pill--good"
								}`}
							>
								{checkout}
							</span>
						</div>
						<div className="bv-sim__metric">{reserved} P</div>
						<div className="bv-sim__panel-body">
							PG 미확정 구간에 이중 사용과 리뷰 회수 침범으로부터 보호됩니다.
						</div>
					</div>

					<div className={`bv-sim__panel ${recoveryDebt > 0 ? "bv-sim__panel--good" : ""}`}>
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">미회수 원장 (point_recovery)</span>
							<span className="bv-sim__pill bv-sim__pill--good">FIFO 자동 상계</span>
						</div>
						<div className="bv-sim__metric">{recoveryDebt} P</div>
						<div className="bv-sim__panel-body">
							이후 적립·취소 복원·예약 해제 유입 시 한 호흡으로 차감됩니다.
						</div>
					</div>
				</div>
			</div>

			<div
				className={`bv-sim__log ${
					tone === "good" ? "bv-sim__log--good" : tone === "bad" ? "bv-sim__log--bad" : ""
				}`}
			>
				{log}
			</div>
		</div>
	);
}
