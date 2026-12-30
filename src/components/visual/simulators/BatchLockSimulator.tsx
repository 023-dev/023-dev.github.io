import React, { useState } from "react";

type Scenario = "idle" | "running" | "crash" | "disconnect" | "nextTick";

export default function BatchLockSimulator() {
	const [scenario, setScenario] = useState<Scenario>("idle");

	const state = (() => {
		if (scenario === "idle") {
			return {
				statLabel: "DB 커넥션 점유",
				statValue: "0개 (대기)",
				statTone: "",
				s1Pill: "대기 중",
				s1Tone: "",
				s1Desc: "03:00 스케줄 실행 전",
				poolText: "HikariCP 잠금용 점유 0 / 10",
				lockPill: "lock_until <= 현재",
				lockOwner: "만료 상태 (선점 가능)",
				lockTone: "",
				lockDetail: "shedlock 단일 행(name = 'new_book_import')이 다음 주기를 기다립니다.",
				s2Pill: "대기 중",
				s2Tone: "",
				s2Desc: "03:00 스케줄 실행 전",
				logTone: "",
				log: "'1. 03:00 배치 시작'을 누른 뒤 서버 강제 종료나 유휴 DB 연결 끊김을 눌러 ShedLock이 어떻게 방어하는지 확인해 보세요.",
			};
		}

		if (scenario === "running") {
			return {
				statLabel: "잠금용 커넥션 점유",
				statValue: "0개 (즉시 반납)",
				statTone: "good",
				s1Pill: "배치 단독 실행 중",
				s1Tone: "good",
				s1Desc: "조건부 UPDATE 1회로 선점 후 커넥션 즉시 반납 · 외부 API 호출 중",
				poolText: "HikariCP 잠금용 점유 0 / 10 (풀 여유 유지)",
				lockPill: "lock_until = 09:00",
				lockOwner: "1번 인스턴스 선점 (locked_by 기록)",
				lockTone: "good",
				lockDetail: "usingDbTime() 기준 미래 만료 시각만 테이블에 적어 두고 세션은 놓아줍니다.",
				s2Pill: "즉시 건너뜀",
				s2Tone: "",
				s2Desc: "WHERE lock_until <= 현재 조건 불일치(0행 반영) 확인 후 대기 없이 종료",
				logTone: "good",
				log: "잠금 시각을 갱신하는 수 밀리초만 커넥션을 쓰고 곧바로 풀에 반납합니다. 이제 위에서 문제가 되었던 두 가지 장애를 직접 주입해 보세요.",
			};
		}

		if (scenario === "crash") {
			return {
				statLabel: "장애 복구 상태",
				statValue: "만료 시각 후 자동 해제",
				statTone: "good",
				s1Pill: "비정상 다운 (kill -9)",
				s1Tone: "bad",
				s1Desc: "해제 UPDATE는 보내지 못하고 프로세스 종료",
				poolText: "좀비 세션 고착 영향 없음",
				lockPill: "lockAtMostFor 경계",
				lockOwner: "약속된 최대 만료 시각까지만 잠금 유지",
				lockTone: "good",
				lockDetail: "죽은 세션이 DB에 남더라도 테이블의 lock_until 시각이 지나면 자동으로 풀립니다.",
				s2Pill: "다음 주기 실행 가능",
				s2Tone: "good",
				s2Desc: "좀비 커넥션에 영구 봉쇄되지 않음 ('만료 후 다음 스케줄 진입' 클릭)",
				logTone: "good",
				log: "1번 서버가 해제 쿼리를 보내지 못하고 죽더라도 좀비 세션에 묶이지 않습니다. '만료 후 다음 스케줄 진입'을 눌러 다음 주기를 확인해 보세요.",
			};
		}

		if (scenario === "disconnect") {
			return {
				statLabel: "실행 중인 배치",
				statValue: "1대 안전 유지",
				statTone: "good",
				s1Pill: "단독 실행 유지",
				s1Tone: "good",
				s1Desc: "잠금용 세션을 붙잡고 있지 않으므로 유휴 연결 단절의 영향 없음",
				poolText: "도서 저장 시에만 풀에서 새 커넥션 대여",
				lockPill: "lock_until 유효",
				lockOwner: "테이블의 만료 시각 그대로 유지",
				lockTone: "good",
				lockDetail: "네트워크 순단이나 wait_timeout이 발생해도 암시적 해제가 일어나지 않습니다.",
				s2Pill: "중복 진입 차단",
				s2Tone: "good",
				s2Desc: "lock_until이 아직 미래 시각이므로 UPDATE 0행 → 안전하게 건너뜀",
				logTone: "good",
				log: "중간에 유휴 커넥션이 끊기거나 프록시 순단이 발생해도 테이블에 적힌 lock_until 시각은 사라지지 않아 2번 서버의 중복 실행이 차단됩니다.",
			};
		}

		// nextTick
		return {
			statLabel: "다음 주기 결과",
			statValue: "2번 서버 정상 선점",
			statTone: "good",
			s1Pill: "종료됨",
			s1Tone: "",
			s1Desc: "이전 장애 인스턴스",
			poolText: "커넥션 풀 정상",
			lockPill: "새 lock_until 갱신",
			lockOwner: "2번 인스턴스가 새 주기 잠금 선점",
			lockTone: "good",
			lockDetail: "lockAtMostFor 시각이 지나자마자 WHERE lock_until <= DB현재시각 조건이 통과됩니다.",
			s2Pill: "새 주기 단독 실행",
			s2Tone: "good",
			s2Desc: "1행 UPDATE 성공 후 정상적으로 신간 수집 배치를 수행",
			logTone: "good",
			log: "약속된 최대 잠금 유지 시간(lockAtMostFor)이 지나자 죽은 서버의 세션 상태와 무관하게 2번 서버가 다음 스케줄을 정상적으로 이어갑니다.",
		};
	})();

	return (
		<div className="bv-sim" role="region" aria-label="ShedLock 시간 기반 잠금 장애 방어 시뮬레이터">
			<div className="bv-sim__top">
				<div>
					<div className="bv-sim__eyebrow">
						<span className="bv-sim__dot" /> Interactive Lab · ShedLock
					</div>
					<p className="bv-sim__title">ShedLock 시간 기반(Lease) 잠금 동작 실험</p>
					<p className="bv-sim__subtitle">
						03:00 배치를 시작한 뒤, 앞서 네임드 락에서 문제가 되었던 강제 종료와 유휴 연결 끊김을 눌러 보세요.
					</p>
				</div>
				<div className="bv-sim__stat">
					<span className="bv-sim__stat-label">{state.statLabel}</span>
					<span
						className={`bv-sim__stat-value ${
							state.statTone === "good"
								? "bv-sim__stat-value--good"
								: state.statTone === "bad"
									? "bv-sim__stat-value--bad"
									: ""
						}`}
					>
						{state.statValue}
					</span>
				</div>
			</div>

			<div className="bv-sim__toolbar">
				<div className="bv-sim__actions">
					<button
						type="button"
						className="bv-sim__btn bv-sim__btn--primary"
						onClick={() => setScenario("running")}
					>
						1. 03:00 배치 시작
					</button>
					<button
						type="button"
						className="bv-sim__btn bv-sim__btn--danger"
						disabled={scenario === "idle"}
						onClick={() => setScenario("crash")}
					>
						서버 1 강제 종료
					</button>
					<button
						type="button"
						className="bv-sim__btn bv-sim__btn--danger"
						disabled={scenario === "idle"}
						onClick={() => setScenario("disconnect")}
					>
						유휴 DB 연결 끊김
					</button>
					{scenario === "crash" && (
						<button
							type="button"
							className="bv-sim__btn bv-sim__btn--primary"
							onClick={() => setScenario("nextTick")}
						>
							만료 후 다음 스케줄 진입
						</button>
					)}
					{scenario !== "idle" && (
						<button
							type="button"
							className="bv-sim__btn bv-sim__btn--ghost"
							onClick={() => setScenario("idle")}
						>
							초기화
						</button>
					)}
				</div>
			</div>

			<div className="bv-sim__stage">
				<div className="bv-sim__grid">
					<div
						className={`bv-sim__panel ${
							state.s1Tone === "good"
								? "bv-sim__panel--good"
								: state.s1Tone === "bad"
									? "bv-sim__panel--bad"
									: ""
						}`}
					>
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">1번 인스턴스</span>
							<span
								className={`bv-sim__pill ${
									state.s1Tone === "good"
										? "bv-sim__pill--good"
										: state.s1Tone === "bad"
											? "bv-sim__pill--bad"
											: ""
								}`}
							>
								{state.s1Pill}
							</span>
						</div>
						<div className="bv-sim__panel-body">{state.s1Desc}</div>
						<div
							style={{
								marginTop: "0.55rem",
								paddingTop: "0.45rem",
								borderTop: "1px dashed var(--bv-border)",
								fontSize: "0.75rem",
								fontWeight: 600,
								color: "var(--bv-ink)",
							}}
						>
							{state.poolText}
						</div>
					</div>

					<div
						className={`bv-sim__panel ${
							state.lockTone === "good"
								? "bv-sim__panel--good"
								: state.lockTone === "bad"
									? "bv-sim__panel--bad"
									: ""
						}`}
					>
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">MySQL · shedlock 단일 행</span>
							<span
								className={`bv-sim__pill ${
									state.lockTone === "good"
										? "bv-sim__pill--good"
										: state.lockTone === "bad"
											? "bv-sim__pill--bad"
											: ""
								}`}
							>
								{state.lockPill}
							</span>
						</div>
						<div
							style={{
								fontSize: "0.82rem",
								fontWeight: 700,
								color: "var(--bv-ink)",
								marginBottom: "0.3rem",
							}}
						>
							{state.lockOwner}
						</div>
						<div className="bv-sim__panel-body">{state.lockDetail}</div>
					</div>

					<div
						className={`bv-sim__panel ${
							state.s2Tone === "good"
								? "bv-sim__panel--good"
								: state.s2Tone === "bad"
									? "bv-sim__panel--bad"
									: ""
						}`}
					>
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">2번 인스턴스</span>
							<span
								className={`bv-sim__pill ${
									state.s2Tone === "good"
										? "bv-sim__pill--good"
										: state.s2Tone === "bad"
											? "bv-sim__pill--bad"
											: ""
								}`}
							>
								{state.s2Pill}
							</span>
						</div>
						<div className="bv-sim__panel-body">{state.s2Desc}</div>
					</div>
				</div>
			</div>

			<div
				className={`bv-sim__log ${
					state.logTone === "good"
						? "bv-sim__log--good"
						: state.logTone === "bad"
							? "bv-sim__log--bad"
							: ""
				}`}
			>
				{state.log}
			</div>
		</div>
	);
}
