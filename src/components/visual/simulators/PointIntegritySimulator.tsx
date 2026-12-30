import React, { useState } from "react";

type ReservationPhase = "NONE" | "RESERVED_TIMEOUT" | "CONFIRMED" | "RELEASED";

export default function PointIntegritySimulator() {
	const [available, setAvailable] = useState<number>(200);
	const [reserved, setReserved] = useState<number>(0);
	const [recoveryDebt, setRecoveryDebt] = useState<number>(0);
	const [phase, setPhase] = useState<ReservationPhase>("NONE");
	const [tone, setTone] = useState<"" | "good" | "bad">("");
	const [log, setLog] = useState<string>(
		"초기 잔액 200P 상태에서 '1. 결제 100P 예약 후 PG 타임아웃'을 누른 뒤, '2. 텍스트 리뷰 삭제(1,000P 회수)'와 '3. 재확인 결과 반영 / 포인트 유입'을 순서대로 눌러 보세요."
	);

	const resetAll = () => {
		setAvailable(200);
		setReserved(0);
		setRecoveryDebt(0);
		setPhase("NONE");
		setTone("");
		setLog("상태를 초기화했습니다 (가용 잔액 200P · 예약 0P · 미회수 원장 0P).");
	};

	const startCheckoutTimeout = () => {
		if (phase === "RESERVED_TIMEOUT") {
			setTone("bad");
			setLog("이미 미확정 PG 작업에 예약 100P가 묶여 있습니다. 결과가 확인되기 전까지는 중복 요청과 취소가 409 PG_PENDING으로 차단됩니다.");
			return;
		}
		if (available < 100) {
			setTone("bad");
			setLog("가용 잔액이 100P 미만이라 새 포인트 예약을 잡을 수 없습니다. 먼저 포인트 유입 버튼을 눌러 보세요.");
			return;
		}
		setAvailable((v) => v - 100);
		setReserved((v) => v + 100);
		setPhase("RESERVED_TIMEOUT");
		setTone("bad");
		setLog(
			"[PG 응답 타임아웃 발생] 실패로 단정해 포인트를 돌려주지 않고 RESERVED(100P) 상태로 유지했습니다. 60초 주기 재확인 스케줄러가 승인 여부를 확인할 때까지 이중 사용이 차단됩니다."
		);
	};

	const tryUserCancelDuringPending = () => {
		if (phase !== "RESERVED_TIMEOUT") return;
		setTone("bad");
		setLog(
			"[주문 취소 차단 · 409 PG_PENDING] 미확정 PG 작업(AssertNoPendingPgOperationUseCase)이 남아 있으므로 주문 취소와 예약 해제를 보류합니다."
		);
	};

	const deleteReviewReclaim = () => {
		const target = 1000;
		const deductedFromAvailable = Math.min(available, target);
		const unpaid = target - deductedFromAvailable;
		setAvailable((v) => v - deductedFromAvailable);
		setRecoveryDebt((v) => v + unpaid);
		setTone("");
		setLog(
			`[텍스트 리뷰 삭제 · 1,000P 회수] 진행 중인 결제 예약분(${reserved}P)은 보호한 채 가용 잔액에서 ${deductedFromAvailable}P만 차감하고, 부족분 ${unpaid}P는 미회수 원장(point_recovery)에 기록했습니다.`
		);
	};

	const resolvePgRejectedAndSettle = () => {
		if (phase !== "RESERVED_TIMEOUT") return;
		const freed = reserved;
		const settled = Math.min(recoveryDebt, freed);
		const remainToAvail = freed - settled;
		setReserved(0);
		setRecoveryDebt((d) => d - settled);
		setAvailable((a) => a + remainToAvail);
		setPhase("RELEASED");
		setTone("good");
		setLog(
			settled > 0
				? `[재확인 결과 거절 · 단일 트랜잭션 해제 및 상계] 예약 ${freed}P가 RELEASED로 풀리는 즉시 같은 비관적 락 안에서 미회수 원장 ${settled}P를 먼저 상계했습니다.`
				: `[재확인 결과 거절 · 예약 해제] 묶여 있던 ${freed}P가 RELEASED로 전환되어 가용 잔액으로 복원되었습니다.`
		);
	};

	const resolvePgApproved = () => {
		if (phase !== "RESERVED_TIMEOUT") return;
		setReserved(0);
		setPhase("CONFIRMED");
		setTone("good");
		setLog("[재확인 결과 승인 · 예약 확정] 유지해 두었던 RESERVED 100P가 CONFIRMED로 확정되어 실제 잔액 차감이 완료되었습니다.");
	};

	const inflowPartialCancelPoints = () => {
		const inflow = 500;
		const settled = Math.min(recoveryDebt, inflow);
		const added = inflow - settled;
		setRecoveryDebt((d) => d - settled);
		setAvailable((a) => a + added);
		setTone("good");
		setLog(
			settled > 0
				? `[결제 부분취소 복원 +${inflow}P] 포인트가 유입되자 미회수 원장에서 오래된 순서(FIFO)로 ${settled}P가 먼저 상계되고, 남은 ${added}P가 가용 잔액에 더해졌습니다.`
				: `[결제 부분취소 복원 +${inflow}P] 미회수 원장 잔액이 없어 ${inflow}P 전액이 가용 잔액으로 복원되었습니다.`
		);
	};

	const reservationPillText =
		phase === "RESERVED_TIMEOUT"
			? "RESERVED"
			: phase === "CONFIRMED"
				? "CONFIRMED"
				: phase === "RELEASED"
					? "RELEASED"
					: "예약 없음";

	return (
		<div className="bv-sim" role="region" aria-label="결제 포인트 예약 및 미회수 원장 상계 시뮬레이터">
			<div className="bv-sim__top">
				<div>
					<div className="bv-sim__eyebrow">
						<span className="bv-sim__dot" /> Interactive Lab
					</div>
					<p className="bv-sim__title">PG 타임아웃 예약 유지 및 리뷰 삭제 미회수 원장(FIFO) 실험</p>
					<p className="bv-sim__subtitle">
						불확실한 PG 타임아웃과 잔액 부족 회수가 겹칠 때 세 장부의 숫자가 어떻게 정합성을 지키는지 직접 조작해 보세요.
					</p>
				</div>
				<div className="bv-sim__stat">
					<span className="bv-sim__stat-label">총 잔액 (가용 + 예약)</span>
					<span className={`bv-sim__stat-value ${phase === "RESERVED_TIMEOUT" ? "bv-sim__stat-value--bad" : ""}`}>
						{available + reserved}P{recoveryDebt > 0 ? ` · 미회수 ${recoveryDebt}P` : ""}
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
						1. 결제 100P 예약 후 PG 타임아웃
					</button>
					{phase === "RESERVED_TIMEOUT" && (
						<button
							type="button"
							className="bv-sim__btn bv-sim__btn--danger"
							onClick={tryUserCancelDuringPending}
						>
							사용자 주문 취소 시도
						</button>
					)}
					<button type="button" className="bv-sim__btn" onClick={deleteReviewReclaim}>
						2. 텍스트 리뷰 삭제 (1,000P 회수)
					</button>
					{phase === "RESERVED_TIMEOUT" && (
						<>
							<button type="button" className="bv-sim__btn" onClick={resolvePgRejectedAndSettle}>
								3-A. 재확인 거절 (해제+상계)
							</button>
							<button type="button" className="bv-sim__btn" onClick={resolvePgApproved}>
								3-B. 재확인 승인 (확정)
							</button>
						</>
					)}
					<button type="button" className="bv-sim__btn" onClick={inflowPartialCancelPoints}>
						+500P 부분취소 포인트 복원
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
							<span className="bv-sim__panel-title">가용 잔액</span>
							<span className="bv-sim__pill">0P 이상 보장</span>
						</div>
						<div className="bv-sim__metric">{available} P</div>
						<div className="bv-sim__panel-body">음수 잔액을 허용하지 않고 현재 쓸 수 있는 금액만 표시합니다.</div>
					</div>

					<div className={`bv-sim__panel ${reserved > 0 ? "bv-sim__panel--bad" : ""}`}>
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">결제 예약금</span>
							<span className={`bv-sim__pill ${reserved > 0 ? "bv-sim__pill--bad" : ""}`}>
								{reservationPillText}
							</span>
						</div>
						<div className="bv-sim__metric">{reserved} P</div>
						<div className="bv-sim__panel-body">
							PG 미확정 구간에 이중 사용과 리뷰 회수 침범으로부터 보호됩니다.
						</div>
					</div>

					<div className="bv-sim__panel">
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">미회수 원장</span>
							<span className="bv-sim__pill">FIFO 자동 상계</span>
						</div>
						<div className="bv-sim__metric">{recoveryDebt} P</div>
						<div className="bv-sim__panel-body">
							이후 적립·취소 복원·예약 해제 시 동일 트랜잭션 안에서 차감됩니다.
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
