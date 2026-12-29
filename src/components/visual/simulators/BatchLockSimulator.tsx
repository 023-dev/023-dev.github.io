import React, { useState } from "react";

type LockMode = "named" | "shedlock";
type Scenario = "idle" | "running" | "crash" | "disconnect" | "nextTick";

export default function BatchLockSimulator() {
	const [mode, setMode] = useState<LockMode>("named");
	const [scenario, setScenario] = useState<Scenario>("idle");

	const switchMode = (next: LockMode) => {
		setMode(next);
		setScenario("idle");
	};

	const state = (() => {
		if (scenario === "idle") {
			return {
				statLabel: "실행 중인 배치",
				statValue: "0대 (대기)",
				statTone: "",
				s1Pill: "대기 중",
				s1Tone: "",
				s1Desc: "03:00 스케줄 실행 전",
				poolText: "HikariCP 점유 0 / 10",
				lockOwner: "비어 있음",
				lockTone: "",
				lockDetail:
					mode === "named"
						? "GET_LOCK 호출 전 (세션 잠금 없음)"
						: "shedlock 테이블 lock_until <= 현재 시각",
				s2Pill: "대기 중",
				s2Tone: "",
				s2Desc: "03:00 스케줄 실행 전",
				logTone: "",
				log: "위 버튼을 순서대로 눌러 03:00 배치를 시작한 뒤, '서버 1 강제 종료' 또는 '유휴 DB 연결 끊김' 장애를 주입해 보세요.",
			};
		}

		if (scenario === "running") {
			if (mode === "named") {
				return {
					statLabel: "DB 커넥션 점유",
					statValue: "1개 내내 독점",
					statTone: "bad",
					s1Pill: "배치 실행 중",
					s1Tone: "good",
					s1Desc: "외부 도서 API 순차 호출 중 (배치 진행 동안 유지)",
					poolText: "HikariCP 1개 고정 점유 (반납 불가)",
					lockOwner: "서버 1의 물리 DB 세션",
					lockTone: "bad",
					lockDetail: "세션을 풀에 돌려주는 순간 락이 풀려 끝날 때까지 붙잡고 있어야 합니다.",
					s2Pill: "진입 포기",
					s2Tone: "",
					s2Desc: "GET_LOCK('new_book_import', 0) → 0 반환 후 종료",
					logTone: "",
					log: "정상 상황에서는 한 대만 실행됩니다. 하지만 외부 HTTP 응답을 기다리는 동안 서버 1이 DB 커넥션 1개를 내내 독점하고 있습니다. 이제 장애 버튼을 눌러 보세요.",
				};
			}
			return {
				statLabel: "DB 커넥션 점유",
				statValue: "0개 (즉시 반납)",
				statTone: "good",
				s1Pill: "배치 단독 실행 중",
				s1Tone: "good",
				s1Desc: "짧은 UPDATE 1회 후 커넥션 반납 · 외부 API 호출 중",
				poolText: "HikariCP 점유 0 / 10 (풀 여유 유지)",
				lockOwner: "shedlock 단일 행 (lock_until = 09:00)",
				lockTone: "good",
				lockDetail: "usingDbTime() 기준으로 만료 시각만 기록하고 커넥션은 바로 놓아줍니다.",
				s2Pill: "즉시 건너뜀",
				s2Tone: "",
				s2Desc: "조건부 UPDATE 반영 0행 확인 후 대기 없이 종료",
				logTone: "good",
				log: "ShedLock은 잠금 시각을 갱신하는 수 밀리초만 커넥션을 쓰고 즉시 풀에 반납합니다. 이제 서버 다운이나 연결 순단을 주입해 차이를 확인해 보세요.",
			};
		}

		if (scenario === "crash") {
			if (mode === "named") {
				return {
					statLabel: "잠금 상태",
					statValue: "좀비 세션 고착",
					statTone: "bad",
					s1Pill: "비정상 다운 (kill -9)",
					s1Tone: "bad",
					s1Desc: "try-finally의 RELEASE_LOCK도, TCP 종료 패킷도 전송 실패",
					poolText: "서버 프로세스 소멸",
					lockOwner: "죽은 서버 1의 좀비 커넥션",
					lockTone: "bad",
					lockDetail: "MySQL은 서버 1 세션이 아직 살아 있다고 착각해 잠금을 놓아주지 않습니다.",
					s2Pill: "실행 봉쇄됨",
					s2Tone: "bad",
					s2Desc: "다음 스케줄이 돌아와도 좀비 세션에 막혀 GET_LOCK 실패",
					logTone: "bad",
					log: "[장애 케이스 ①] 서버 1은 이미 사라졌지만 MySQL에 좀비 커넥션이 남아 잠금이 고착되었습니다. '다음 스케줄 진입'을 눌러도 살아 있는 서버 2조차 배치를 실행하지 못합니다.",
				};
			}
			return {
				statLabel: "잠금 상태",
				statValue: "만료 시각 대기",
				statTone: "good",
				s1Pill: "비정상 다운 (kill -9)",
				s1Tone: "bad",
				s1Desc: "해제 SQL은 못 보냈지만 세션 고착과 무관",
				poolText: "커넥션 점유 없음",
				lockOwner: "lockAtMostFor 시각까지만 유지",
				lockTone: "good",
				lockDetail: "죽은 세션 유무와 상관없이 약속된 만료 시각이 지나면 자동으로 풀립니다.",
				s2Pill: "만료 후 정상 실행 대기",
				s2Tone: "good",
				s2Desc: "좀비 커넥션에 영구 봉쇄되지 않음 ('다음 스케줄 진입' 클릭)",
				logTone: "good",
				log: "서버 1이 해제 쿼리를 날리지 못하고 죽더라도, ShedLock은 좀비 세션에 묶이지 않고 lockAtMostFor 만료 시각이 지나면 자동으로 잠금이 해제됩니다.",
			};
		}

		if (scenario === "disconnect") {
			if (mode === "named") {
				return {
					statLabel: "실행 중인 배치",
					statValue: "2대 중복 실행!",
					statTone: "bad",
					s1Pill: "여전히 실행 중!",
					s1Tone: "bad",
					s1Desc: "앱은 살아 있어 잠금이 풀린 줄 모르고 외부 API 계속 호출",
					poolText: "wait_timeout / 프록시 순단으로 세션 끊김",
					lockOwner: "조용히 해제됨 → 서버 2가 새 잠금 획득",
					lockTone: "bad",
					lockDetail: "세션이 닫히자 MySQL이 네임드 락을 암시적으로 풀어 버렸습니다.",
					s2Pill: "중복 실행 진입!",
					s2Tone: "bad",
					s2Desc: "잠금이 빈 것으로 보고 동일 배치를 새로 시작 (API 한도 2배 소진)",
					logTone: "bad",
					log: "[장애 케이스 ②] 앱은 살아 있는데 유휴 DB 커넥션만 끊어지자 MySQL이 잠금을 조용히 풀어 버렸습니다. 서버 1이 도는 도중에 서버 2까지 진입해 중복 저장과 API 예산 고갈이 터집니다.",
				};
			}
			return {
				statLabel: "실행 중인 배치",
				statValue: "1대 안전 유지",
				statTone: "good",
				s1Pill: "단독 실행 유지",
				s1Tone: "good",
				s1Desc: "잠금용 커넥션을 쥐고 있지 않으므로 연결 순단의 영향 없음",
				poolText: "도서 저장 시 새 커넥션 대여",
				lockOwner: "shedlock 행 유지 (lock_until 유효)",
				lockTone: "good",
				lockDetail: "네트워크가 잠깐 흔들려도 테이블에 적힌 미래 만료 시각은 그대로 남습니다.",
				s2Pill: "중복 진입 차단",
				s2Tone: "good",
				s2Desc: "lock_until이 아직 미래이므로 UPDATE 0행 → 안전하게 건너뜀",
				logTone: "good",
				log: "중간에 유휴 커넥션이 끊기거나 프록시 순단이 일어나도 테이블에 기록된 lock_until 시각은 사라지지 않아 서버 2의 중복 실행이 완벽히 차단됩니다.",
			};
		}

		// nextTick (after crash)
		if (mode === "named") {
			return {
				statLabel: "다음 주기 결과",
				statValue: "배치 누락 (0대)",
				statTone: "bad",
				s1Pill: "다운됨",
				s1Tone: "bad",
				s1Desc: "응답 없음",
				poolText: "좀비 세션 잔류 중",
				lockOwner: "여전히 좀비 세션이 점유 중",
				lockTone: "bad",
				lockDetail: "OS TCP keepalive가 수 시간 뒤 세션을 거두기 전까지 아무도 못 들어옵니다.",
				s2Pill: "GET_LOCK 실패 (0)",
				s2Tone: "bad",
				s2Desc: "살아 있는 서버 2까지 잠금 획득에 실패해 스케줄이 통째로 멈춤",
				logTone: "bad",
				log: "좀비 세션이 정리되기 전까지 다음 주기 스케줄도 연달아 막힙니다. 오른쪽 위의 'ShedLock (시간 기반)' 탭으로 바꿔 같은 순서를 비교해 보세요.",
			};
		}
		return {
			statLabel: "다음 주기 결과",
			statValue: "서버 2 정상 선점",
			statTone: "good",
			s1Pill: "다운됨",
			s1Tone: "",
			s1Desc: "이전 주기 종료",
			poolText: "커넥션 풀 정상",
			lockOwner: "서버 2가 새 lock_until 갱신 성공",
			lockTone: "good",
			lockDetail: "lockAtMostFor 만료 시각이 지나 잠금이 자동으로 회수되었습니다.",
			s2Pill: "새 주기 단독 실행",
			s2Tone: "good",
			s2Desc: "WHERE lock_until <= DB현재시각 조건 통과 (1행 UPDATE)",
			logTone: "good",
			log: "약속된 최대 잠금 시간(lockAtMostFor)이 지나자 죽은 서버의 흔적과 무관하게 서버 2가 다음 주기 잠금을 정상 선점해 배치를 이어 갑니다.",
		};
	})();

	return (
		<div className="bv-sim" role="region" aria-label="다중 서버 배치 잠금 장애 시뮬레이터">
			<div className="bv-sim__top">
				<div>
					<div className="bv-sim__eyebrow">
						<span className="bv-sim__dot" /> Interactive Lab
					</div>
					<p className="bv-sim__title">세션 귀속 잠금 vs 테이블 시간 기반 잠금 장애 실험</p>
					<p className="bv-sim__subtitle">
						잠금 방식을 고른 뒤 배치를 시작하고, 비정상 종료나 유휴 연결 단절을 직접 일으켜 보세요.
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
				<div className="bv-sim__modes" role="tablist" aria-label="잠금 방식 선택">
					<button
						type="button"
						className={`bv-sim__mode ${mode === "named" ? "is-active-bad" : ""}`}
						onClick={() => switchMode("named")}
					>
						MySQL Named Lock (세션 귀속)
					</button>
					<button
						type="button"
						className={`bv-sim__mode ${mode === "shedlock" ? "is-active-good" : ""}`}
						onClick={() => switchMode("shedlock")}
					>
						ShedLock (테이블 시간 기반)
					</button>
				</div>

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
							className="bv-sim__btn"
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
							<span className="bv-sim__panel-title">
								{mode === "named" ? "MySQL 세션 잠금" : "MySQL shedlock 테이블"}
							</span>
							<span
								className={`bv-sim__pill ${
									state.lockTone === "good"
										? "bv-sim__pill--good"
										: state.lockTone === "bad"
											? "bv-sim__pill--bad"
											: ""
								}`}
							>
								{mode === "named" ? "GET_LOCK" : "lock_until"}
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
