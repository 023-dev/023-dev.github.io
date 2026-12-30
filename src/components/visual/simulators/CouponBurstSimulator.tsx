import React, { useEffect, useState } from "react";

type CouponMode = "nolock" | "pessimistic" | "workers4" | "gateAsync";

const CONFIG: Record<
	CouponMode,
	{
		label: string;
		tone: "good" | "bad";
		counterTarget: number;
		ownedTarget: number;
		rps: string;
		p99: string;
		dbHits: string;
		lockWaits: string;
		summary: string;
	}
> = {
	nolock: {
		label: "락 없음 (Check-Then-Act)",
		tone: "bad",
		counterTarget: 5000,
		ownedTarget: 23450,
		rps: "초과 발급 발생",
		p99: "정합성 붕괴",
		dbHits: "23,450건 INSERT",
		lockWaits: "잠금 없음 (갱신 손실)",
		summary:
			"여러 스레드가 동시에 같은 issued_quantity(4,999)를 읽고 통과합니다. 카운터는 5,000에서 멈춘 것처럼 보이지만, 실제 보유 쿠폰 테이블(owned_coupon)에는 23,450장(4.7배)이 기록됩니다.",
	},
	pessimistic: {
		label: "MySQL 비관적 락 단독",
		tone: "bad",
		counterTarget: 5000,
		ownedTarget: 5000,
		rps: "894.7 RPS (83% 실패)",
		p99: "9,500 ms",
		dbHits: "거절 요청까지 DB 직접 조회",
		lockWaits: "단일 행 잠금 직렬 대기",
		summary:
			"카운터와 실제 발급 행 수는 5,000 : 5,000으로 정확히 일치합니다. 하지만 오픈 전 연타와 매진 후 요청까지 쿠폰 1행의 비관적 락 앞에 한 줄로 대기하면서 처리량이 894.7 RPS에 머뭅니다.",
	},
	workers4: {
		label: "비동기 워커 4개 단순 증설",
		tone: "bad",
		counterTarget: 5000,
		ownedTarget: 5000,
		rps: "단일 행 락 경합 급증",
		p99: "1,306.55 ms (32배 악화)",
		dbHits: "워커 4개 동시 UPDATE 충돌",
		lockWaits: "7,089회 (누적 30.1초 대기)",
		summary:
			"큐를 빠르게 비우려고 워커를 4개로 늘렸더니, 네 워커가 동시에 같은 쿠폰 행(coupon.id = 1)을 갱신하며 InnoDB 행 락 대기가 7,089회 발생해 API p99가 40.71ms에서 1,306.55ms로 급증했습니다.",
	},
	gateAsync: {
		label: "매진 게이트 · SWR + Kafka 비동기",
		tone: "good",
		counterTarget: 5000,
		ownedTarget: 5000,
		rps: "5,000 RPS 안정 처리",
		p99: "6.12 ms (정책) / 5.35 ms (매진)",
		dbHits: "매진 후 DB 조회 60 → 2회",
		lockWaits: "단일 컨슈머 통제 + 60초 대사",
		summary:
			"거절될 요청은 인스턴스 로컬 1초 매진 게이트와 SWR 정책 캐시가 앞단에서 5~6ms 안에 응답하고, 유효한 5,000건만 Redis Lua 원자 차감 및 Outbox 스트림·Kafka를 거쳐 제어된 동시성으로 MySQL에 저장합니다.",
	},
};

export default function CouponBurstSimulator() {
	const [mode, setMode] = useState<CouponMode>("nolock");
	const [progress, setProgress] = useState<number>(1);
	const [running, setRunning] = useState<boolean>(false);

	useEffect(() => {
		if (!running) return;
		let frame = 0;
		const totalFrames = 26;
		const timer = window.setInterval(() => {
			frame += 1;
			if (frame >= totalFrames) {
				setProgress(1);
				setRunning(false);
				window.clearInterval(timer);
			} else {
				setProgress(frame / totalFrames);
			}
		}, 28);
		return () => window.clearInterval(timer);
	}, [running]);

	const fireBurst = (targetMode = mode) => {
		setMode(targetMode);
		setProgress(0.04);
		setRunning(true);
	};

	const cfg = CONFIG[mode];
	const curCounter = Math.round(cfg.counterTarget * progress);
	const curOwned = Math.round(cfg.ownedTarget * progress);
	const maxScale = 25000;

	return (
		<div className="bv-sim" role="region" aria-label="선착순 5,000장 쿠폰 동시 부하 시뮬레이터">
			<div className="bv-sim__top">
				<div>
					<div className="bv-sim__eyebrow">
						<span className="bv-sim__dot" /> Interactive Lab
					</div>
					<p className="bv-sim__title">5,000장 한정 쿠폰에 초당 5,000건 동시 부하 실험</p>
					<p className="bv-sim__subtitle">
						단계별 아키텍처를 전환하며 카운터(issued_quantity)와 실제 발급 행(owned_coupon), 꼬리 지연을 비교해 보세요.
					</p>
				</div>
				<div className="bv-sim__stat">
					<span className="bv-sim__stat-label">실제 발급된 쿠폰</span>
					<span
						className={`bv-sim__stat-value ${
							curOwned > 5000 ? "bv-sim__stat-value--bad" : "bv-sim__stat-value--good"
						}`}
					>
						{curOwned.toLocaleString()} / 5,000장
					</span>
				</div>
			</div>

			<div className="bv-sim__toolbar">
				<div className="bv-sim__modes" role="tablist" aria-label="쿠폰 아키텍처 단계">
					{(Object.keys(CONFIG) as CouponMode[]).map((key) => {
						const item = CONFIG[key];
						const active = mode === key;
						return (
							<button
								key={key}
								type="button"
								className={`bv-sim__mode ${
									active ? (item.tone === "good" ? "is-active-good" : "is-active-bad") : ""
								}`}
								onClick={() => fireBurst(key)}
							>
								{item.label}
							</button>
						);
					})}
				</div>
				<div className="bv-sim__actions">
					<button
						type="button"
						className="bv-sim__btn bv-sim__btn--primary"
						disabled={running}
						onClick={() => fireBurst(mode)}
					>
						{running ? "부하 인가 중…" : "5,000 RPS 부하 실행"}
					</button>
				</div>
			</div>

			<div className="bv-sim__stage">
				<div style={{ display: "grid", gap: "0.75rem", marginBottom: "0.85rem" }}>
					<div>
						<div
							style={{
								display: "flex",
								justifyContent: "space-between",
								fontSize: "0.8rem",
								fontWeight: 600,
							}}
						>
							<span>쿠폰 테이블 카운터 (coupon.issued_quantity)</span>
							<span>{curCounter.toLocaleString()}장</span>
						</div>
						<div className="bv-sim__bar-track">
							<div
								className="bv-sim__bar-fill bv-sim__bar-fill--neutral"
								style={{ width: `${Math.min(100, (curCounter / maxScale) * 100)}%` }}
							/>
						</div>
					</div>

					<div>
						<div
							style={{
								display: "flex",
								justifyContent: "space-between",
								fontSize: "0.8rem",
								fontWeight: 700,
								color: curOwned > 5000 ? "var(--bv-bad-ink)" : "var(--bv-good-ink)",
							}}
						>
							<span>실제 발급 이력 행 수 (owned_coupon COUNT)</span>
							<span>
								{curOwned.toLocaleString()}장{" "}
								{curOwned > 5000 ? `(+${(curOwned - 5000).toLocaleString()}장 초과)` : "(정확히 일치)"}
							</span>
						</div>
						<div className="bv-sim__bar-track">
							<div
								className={`bv-sim__bar-fill ${curOwned > 5000 ? "bv-sim__bar-fill--bad" : ""}`}
								style={{ width: `${Math.min(100, (curOwned / maxScale) * 100)}%` }}
							/>
						</div>
					</div>
				</div>

				<div className="bv-sim__grid">
					<div className="bv-sim__panel">
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">처리량 · 결과</span>
						</div>
						<div className="bv-sim__panel-body" style={{ fontWeight: 700, color: "var(--bv-ink)" }}>
							{cfg.rps}
						</div>
					</div>
					<div className="bv-sim__panel">
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">꼬리 지연 (p99)</span>
						</div>
						<div
							className="bv-sim__panel-body"
							style={{
								fontWeight: 700,
								color: cfg.tone === "good" ? "var(--bv-good-ink)" : "var(--bv-bad-ink)",
							}}
						>
							{cfg.p99}
						</div>
					</div>
					<div className="bv-sim__panel">
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">MySQL 잠금 · 조회 부하</span>
						</div>
						<div className="bv-sim__panel-body">
							{cfg.lockWaits} · {cfg.dbHits}
						</div>
					</div>
				</div>
			</div>

			<div className={`bv-sim__log ${cfg.tone === "good" ? "bv-sim__log--good" : "bv-sim__log--bad"}`}>
				{cfg.summary}
			</div>
		</div>
	);
}
