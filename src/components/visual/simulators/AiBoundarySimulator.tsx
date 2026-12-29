import React, { useEffect, useState } from "react";

type StreamMode = "blockingJson" | "sseSplit";

const CHUNKS = [
	"최근 담으신 ",
	"SF 소설 취향을 바탕으로 ",
	"몰입감이 높은 ",
	"신간 2권을 골라봤어요. ",
	"아래 추천 도서의 실시간 재고도 함께 확인해 보세요!",
];

export default function AiBoundarySimulator() {
	const [mode, setMode] = useState<StreamMode>("sseSplit");
	const [step, setStep] = useState<number>(0); // 0 idle, 1..5 delta, 6 db committing, 7 done
	const [tabClosed, setTabClosed] = useState<boolean>(false);
	const [savedInDb, setSavedInDb] = useState<boolean>(false);

	useEffect(() => {
		if (step === 0 || step >= 7) return;
		const delay = step === 6 ? 420 : 280;
		const timer = window.setTimeout(() => {
			if (step + 1 === 7) {
				setSavedInDb(true);
			}
			setStep((s) => s + 1);
		}, delay);
		return () => window.clearTimeout(timer);
	}, [step]);

	const startQuestion = (targetMode = mode) => {
		setMode(targetMode);
		setTabClosed(false);
		setSavedInDb(false);
		setStep(1);
	};

	const closeBrowserMidway = () => {
		if (step > 0 && step < 7) {
			setTabClosed(true);
		}
	};

	const isRunning = step > 0 && step < 7;
	const visibleText = (() => {
		if (step === 0) return "질문을 전송하면 응답 흐름이 시작됩니다.";
		if (mode === "blockingJson") {
			return step < 7
				? "… (응답 전체 생성 + 도서 검증 + DB 저장이 모두 끝날 때까지 빈 말풍선 대기 중)"
				: CHUNKS.join("");
		}
		if (tabClosed && step < 7) {
			return CHUNKS.slice(0, Math.min(step, CHUNKS.length)).join("") + " (브라우저 탭 닫힘 — 소켓 쓰기만 중단)";
		}
		return CHUNKS.slice(0, Math.min(step, CHUNKS.length)).join("");
	})();

	const perceivedWait =
		mode === "blockingJson" ? (step === 0 ? "-" : "약 2,100 ms (전체 대기)") : step === 0 ? "-" : "280 ms (첫 delta 즉시)";

	return (
		<div className="bv-sim" role="region" aria-label="챗봇 SSE delta/done 분리 및 연결 단절 저장 완주 시뮬레이터">
			<div className="bv-sim__top">
				<div>
					<div className="bv-sim__eyebrow">
						<span className="bv-sim__dot" /> Interactive Lab
					</div>
					<p className="bv-sim__title">챗봇 단일 JSON 대기 vs SSE 미리보기(delta) · 커밋 후 확정(done)</p>
					<p className="bv-sim__subtitle">
						질문을 보낸 뒤 첫 글자가 뜨는 시점을 비교하고, 스트리밍 도중 '브라우저 탭 닫기'를 눌러 DB 저장 수명 분리를 확인해 보세요.
					</p>
				</div>
				<div className="bv-sim__stat">
					<span className="bv-sim__stat-label">첫 글자 체감 응답</span>
					<span
						className={`bv-sim__stat-value ${
							mode === "sseSplit" ? "bv-sim__stat-value--good" : "bv-sim__stat-value--bad"
						}`}
					>
						{perceivedWait}
					</span>
				</div>
			</div>

			<div className="bv-sim__toolbar">
				<div className="bv-sim__modes">
					<button
						type="button"
						className={`bv-sim__mode ${mode === "blockingJson" ? "is-active-bad" : ""}`}
						onClick={() => startQuestion("blockingJson")}
					>
						AS-IS · 단일 JSON 일괄 응답
					</button>
					<button
						type="button"
						className={`bv-sim__mode ${mode === "sseSplit" ? "is-active-good" : ""}`}
						onClick={() => startQuestion("sseSplit")}
					>
						TO-BE · SSE delta 미리보기 + 커밋 후 done
					</button>
				</div>

				<div className="bv-sim__actions">
					<button
						type="button"
						className="bv-sim__btn bv-sim__btn--primary"
						disabled={isRunning}
						onClick={() => startQuestion(mode)}
					>
						{isRunning ? "답변 생성 중…" : "챗봇 질문 보내기"}
					</button>
					{mode === "sseSplit" && (
						<button
							type="button"
							className="bv-sim__btn bv-sim__btn--danger"
							disabled={!isRunning || tabClosed}
							onClick={closeBrowserMidway}
						>
							중간에 브라우저 탭 닫기
						</button>
					)}
				</div>
			</div>

			<div className="bv-sim__stage">
				<div className="bv-sim__panel" style={{ marginBottom: "0.75rem" }}>
					<div className="bv-sim__panel-head">
						<span className="bv-sim__panel-title">사용자 채팅 말풍선</span>
						<span
							className={`bv-sim__pill ${
								step === 7 && !tabClosed
									? "bv-sim__pill--good"
									: tabClosed
										? "bv-sim__pill--bad"
										: ""
							}`}
						>
							{step === 0
								? "대기"
								: tabClosed
									? "클라이언트 SSE 끊김"
									: step < 6
										? mode === "sseSplit"
											? `delta #${step} 스트리밍`
											: "블로킹 대기 중"
										: step === 6
											? "ISBN 검증 · MySQL 커밋 중"
											: "done 확정 완료 (메시지 ID 부여)"}
						</span>
					</div>
					<div
						style={{
							fontSize: "0.86rem",
							lineHeight: 1.6,
							color:
								mode === "blockingJson" && step > 0 && step < 7 ? "var(--bv-muted)" : "var(--bv-ink)",
							minHeight: "2.6rem",
						}}
					>
						{visibleText}
					</div>
				</div>

				<div className="bv-sim__grid">
					<div className={`bv-sim__panel ${savedInDb ? "bv-sim__panel--good" : ""}`}>
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">백엔드 업스트림 수신 & MySQL 저장</span>
							<span className={`bv-sim__pill ${savedInDb ? "bv-sim__pill--good" : ""}`}>
								{savedInDb ? "커밋 완료" : isRunning ? "진행 중" : "대기"}
							</span>
						</div>
						<div className="bv-sim__panel-body">
							{savedInDb
								? tabClosed
									? "브라우저는 중간에 닫혔지만 서버는 끝까지 수신해 MySQL 저장을 완주했습니다 (재방문 시 답변 보존)."
									: "MySQL 대화 저장 커밋이 끝난 직후에만 최종 done 이벤트를 내려 새로고침 증발을 막습니다."
								: "전체 256KiB 상한 · 큐(>8) 적체 시 중간 delta 생략 가드 동작 중"}
						</div>
					</div>
				</div>
			</div>

			<div
				className={`bv-sim__log ${
					mode === "sseSplit" ? "bv-sim__log--good" : "bv-sim__log--bad"
				}`}
			>
				{tabClosed
					? savedInDb
						? "클라이언트 SSE 연결과 업스트림 저장 수명을 분리해 둔 덕분에, 이미 비용을 치르고 생성된 답변이 증발하지 않고 채팅방에 온전히 남았습니다."
						: "브라우저 소켓 쓰기만 조용히 멈추고, 백엔드는 외부 LLM 스트림 수신과 DB 커밋을 계속 마무리하고 있습니다…"
					: mode === "sseSplit"
						? "글자 조각(delta)은 즉시 보여 주어 체감 대기를 없애고, 진짜 정답 신호(done)는 반드시 MySQL 커밋 이후에만 발행합니다."
						: "단일 JSON 응답에서는 LLM 생성과 도서 검증, DB 커밋이 모두 끝날 때까지 사용자가 멈춘 화면만 바라보게 됩니다."}
			</div>
		</div>
	);
}
