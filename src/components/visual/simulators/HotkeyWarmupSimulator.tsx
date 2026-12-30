import React, { useState } from "react";

type Tab = "hotkey" | "warmup";
type WarmupMode = "none" | "aotOnly" | "httpOnly" | "aotAndHttp";

const LOAD_STEPS = [
	{
		label: "목표 200 req/s",
		bottleneck: "쿠폰 대상 테이블 풀스캔",
		before: "p95 831ms",
		after: "p95 19ms",
		change: "복합 인덱스 추가 · 읽는 행 1,000 → 1행",
		note: "상품 본문이 아니라 함께 조회하던 적용 가능 쿠폰 테이블이 첫 병목이었습니다.",
	},
	{
		label: "목표 1,000 req/s",
		bottleneck: "반복되는 DB 조회",
		before: "482 TPS · p95 1,857ms · 실패 39,460건",
		after: "1,000 TPS · p95 33ms",
		change: "쿠폰 대상 Redis 1분 캐시 · SELECT 175,327 → 14회",
		note: "쿼리가 빨라져도 요청마다 DB를 조회하면 처리량이 482 TPS에서 멈춥니다.",
	},
	{
		label: "목표 5,000 req/s",
		bottleneck: "요청마다 반복되는 Redis 왕복",
		before: "1,377 TPS · 요청당 CPU 1,511µs",
		after: "3,969 TPS · 요청당 CPU 517µs",
		change: "쿠폰 ID 로컬 캐시 1초 추가",
		note: "이후 보안 필터 지표를 끄고 상품 상세에도 로컬 캐시를 붙여 요청당 CPU 시간을 241µs까지 줄였습니다.",
	},
	{
		label: "목표 8,000 req/s",
		bottleneck: "요청 ID 생성 · 콘솔 로그",
		before: "p95 92ms · 요청당 CPU 299µs",
		after: "p95 25ms · 요청당 CPU 239µs",
		change: "ThreadLocalRandom · 정상 요청 DEBUG · 비동기 로그",
		note: "모든 개선을 적용한 뒤 목표 15,000 req/s로 20초 동안 측정한 최고 처리량은 14,826 TPS입니다.",
	},
];

const WARMUP_DATA: Record<
	WarmupMode,
	{
		label: string;
		tone: "good" | "bad";
		ready: string;
		open: string;
		p95Label: string;
		p95: string;
		p95Note: string;
		stable: string;
		desc: string;
	}
> = {
	none: {
		label: "웜업 없음",
		tone: "bad",
		ready: "13.5초",
		open: "기동 직후 트래픽을 받습니다.",
		p95Label: "첫 10초 p95",
		p95: "2,556ms",
		p95Note: "40초 동안 200ms 초과·미전송 19.5%",
		stable: "22.6초",
		desc: "13.5초에 트래픽을 받지만, 이후 약 9초 동안 실제 사용자 요청이 느린 응답을 겪습니다.",
	},
	aotOnly: {
		label: "AOT Cache만",
		tone: "bad",
		ready: "8.9초",
		open: "기동 직후 트래픽을 받습니다.",
		p95Label: "첫 40초 p95 (별도 실험)",
		p95: "2,064ms",
		p95Note: "같은 실험에서 캐시 없음은 1,669ms",
		stable: "미집계",
		desc: "기동은 13.5초에서 8.9초로 빨라졌지만, 첫 40초 p95는 10쌍 모두 나빠졌습니다. 다른 세 조건과 측정 구간이 다르므로 p95를 직접 비교하지 않습니다.",
	},
	httpOnly: {
		label: "웜업만",
		tone: "good",
		ready: "13.2초",
		open: "웜업 8.8초 뒤 트래픽을 받습니다.",
		p95Label: "첫 10초 p95",
		p95: "26.6ms",
		p95Note: "200ms 초과·미전송 0.0%",
		stable: "22.1초",
		desc: "트래픽을 막은 채 요청 2,000건을 먼저 처리합니다. 첫 응답은 빨라지지만 트래픽을 받는 시점은 늦어집니다.",
	},
	aotAndHttp: {
		label: "AOT Cache + 웜업",
		tone: "good",
		ready: "8.7초",
		open: "웜업 9.9초 뒤 트래픽을 받습니다.",
		p95Label: "첫 10초 p95",
		p95: "33.0ms",
		p95Note: "200ms 초과·미전송 0.0%",
		stable: "18.5초",
		desc: "AOT Cache가 줄인 기동 시간으로 웜업 비용을 덜어 냅니다. 그래도 웜업이 없을 때보다 트래픽을 약 5초 늦게 받습니다.",
	},
};

export default function HotkeyWarmupSimulator() {
	const [tab, setTab] = useState<Tab>("hotkey");
	const [stepIdx, setStepIdx] = useState<number>(3);
	const [warmupMode, setWarmupMode] = useState<WarmupMode>("aotAndHttp");

	const step = LOAD_STEPS[stepIdx];
	const wm = WARMUP_DATA[warmupMode];

	return (
		<div className="bv-sim" role="region" aria-label="부하 단계별 병목과 배포 직후 JVM 웜업 비교 시뮬레이터">
			<div className="bv-sim__top">
				<div>
					<div className="bv-sim__eyebrow">
						<span className="bv-sim__dot" /> Interactive Lab
					</div>
					<p className="bv-sim__title">부하 단계별 병목과 배포 직후 응답 시간</p>
					<p className="bv-sim__subtitle">
						목표 부하와 웜업 조건을 바꾸며 로컬 환경에서 측정한 결과를 비교해 보세요.
					</p>
				</div>
				<div className="bv-sim__stat">
					<span className="bv-sim__stat-label">
						{tab === "hotkey" ? "개선 후" : wm.p95Label}
					</span>
					<span
						className={`bv-sim__stat-value ${
							tab === "hotkey" || wm.tone === "good"
								? "bv-sim__stat-value--good"
								: "bv-sim__stat-value--bad"
						}`}
					>
						{tab === "hotkey" ? step.after.split(" · ")[0] : wm.p95}
					</span>
				</div>
			</div>

			<div className="bv-sim__toolbar">
				<div className="bv-sim__modes" role="tablist">
					<button
						type="button"
						className={`bv-sim__mode ${tab === "hotkey" ? "is-active-good" : ""}`}
						onClick={() => setTab("hotkey")}
					>
						부하별 병목
					</button>
					<button
						type="button"
						className={`bv-sim__mode ${tab === "warmup" ? "is-active-good" : ""}`}
						onClick={() => setTab("warmup")}
					>
						배포 직후 응답
					</button>
				</div>
			</div>

			{tab === "hotkey" ? (
				<>
					<div className="bv-sim__stage">
						<div className="bv-sim__slider-row" style={{ marginBottom: "0.9rem" }}>
							<label
								htmlFor="rps-slider"
								style={{ fontSize: "0.82rem", fontWeight: 700, color: "var(--bv-ink)" }}
							>
								{step.label}
							</label>
							<input
								id="rps-slider"
								className="bv-sim__slider"
								type="range"
								min={0}
								max={LOAD_STEPS.length - 1}
								step={1}
								value={stepIdx}
								onChange={(e) => setStepIdx(Number(e.target.value))}
							/>
						</div>

						<div className="bv-sim__grid">
							<div className="bv-sim__panel bv-sim__panel--bad">
								<div className="bv-sim__panel-head">
									<span className="bv-sim__panel-title">드러난 병목</span>
									<span className="bv-sim__pill bv-sim__pill--bad">개선 전</span>
								</div>
								<div
									style={{
										fontSize: "0.84rem",
										fontWeight: 700,
										color: "var(--bv-bad-ink)",
										marginBottom: "0.25rem",
									}}
								>
									{step.bottleneck}
								</div>
								<div className="bv-sim__panel-body">{step.before}</div>
							</div>

							<div className="bv-sim__panel bv-sim__panel--good">
								<div className="bv-sim__panel-head">
									<span className="bv-sim__panel-title">적용한 개선</span>
									<span className="bv-sim__pill bv-sim__pill--good">개선 후</span>
								</div>
								<div
									style={{
										fontSize: "0.84rem",
										fontWeight: 700,
										color: "var(--bv-good-ink)",
										marginBottom: "0.25rem",
									}}
								>
									{step.after}
								</div>
								<div className="bv-sim__panel-body">{step.change}</div>
							</div>
						</div>
					</div>
					<div className="bv-sim__log bv-sim__log--good">{step.note}</div>
				</>
			) : (
				<>
					<div className="bv-sim__toolbar" style={{ marginTop: "-0.25rem" }}>
						<div className="bv-sim__modes">
							{(Object.keys(WARMUP_DATA) as WarmupMode[]).map((k) => {
								const item = WARMUP_DATA[k];
								const active = warmupMode === k;
								return (
									<button
										key={k}
										type="button"
										className={`bv-sim__mode ${
											active
												? item.tone === "good"
													? "is-active-good"
													: "is-active-bad"
												: ""
										}`}
										onClick={() => setWarmupMode(k)}
									>
										{item.label}
									</button>
								);
							})}
						</div>
					</div>

					<div className="bv-sim__stage">
						<div className="bv-sim__grid">
							<div className="bv-sim__panel">
								<div className="bv-sim__panel-head">
									<span className="bv-sim__panel-title">앱 기동 (웜업 제외)</span>
								</div>
								<div className="bv-sim__metric">{wm.ready}</div>
								<div className="bv-sim__panel-body">
									{wm.open}
								</div>
							</div>

							<div
								className={`bv-sim__panel ${
									wm.tone === "good" ? "bv-sim__panel--good" : "bv-sim__panel--bad"
								}`}
							>
								<div className="bv-sim__panel-head">
									<span className="bv-sim__panel-title">{wm.p95Label}</span>
								</div>
								<div className="bv-sim__metric">{wm.p95}</div>
								<div className="bv-sim__panel-body">{wm.p95Note}</div>
							</div>

							<div className="bv-sim__panel">
								<div className="bv-sim__panel-head">
									<span className="bv-sim__panel-title">컨테이너 시작부터 응답 안정까지</span>
								</div>
								<div className="bv-sim__metric">{wm.stable}</div>
								<div className="bv-sim__panel-body">
									{warmupMode === "aotOnly" ? "이 조건은 안정 시점을 집계하지 않음" : "10회 측정 중앙값"}
								</div>
							</div>
						</div>
					</div>

					<div
						className={`bv-sim__log ${wm.tone === "good" ? "bv-sim__log--good" : "bv-sim__log--bad"}`}
					>
						{wm.desc}
					</div>
				</>
			)}
		</div>
	);
}
