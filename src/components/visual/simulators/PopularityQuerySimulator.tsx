import React, { useEffect, useState } from "react";

type QueryMode = "singleJoin" | "twoPhase";

export default function PopularityQuerySimulator() {
	const [mode, setMode] = useState<QueryMode>("singleJoin");
	const [running, setRunning] = useState<boolean>(false);
	const [progress, setProgress] = useState<number>(1);

	useEffect(() => {
		if (!running) return;
		const totalTicks = mode === "singleJoin" ? 32 : 5;
		let tick = 0;
		const timer = window.setInterval(() => {
			tick += 1;
			if (tick >= totalTicks) {
				setProgress(1);
				setRunning(false);
				window.clearInterval(timer);
			} else {
				setProgress(tick / totalTicks);
			}
		}, 45);
		return () => window.clearInterval(timer);
	}, [running, mode]);

	const runQuery = (nextMode: QueryMode) => {
		setMode(nextMode);
		setProgress(0.05);
		setRunning(true);
	};

	const isTwoPhase = mode === "twoPhase";
	const scannedRows = isTwoPhase
		? Math.max(1, Math.round(21 * progress))
		: Math.round(2610000 * progress);
	const elapsedMs = isTwoPhase
		? (143.94 * progress).toFixed(2)
		: (11366.03 * progress).toFixed(0);

	return (
		<div className="bv-sim" role="region" aria-label="261만 행 인기순 목록 조회 실행 계획 시뮬레이터">
			<div className="bv-sim__top">
				<div>
					<div className="bv-sim__eyebrow">
						<span className="bv-sim__dot" /> Interactive Lab
					</div>
					<p className="bv-sim__title">261만 행 인기순 첫 페이지(LIMIT 21) 실행 계획 비교</p>
					<p className="bv-sim__subtitle">
						단일 조인 정렬(filesort)과 스냅샷 커버링 인덱스 기반 2단계 분리 조회를 전환해 스캔 행 수와 소요 시간을 비교해 보세요.
					</p>
				</div>
				<div className="bv-sim__stat">
					<span className="bv-sim__stat-label">첫 페이지 응답 시간</span>
					<span
						className={`bv-sim__stat-value ${
							isTwoPhase ? "bv-sim__stat-value--good" : "bv-sim__stat-value--bad"
						}`}
					>
						{Number(elapsedMs).toLocaleString()} ms
					</span>
				</div>
			</div>

			<div className="bv-sim__toolbar">
				<div className="bv-sim__modes">
					<button
						type="button"
						className={`bv-sim__mode ${!isTwoPhase ? "is-active-bad" : ""}`}
						onClick={() => runQuery("singleJoin")}
					>
						AS-IS · 세 테이블 단일 조인 + filesort
					</button>
					<button
						type="button"
						className={`bv-sim__mode ${isTwoPhase ? "is-active-good" : ""}`}
						onClick={() => runQuery("twoPhase")}
					>
						TO-BE · 2단계 분리 조회 (4키 커버링 인덱스)
					</button>
				</div>
				<div className="bv-sim__actions">
					<button
						type="button"
						className="bv-sim__btn bv-sim__btn--primary"
						disabled={running}
						onClick={() => runQuery(mode)}
					>
						{running ? "쿼리 실행 중…" : "LIMIT 21 쿼리 다시 실행"}
					</button>
				</div>
			</div>

			<div className="bv-sim__stage">
				<div style={{ marginBottom: "0.9rem" }}>
					<div
						style={{
							display: "flex",
							justifyContent: "space-between",
							gap: "0.75rem",
							flexWrap: "wrap",
							fontSize: "0.8rem",
							fontWeight: 700,
							color: isTwoPhase ? "var(--bv-good-ink)" : "var(--bv-bad-ink)",
						}}
					>
						<span>
							{isTwoPhase
								? "1단계 정렬 인덱스 상위 21행 스캔 후 즉시 종료"
								: "옵티마이저가 books 261만 행부터 조인한 뒤 임시 공간 전체 정렬"}
						</span>
						<span>읽은 행 수: {scannedRows.toLocaleString()}행</span>
					</div>
					<div className="bv-sim__bar-track">
						<div
							className={`bv-sim__bar-fill ${!isTwoPhase ? "bv-sim__bar-fill--bad" : ""}`}
							style={{
								width: isTwoPhase ? `${Math.max(3, progress * 4)}%` : `${progress * 100}%`,
							}}
						/>
					</div>
				</div>

				<div className="bv-sim__grid">
					<div className="bv-sim__panel">
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">드라이빙 테이블</span>
							<span className="bv-sim__pill">{isTwoPhase ? "스냅샷 고정" : "옵티마이저 선택"}</span>
						</div>
						<div className="bv-sim__panel-body">
							{isTwoPhase
								? "product_popularity_snapshots 4키 내림차순 커버링 인덱스부터 스캔"
								: "FROM 순서와 무관하게 books 테이블 261만 행 스캔부터 시작"}
						</div>
					</div>

					<div className={`bv-sim__panel ${isTwoPhase ? "bv-sim__panel--good" : "bv-sim__panel--bad"}`}>
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">순수 랭킹 SQL</span>
							<span className={`bv-sim__pill ${isTwoPhase ? "bv-sim__pill--good" : "bv-sim__pill--bad"}`}>
								{isTwoPhase ? "21행 스캔" : "filesort"}
							</span>
						</div>
						<div className="bv-sim__metric">{isTwoPhase ? "0.363 ms" : "13,282 ms"}</div>
						<div className="bv-sim__panel-body">
							{isTwoPhase ? "확정된 21개 ID만 IN 절로 상세 조회·조립" : "전체를 정렬한 맨 끝에야 LIMIT 21 적용"}
						</div>
					</div>

					<div className="bv-sim__panel">
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">배포 · 캐시 보호</span>
							<span className="bv-sim__pill">{isTwoPhase ? "인덱스 공존" : "배포 경계"}</span>
						</div>
						<div className="bv-sim__panel-body">
							{isTwoPhase
								? "2키·4키 인덱스 공존 유지 + 세대 키 단일 삭제로 캐시 덮어쓰기 차단"
								: "구버전 인덱스를 바로 삭제하면 롤링 배포 중 구버전 인스턴스에서 풀스캔 발생"}
						</div>
					</div>
				</div>
			</div>

			<div className={`bv-sim__log ${isTwoPhase ? "bv-sim__log--good" : "bv-sim__log--bad"}`}>
				{isTwoPhase
					? "쿼리를 상위 21개 ID 확정과 21건 상세 조회 두 단계로 분리하자 옵티마이저가 다른 테이블부터 스캔하지 않고 스냅샷 정렬 인덱스 상위 21행만 읽은 뒤 멈춥니다 (11,366.03ms → 143.94ms, 약 79배 단축)."
					: "스냅샷 테이블과 인덱스가 있어도 세 테이블 조건이 한 쿼리에 얽히면 옵티마이저가 261만 행 전체를 먼저 합치고 filesort를 수행합니다."}
			</div>
		</div>
	);
}
