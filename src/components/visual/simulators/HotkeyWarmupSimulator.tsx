import React, { useState } from "react";

type Tab = "hotkey" | "warmup";
type WarmupMode = "none" | "aotOnly" | "aotAndHttp";

const LOAD_STEPS = [
	{
		targetRps: 200,
		label: "200 RPS (가벼운 진입)",
		bottleneck: "DB · coupon_target 풀스캔",
		beforeTps: "200 TPS (p95 831ms)",
		afterTps: "200 TPS (p95 19ms)",
		cpuPerReq: "복합 인덱스 추가 → 스캔 1,000행 → 1행",
		note: "상품 본문이 아니라 옆에 붙은 '적용 가능 쿠폰' 테이블 풀스캔이 가장 먼저 비명을 질렀습니다.",
	},
	{
		targetRps: 1000,
		label: "1,000 RPS (인덱스만 있을 때)",
		bottleneck: "DB 커넥션 풀 고갈 (17.5만 SELECT)",
		beforeTps: "482 TPS (실패 39,460건)",
		afterTps: "1,000 TPS (p95 33ms, 실패 0)",
		cpuPerReq: "Redis 1분 캐시 추가 → DB 조회 175,327회 → 14회",
		note: "쿼리가 1행 스캔으로 빨라져도 요청마다 짧은 SELECT 3번이 누적되자 482 TPS에서 커넥션 풀이 말라붙었습니다.",
	},
	{
		targetRps: 5000,
		label: "5,000 RPS (Redis 단독 캐시)",
		bottleneck: "Redis 소켓 왕복 + Security 필터 메트릭",
		beforeTps: "1,377 TPS (CPU 포화)",
		afterTps: "3,969 TPS → 필터 정리 후 p95 97ms",
		cpuPerReq: "1초 로컬 Caffeine(Single-Flight) + 재고(/stock) 수명 분리 → CPU 1,511µs → 241µs",
		note: "DB를 걷어내자 초당 수천 번 Redis 소켓을 왕복하고 JSON을 역직렬화하는 CPU 비용이 새 병목으로 올라왔습니다.",
	},
	{
		targetRps: 15000,
		label: "15,000 RPS 피크 (I/O 제거 이후)",
		bottleneck: "UUID SecureRandom 락 + 동기 콘솔 INFO 로그",
		beforeTps: "8,000 RPS 구간 스레드 줄서기 (p95 92ms)",
		afterTps: "14,826 TPS 피크 (p95 21ms, 실패 0%)",
		cpuPerReq: "ThreadLocalRandom + 오류·지연만 Async 로깅 + CompactObjectHeaders → 239µs/req",
		note: "네트워크 I/O가 사라지자 평소엔 보이지 않던 UUID.randomUUID() 내부 락과 표준 출력 락이 맨 꼭대기 병목이 되었습니다.",
	},
];

const WARMUP_DATA: Record<
	WarmupMode,
	{
		label: string;
		tone: "good" | "bad";
		readySec: number;
		First10sP95: string;
		dropped: string;
		totalStableSec: string;
		desc: string;
	}
> = {
	none: {
		label: "웜업 없음 (기본 기동)",
		tone: "bad",
		readySec: 13.5,
		First10sP95: "2,556 ms",
		dropped: "160건 누락 (19.5%)",
		totalStableSec: "22.6초",
		desc: "13.5초 만에 문을 열지만, 차가운 인터프리터·클래스 로딩·직렬화 초기화가 실제 사용자 요청 스레드 위에서 한꺼번에 터지며 첫 10초 p95가 2.55초까지 치솟습니다.",
	},
	aotOnly: {
		label: "Java 25 AOT Cache 단독 (반전)",
		tone: "bad",
		readySec: 8.9,
		First10sP95: "2,064 ms (오히려 악화)",
		dropped: "초반 CPU 경합 지연",
		totalStableSec: "초반 40초 불안정",
		desc: "기동(Ready)은 13.5초 → 8.9초로 확실히 빨라졌지만, 덜 데워진 채로 트래픽을 맞아 백그라운드 JIT와 요청 스레드가 2코어를 두고 다투며 초반 응답 지연은 10번 모두 나빠졌습니다.",
	},
	aotAndHttp: {
		label: "AOT Cache + 자체 루프백 HTTP 2,000건 예열",
		tone: "good",
		readySec: 8.7,
		First10sP95: "33.0 ms (-98.7%)",
		dropped: "0건 (0.0%)",
		totalStableSec: "18.5초 (-18%)",
		desc: "Readiness 503으로 문을 닫아 둔 채 루프백 HTTP 2,000건으로 Tomcat~필터~Jackson~JPA까지 모두 달군 뒤 문을 엽니다. AOT Cache는 예열로 늘어날 기동 시간을 앞단에서 4.5초 덜어 주는 보완재가 됩니다.",
	},
};

export default function HotkeyWarmupSimulator() {
	const [tab, setTab] = useState<Tab>("hotkey");
	const [stepIdx, setStepIdx] = useState<number>(3);
	const [warmupMode, setWarmupMode] = useState<WarmupMode>("aotAndHttp");

	const step = LOAD_STEPS[stepIdx];
	const wm = WARMUP_DATA[warmupMode];

	return (
		<div className="bv-sim" role="region" aria-label="핫키 부하 병목 이동 및 배포 직후 JVM 웜업 시뮬레이터">
			<div className="bv-sim__top">
				<div>
					<div className="bv-sim__eyebrow">
						<span className="bv-sim__dot" /> Interactive Lab
					</div>
					<p className="bv-sim__title">부하 단계별 병목 이동 & 배포 첫 10초 콜드 스타트 실험</p>
					<p className="bv-sim__subtitle">
						부하 슬라이더를 올리며 병목이 어느 계층으로 옮겨 가는지, 배포 직후 첫 10초가 어떻게 달라지는지 확인해 보세요.
					</p>
				</div>
				<div className="bv-sim__stat">
					<span className="bv-sim__stat-label">
						{tab === "hotkey" ? "개선 후 도달 처리량" : "개방 직후 첫 10초 p95"}
					</span>
					<span
						className={`bv-sim__stat-value ${
							tab === "hotkey" || wm.tone === "good"
								? "bv-sim__stat-value--good"
								: "bv-sim__stat-value--bad"
						}`}
					>
						{tab === "hotkey" ? step.afterTps.split(" ")[0] + " TPS" : wm.First10sP95}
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
						실험 1 · 부하별 병목 이동 (482 → 14,826 TPS)
					</button>
					<button
						type="button"
						className={`bv-sim__mode ${tab === "warmup" ? "is-active-good" : ""}`}
						onClick={() => setTab("warmup")}
					>
						실험 2 · 배포 직후 첫 10초 (JVM 웜업)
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
								인가 부하 수준: {step.label}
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
									<span className="bv-sim__panel-title">이 구간에서 드러난 병목</span>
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
								<div className="bv-sim__panel-body">{step.beforeTps}</div>
							</div>

							<div className="bv-sim__panel bv-sim__panel--good">
								<div className="bv-sim__panel-head">
									<span className="bv-sim__panel-title">적용한 처방과 실측 결과</span>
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
									{step.afterTps}
								</div>
								<div className="bv-sim__panel-body">{step.cpuPerReq}</div>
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
									<span className="bv-sim__panel-title">컨테이너 기동 ~ Readiness 개방</span>
								</div>
								<div className="bv-sim__metric">{wm.readySec}초</div>
								<div className="bv-sim__panel-body">
									{warmupMode === "aotAndHttp"
										? "AOT 기동 단축 + 루프백 2,000건 예열 포함"
										: "외부 트래픽 유입 시작 시각"}
								</div>
							</div>

							<div
								className={`bv-sim__panel ${
									wm.tone === "good" ? "bv-sim__panel--good" : "bv-sim__panel--bad"
								}`}
							>
								<div className="bv-sim__panel-head">
									<span className="bv-sim__panel-title">트래픽 개방 직후 첫 10초 p95</span>
								</div>
								<div className="bv-sim__metric">{wm.First10sP95}</div>
								<div className="bv-sim__panel-body">요청 누락: {wm.dropped}</div>
							</div>

							<div className="bv-sim__panel">
								<div className="bv-sim__panel-head">
									<span className="bv-sim__panel-title">기동부터 완전 안정화까지</span>
								</div>
								<div className="bv-sim__metric">{wm.totalStableSec}</div>
								<div className="bv-sim__panel-body">10회 반복 교차 측정 중앙값</div>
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
