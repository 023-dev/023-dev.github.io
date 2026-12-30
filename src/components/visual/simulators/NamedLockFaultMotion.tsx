import React, { useEffect, useState } from "react";

export type FaultMode = "overview" | "zombie" | "implicitRelease";

interface Frame {
	phase: string;
	badgeTone: "good" | "bad" | "neutral";
	badgeText: string;
	s1Pill: string;
	s1Tone: "good" | "bad" | "neutral";
	s1Title: string;
	s1Desc: string;
	linkLabel: string;
	linkBroken: boolean;
	dbPill: string;
	dbTone: "good" | "bad" | "neutral";
	dbTitle: string;
	dbDesc: string;
	s2Pill: string;
	s2Tone: "good" | "bad" | "neutral";
	s2Title: string;
	s2Desc: string;
	log: string;
	logTone: "good" | "bad" | "neutral";
}

const MOTION_DATA: Record<
	FaultMode,
	{
		title: string;
		subtitle: string;
		frames: Frame[];
	}
> = {
	overview: {
		title: "MySQL Named Lock 아키텍처와 세션 귀속이 만드는 두 가지 장애 지점",
		subtitle:
			"외부 API를 호출하는 내내 DB 세션을 붙잡고 있어야 하며, 비정상 다운(①)과 세션 단절로 인한 암시적 해제(②)에서 정반대 방향의 장애가 발생합니다.",
		frames: [
			{
				phase: "정상 구간 · 1번 세션이 이름 잠금을 쥔 채 외부 도서 API 호출",
				badgeTone: "neutral",
				badgeText: "HikariCP 커넥션 1개 고정 점유",
				s1Pill: "배치 실행 중",
				s1Tone: "neutral",
				s1Title: "외부 도서 API 순차 호출",
				s1Desc: "잠금을 유지하기 위해 DB 커넥션 1개를 풀에 반납하지 못하고 내내 독점합니다.",
				linkLabel: "물리 세션 묶임",
				linkBroken: false,
				dbPill: "GET_LOCK = 1",
				dbTone: "neutral",
				dbTitle: "'new_book_import' 잠금 중",
				dbDesc: "트랜잭션과 무관하게 이 커넥션(세션)이 살아 있는 동안만 유지됩니다.",
				s2Pill: "0 반환 (스킵)",
				s2Tone: "neutral",
				s2Title: "동일 시각 스케줄러 종료",
				s2Desc: "1번 세션이 잠금을 쥐고 있어 정상적으로 건너뜁니다.",
				log: "평소에는 1번 서버만 배치를 수행합니다. 하지만 잠금의 수명이 '네트워크 세션' 하나에 매달려 있어 두 방향의 위험에 노출됩니다.",
				logTone: "neutral",
			},
			{
				phase: "① 장애 지점 1 · 서버 강제 종료 · 네트워크 단절 → 좀비 커넥션 고착",
				badgeTone: "bad",
				badgeText: "① 좀비 커넥션으로 잠금 고착",
				s1Pill: "비정상 다운",
				s1Tone: "bad",
				s1Title: "RELEASE_LOCK · FIN 전송 실패",
				s1Desc: "컨테이너 강제 종료·전원 차단 시 해제 쿼리도 TCP 종료 패킷도 보내지 못합니다.",
				linkLabel: "FIN 미전달",
				linkBroken: true,
				dbPill: "좀비 세션 잔류",
				dbTone: "bad",
				dbTitle: "죽은 세션이 잠금을 계속 소유",
				dbDesc: "MySQL은 세션이 살아 있다고 판단해 네임드 락을 놓아주지 않습니다.",
				s2Pill: "실행 봉쇄!",
				s2Tone: "bad",
				s2Title: "살아 있는 2번 서버도 진입 불가",
				s2Desc: "다음 스케줄 주기가 와도 GET_LOCK이 0을 반환해 배치가 멈춥니다.",
				log: "① 서버는 죽었는데 DB에는 좀비 커넥션이 남아 잠금이 풀리지 않고, 정상 인스턴스까지 배치를 실행하지 못합니다.",
				logTone: "bad",
			},
			{
				phase: "② 장애 지점 2 · 앱은 생존 · 유휴 DB 세션만 종료 → 암시적 해제(Implicit Release)",
				badgeTone: "bad",
				badgeText: "② 암시적 해제로 중복 실행",
				s1Pill: "여전히 실행 중!",
				s1Tone: "bad",
				s1Title: "잠금 상실을 모른 채 API 계속 호출",
				s1Desc: "앱 스레드는 외부 HTTP 통신 중이라 잠금용 세션이 끊긴 사실을 알지 못합니다.",
				linkLabel: "세션만 단절",
				linkBroken: true,
				dbPill: "암시적 해제됨",
				dbTone: "bad",
				dbTitle: "세션 종료 감지 → 잠금 자동 반납",
				dbDesc: "wait_timeout·프록시 순단으로 세션이 닫히자 MySQL이 잠금을 풀어 버립니다.",
				s2Pill: "중복 실행 진입!",
				s2Tone: "bad",
				s2Title: "새 잠금 획득 후 동시 배치 시작",
				s2Desc: "잠금이 비어 있으므로 2번 서버까지 똑같은 외부 API 배치를 시작합니다.",
				log: "② 반대로 앱은 살아 있는데 DB 세션만 끊어지면 MySQL이 잠금을 암시적으로 해제해 버려 두 서버가 동시에 배치를 돌리게 됩니다.",
				logTone: "bad",
			},
		],
	},
	zombie: {
		title: "① 비정상 종료 시 좀비 커넥션(Zombie Connection)이 잠금을 막는 과정",
		subtitle: "서버는 이미 사라졌지만 TCP 종료 신호가 닿지 않아 MySQL이 죽은 세션의 잠금을 계속 붙잡고 있는 흐름입니다.",
		frames: [
			{
				phase: "1/3 · 1번 서버가 세션 A로 네임드 락을 잡고 배치 실행",
				badgeTone: "neutral",
				badgeText: "세션 A 잠금 보유",
				s1Pill: "실행 중",
				s1Tone: "neutral",
				s1Title: "세션 A 커넥션 고정 점유",
				s1Desc: "try-finally로 RELEASE_LOCK을 준비해 둔 상태입니다.",
				linkLabel: "TCP 연결 유지",
				linkBroken: false,
				dbPill: "세션 A 소유",
				dbTone: "neutral",
				dbTitle: "'new_book_import' 잠금",
				dbDesc: "세션 A가 명시적으로 풀거나 닫히기 전까지 유지됩니다.",
				s2Pill: "대기 중",
				s2Tone: "neutral",
				s2Title: "2번 인스턴스 정상 대기",
				s2Desc: "다음 스케줄 시각을 기다립니다.",
				log: "정상 실행 중에는 코드의 try-finally가 잠금 해제를 보장해 줄 것처럼 보입니다.",
				logTone: "neutral",
			},
			{
				phase: "2/3 · OOM Kill · 호스트 장애로 프로세스 즉시 소멸",
				badgeTone: "bad",
				badgeText: "finally 블록 미실행",
				s1Pill: "강제 종료됨",
				s1Tone: "bad",
				s1Title: "RELEASE_LOCK 실행 불가",
				s1Desc: "프로세스가 즉시 종료되거나 네트워크가 단절되어 종료 패킷조차 유실됩니다.",
				linkLabel: "종료 패킷 유실",
				linkBroken: true,
				dbPill: "좀비 커넥션",
				dbTone: "bad",
				dbTitle: "세션 A를 여전히 활성으로 인식",
				dbDesc: "OS TCP keepalive 타임아웃 전까지 죽은 세션과 잠금이 그대로 남습니다.",
				s2Pill: "대기 중",
				s2Tone: "neutral",
				s2Title: "다음 스케줄 도래",
				s2Desc: "죽은 1번 서버 대신 배치를 수행하려고 진입합니다.",
				log: "애플리케이션 코드 바깥에서 프로세스나 네트워크가 끊기면 try-finally 블록은 아예 실행되지 못합니다.",
				logTone: "bad",
			},
			{
				phase: "3/3 · 살아 있는 2번 서버까지 좀비 세션에 막혀 실행 실패",
				badgeTone: "bad",
				badgeText: "배치 실행 누락",
				s1Pill: "다운 상태",
				s1Tone: "bad",
				s1Title: "응답 없음",
				s1Desc: "이미 종료된 인스턴스",
				linkLabel: "유령 세션 잔류",
				linkBroken: true,
				dbPill: "잠금 고착!",
				dbTone: "bad",
				dbTitle: "좀비 세션 A가 잠금 독점 지속",
				dbDesc: "2번 서버의 GET_LOCK 요청에 0(실패)을 반환합니다.",
				s2Pill: "GET_LOCK → 0",
				s2Tone: "bad",
				s2Title: "잠금 획득 실패 · 배치 건너뜀",
				s2Desc: "정상 서버가 살아 있는데도 좀비 세션이 정리될 때까지 배치가 멈춥니다.",
				log: "죽은 서버가 남긴 좀비 커넥션 하나 때문에 살아 있는 다른 인스턴스의 스케줄러까지 잠금을 얻지 못해 멈춰 서게 됩니다.",
				logTone: "bad",
			},
		],
	},
	implicitRelease: {
		title: "② 유휴 연결 단절 시 세션 종료에 의한 암시적 해제(Implicit Release) 과정",
		subtitle: "애플리케이션은 살아 있는데 잠금용 DB 세션만 끊어지면서, 원래 실행 중이던 배치가 잠금 보호를 잃고 중복 실행되는 흐름입니다.",
		frames: [
			{
				phase: "1/3 · 외부 도서 API 호출이 이어지는 동안 잠금 세션은 유휴 상태",
				badgeTone: "neutral",
				badgeText: "DB 쿼리 없는 유휴 세션",
				s1Pill: "외부 API 호출 중",
				s1Tone: "neutral",
				s1Title: "배치 스레드는 HTTP 통신에 집중",
				s1Desc: "잠금을 쥔 커넥션 자체에는 한동안 아무 SQL도 흐르지 않습니다.",
				linkLabel: "유휴 TCP 세션",
				linkBroken: false,
				dbPill: "세션 A 소유",
				dbTone: "neutral",
				dbTitle: "'new_book_import' 잠금 유지",
				dbDesc: "유휴 연결 타이머(wait_timeout / 프록시 타임아웃)가 흐릅니다.",
				s2Pill: "대기 중",
				s2Tone: "neutral",
				s2Title: "2번 인스턴스 대기",
				s2Desc: "스케줄 대기 상태",
				log: "배치가 외부 도서 서버와 통신하는 동안, 잠금만 붙잡고 있는 DB 커넥션은 아무 쿼리도 실행하지 않는 유휴 상태로 남습니다.",
				logTone: "neutral",
			},
			{
				phase: "2/3 · 방화벽·프록시 순단 또는 wait_timeout으로 DB 세션만 종료",
				badgeTone: "bad",
				badgeText: "MySQL 암시적 잠금 해제",
				s1Pill: "계속 실행 중!",
				s1Tone: "bad",
				s1Title: "1번 앱 스레드는 단절을 모름",
				s1Desc: "도서 저장은 풀의 다른 커넥션으로 수행되어 배치 루프가 멈추지 않습니다.",
				linkLabel: "세션 강제 종료",
				linkBroken: true,
				dbPill: "자동 해제됨!",
				dbTone: "bad",
				dbTitle: "세션 종료 감지 → 잠금 즉시 해제",
				dbDesc: "MySQL 규칙에 따라 세션이 닫히는 순간 네임드 락이 암시적으로 풀립니다.",
				s2Pill: "스케줄 진입",
				s2Tone: "neutral",
				s2Title: "GET_LOCK 호출 시도",
				s2Desc: "잠금이 비어 있는지 확인합니다.",
				log: "MySQL 네임드 락은 세션이 끊어지면 암시적으로 해제(Implicit Release)되지만, 정작 배치를 돌리던 애플리케이션 스레드에는 어떤 알림도 가지 않습니다.",
				logTone: "bad",
			},
			{
				phase: "3/3 · 상호 배제 붕괴 → 1번과 2번 인스턴스 동시 중복 실행",
				badgeTone: "bad",
				badgeText: "2대 동시 중복 실행!",
				s1Pill: "배치 실행 지속!",
				s1Tone: "bad",
				s1Title: "잠금 없이 외부 API 계속 호출",
				s1Desc: "자신이 여전히 단독 실행 중이라고 착각한 채 작업을 이어 갑니다.",
				linkLabel: "보호 상실",
				linkBroken: true,
				dbPill: "세션 B 새 소유",
				dbTone: "bad",
				dbTitle: "2번 서버에 새 잠금 부여",
				dbDesc: "잠금이 풀려 있었으므로 2번 서버의 GET_LOCK에 1을 반환합니다.",
				s2Pill: "GET_LOCK → 1!",
				s2Tone: "bad",
				s2Title: "2번 서버도 동일 배치 시작",
				s2Desc: "외부 API 일일 한도 중복 소진 및 동일 도서 동시 INSERT 충돌이 발생합니다.",
				log: "잠금을 쥔 세션이 먼저 끊어지면서 1번 서버가 도는 도중에 2번 서버까지 진입해, 막으려 했던 배치 중복 실행이 그대로 재발합니다.",
				logTone: "bad",
			},
		],
	},
};

function toneClass(base: string, tone: "good" | "bad" | "neutral") {
	if (tone === "good") return `${base} ${base}--good`;
	if (tone === "bad") return `${base} ${base}--bad`;
	return base;
}

export default function NamedLockFaultMotion({ mode }: { mode: FaultMode }) {
	const data = MOTION_DATA[mode];
	const [frameIdx, setFrameIdx] = useState(0);

	useEffect(() => {
		const timer = window.setInterval(() => {
			setFrameIdx((prev) => (prev + 1) % data.frames.length);
		}, 2800);
		return () => window.clearInterval(timer);
	}, [data.frames.length]);

	const f = data.frames[frameIdx];

	return (
		<div className="bv-sim" role="img" aria-label={data.title}>
			<div className="bv-sim__top">
				<div>
					<p className="bv-sim__title">{data.title}</p>
					<p className="bv-sim__subtitle">{data.subtitle}</p>
				</div>
				<div className="bv-sim__stat">
					<span className="bv-sim__stat-label">현재 장면</span>
					<span
						className={
							f.badgeTone === "bad"
								? "bv-sim__stat-value bv-sim__stat-value--bad"
								: f.badgeTone === "good"
									? "bv-sim__stat-value bv-sim__stat-value--good"
									: "bv-sim__stat-value"
						}
					>
						{f.badgeText}
					</span>
				</div>
			</div>

			<div className="bv-sim__stage">
				<div
					style={{
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						gap: "0.5rem",
						marginBottom: "0.75rem",
						paddingBottom: "0.55rem",
						borderBottom: "1px solid var(--bv-border)",
					}}
				>
					<span style={{ fontSize: "0.8125rem", fontWeight: 700, color: "var(--bv-ink)" }}>
						{f.phase}
					</span>
					<div style={{ display: "flex", gap: "0.35rem", alignItems: "center" }}>
						{data.frames.map((_, i) => (
							<span
								key={i}
								style={{
									display: "inline-block",
									width: i === frameIdx ? "20px" : "7px",
									height: "7px",
									borderRadius: "999px",
									background:
										i === frameIdx
											? f.badgeTone === "bad"
												? "var(--bv-bad)"
												: f.badgeTone === "good"
													? "var(--bv-good)"
													: "var(--bv-ink)"
											: "var(--bv-border-strong)",
									transition: "all 0.3s ease",
								}}
							/>
						))}
					</div>
				</div>

				<div className="bv-sim__grid">
					<div className={toneClass("bv-sim__panel", f.s1Tone)}>
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">1번 인스턴스</span>
							<span className={toneClass("bv-sim__pill", f.s1Tone)}>{f.s1Pill}</span>
						</div>
						<div style={{ fontSize: "0.82rem", fontWeight: 700, marginBottom: "0.22rem" }}>
							{f.s1Title}
						</div>
						<div className="bv-sim__panel-body">{f.s1Desc}</div>
						<div
							style={{
								marginTop: "0.55rem",
								paddingTop: "0.42rem",
								borderTop: "1px dashed var(--bv-border)",
								fontSize: "0.74rem",
								fontWeight: 700,
								color: f.linkBroken ? "var(--bv-bad-ink)" : "var(--bv-muted)",
							}}
						>
							{f.linkBroken ? `✕ ${f.linkLabel}` : `⇄ ${f.linkLabel}`}
						</div>
					</div>

					<div className={toneClass("bv-sim__panel", f.dbTone)}>
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">MySQL · Named Lock</span>
							<span className={toneClass("bv-sim__pill", f.dbTone)}>{f.dbPill}</span>
						</div>
						<div style={{ fontSize: "0.82rem", fontWeight: 700, marginBottom: "0.22rem" }}>
							{f.dbTitle}
						</div>
						<div className="bv-sim__panel-body">{f.dbDesc}</div>
					</div>

					<div className={toneClass("bv-sim__panel", f.s2Tone)}>
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">2번 인스턴스</span>
							<span className={toneClass("bv-sim__pill", f.s2Tone)}>{f.s2Pill}</span>
						</div>
						<div style={{ fontSize: "0.82rem", fontWeight: 700, marginBottom: "0.22rem" }}>
							{f.s2Title}
						</div>
						<div className="bv-sim__panel-body">{f.s2Desc}</div>
					</div>
				</div>
			</div>

			<div className={toneClass("bv-sim__log", f.logTone)}>{f.log}</div>
		</div>
	);
}
