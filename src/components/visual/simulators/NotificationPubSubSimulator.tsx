import React, { useState } from "react";

const ACTORS = ["브라우저", "1번 인스턴스", "Redis", "2번 인스턴스", "MySQL"];
const [BROWSER, FIRST, REDIS, SECOND, DB] = [0, 1, 2, 3, 4];

type Step = {
	from: number;
	to: number;
	label: string;
	kind?: "reply" | "note" | "blocked";
};

type Scenario = { name: string; counts: string; steps: Step[]; summary: string };

const SCENARIOS: Scenario[] = [
	{
		name: "정상 커밋",
		counts: "3건 : 3건",
		steps: [
			{ from: SECOND, to: DB, label: "알림 저장 후 커밋" },
			{ from: SECOND, to: REDIS, label: "알림 번호 발행" },
			{ from: REDIS, to: FIRST, label: "구독 메시지 전달" },
			{ from: FIRST, to: BROWSER, label: "새 알림 신호" },
			{ from: BROWSER, to: FIRST, label: "알림 목록 조회" },
			{ from: FIRST, to: BROWSER, label: "새 알림 포함", kind: "reply" },
		],
		summary:
			"커밋이 끝난 뒤에만 알림 번호를 발행합니다. 사용자가 연결된 1번 인스턴스가 신호를 보내면, 브라우저는 목록을 다시 조회해 새 알림을 표시합니다.",
	},
	{
		name: "저장 후 롤백",
		counts: "2건 : 2건",
		steps: [
			{ from: SECOND, to: DB, label: "알림 저장" },
			{ from: SECOND, to: DB, label: "예외 발생, 롤백" },
			{ from: REDIS, to: SECOND, label: "커밋되지 않아 발행하지 않음", kind: "note" },
			{ from: BROWSER, to: FIRST, label: "받은 신호 없음, 화면 유지", kind: "note" },
		],
		summary:
			"같은 트랜잭션의 뒤쪽 로직이 실패하면 알림 저장도 취소됩니다. 커밋되지 않았으므로 발행하지 않고, DB에 없는 알림이 화면에 먼저 나타나는 일도 없습니다.",
	},
	{
		name: "Redis 단절 후 복구",
		counts: "3건 : 3건",
		steps: [
			{ from: SECOND, to: DB, label: "알림 저장 후 커밋" },
			{ from: SECOND, to: REDIS, label: "연결 끊김, 발행 실패", kind: "blocked" },
			{ from: BROWSER, to: FIRST, label: "아직 새 알림을 모름", kind: "note" },
			{ from: FIRST, to: REDIS, label: "다시 구독 성공" },
			{ from: FIRST, to: BROWSER, label: "목록 재조회 요청" },
			{ from: BROWSER, to: FIRST, label: "알림 목록 조회" },
			{ from: FIRST, to: BROWSER, label: "놓친 알림 포함", kind: "reply" },
		],
		summary:
			"단절 중 발행은 실패해도 알림은 DB에 남습니다. 1번 인스턴스가 다시 구독하면 목록 재조회 신호를 보내고, 브라우저는 놓친 알림을 가져옵니다.",
	},
];

const ROW = 46;
const TOP = 82;
const HEIGHT = TOP + ROW * Math.max(...SCENARIOS.map(({ steps }) => steps.length)) - 14;
const actorX = (index: number) => 76 + index * 152;

const describe = ({ from, to, label, kind }: Step) =>
	kind === "note" ? `${ACTORS[from]}, ${ACTORS[to]}: ${label}` : `${ACTORS[from]}에서 ${ACTORS[to]}로: ${label}`;

function Arrow({ step, y }: { step: Step; y: number }) {
	const x1 = actorX(step.from);
	const x2 = actorX(step.to);
	const middle = (x1 + x2) / 2;

	if (step.kind === "note") {
		const left = Math.min(x1, x2) - 20;
		return (
			<>
				<rect x={left} y={y - 19} width={Math.abs(x2 - x1) + 40} height="30" rx="8" fill="var(--bv-node)" stroke="var(--bv-border-strong)" />
				<text x={middle} y={y} textAnchor="middle" fill="var(--bv-muted)" fontSize="12" fontWeight="600">
					{step.label}
				</text>
			</>
		);
	}

	const blocked = step.kind === "blocked";
	const color = blocked ? "var(--bv-bad)" : "var(--bv-ink)";
	const direction = Math.sign(x2 - x1);
	// 실패한 요청은 상대에게 닿기 전에 멈춥니다.
	const end = blocked ? x2 - direction * 34 : x2 - direction * 5;
	return (
		<>
			<text x={blocked ? (x1 + end) / 2 : middle} y={y - 8} textAnchor="middle" fill={blocked ? "var(--bv-bad-ink)" : "var(--bv-ink)"} fontSize="12" fontWeight="600">
				{step.label}
			</text>
			<line x1={x1 + direction * 5} y1={y} x2={end} y2={y} stroke={color} strokeWidth="1.5" strokeDasharray={step.kind === "reply" ? "4 4" : undefined} />
			{blocked ? (
				<line x1={end} y1={y - 7} x2={end} y2={y + 7} stroke={color} strokeWidth="2.5" strokeLinecap="round" />
			) : (
				<path d={`M${end - direction * 7} ${y - 4.5} L${end} ${y} L${end - direction * 7} ${y + 4.5}`} fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
			)}
		</>
	);
}

export default function NotificationPubSubSimulator() {
	const [selected, setSelected] = useState(0);
	// 0이면 전체 흐름을 바로 보여 주고, 버튼을 누를 때마다 처음부터 재생합니다.
	const [playCount, setPlayCount] = useState(0);
	const scenario = SCENARIOS[selected];

	const play = (index: number) => {
		setSelected(index);
		setPlayCount((count) => count + 1);
	};
	const stepProps = (index: number) => ({
		className: playCount > 0 ? "bv-seq__step is-playing" : "bv-seq__step",
		style: { animationDelay: `${index * 0.6}s` },
	});

	return (
		<div className="bv-sim" role="region" aria-label="멀티 인스턴스 SSE 알림 전달 시퀀스">
			<div className="bv-sim__top">
				<div>
					<div className="bv-sim__eyebrow">
						<span className="bv-sim__dot" /> Interactive Lab
					</div>
					<p className="bv-sim__title">상황별 알림 신호의 전달 순서</p>
					<p className="bv-sim__subtitle">사용자는 1번 인스턴스에 연결되어 있고, 알림은 2번 인스턴스에서 만들어집니다.</p>
				</div>
				<div className="bv-sim__stat">
					<span className="bv-sim__stat-label">최종 DB : 화면</span>
					<span className="bv-sim__stat-value">{scenario.counts}</span>
				</div>
			</div>

			<div className="bv-sim__toolbar">
				<div className="bv-sim__modes" role="group" aria-label="상황 선택">
					{SCENARIOS.map(({ name }, index) => (
						<button
							key={name}
							type="button"
							className={`bv-sim__mode ${index === selected ? "is-active" : ""}`}
							aria-pressed={index === selected}
							onClick={() => play(index)}
						>
							{name}
						</button>
					))}
				</div>
				<button type="button" className="bv-sim__btn" onClick={() => play(selected)}>
					다시 재생
				</button>
			</div>

			<div className="bv-sim__stage" key={`${selected}-${playCount}`}>
				<svg
					className="bv-svg bv-seq__diagram"
					viewBox={`0 0 760 ${HEIGHT}`}
					role="img"
					aria-label={`${scenario.name} 시퀀스. ${scenario.steps.map(describe).join(", ")}`}
				>
					{ACTORS.map((actor, index) => (
						<g key={actor}>
							<line x1={actorX(index)} y1="38" x2={actorX(index)} y2={HEIGHT} stroke="var(--bv-border-strong)" strokeWidth="1.5" />
							<rect x={actorX(index) - 58} y="2" width="116" height="36" rx="10" fill="var(--bv-node)" stroke="var(--bv-border-strong)" />
							<text x={actorX(index)} y="25" textAnchor="middle" fill="var(--bv-ink)" fontSize="12.5" fontWeight="700">
								{actor}
							</text>
						</g>
					))}
					{scenario.steps.map((step, index) => (
						<g key={index} {...stepProps(index)}>
							<Arrow step={step} y={TOP + index * ROW} />
						</g>
					))}
				</svg>
				<ol className="bv-seq__list">
					{scenario.steps.map((step, index) => (
						<li key={index} {...stepProps(index)}>
							<span className="bv-seq__route">
								{ACTORS[step.from]} {step.kind === "note" ? "·" : "→"} {ACTORS[step.to]}
							</span>
							<span className={step.kind === "blocked" ? "bv-seq__label bv-seq__label--bad" : "bv-seq__label"}>{step.label}</span>
						</li>
					))}
				</ol>
			</div>

			<div className="bv-sim__log" aria-live="polite">
				{scenario.summary}
			</div>
		</div>
	);
}
