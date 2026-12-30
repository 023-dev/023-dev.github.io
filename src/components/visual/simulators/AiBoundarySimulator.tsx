import React, { useEffect, useState } from "react";

type StreamMode = "blockingJson" | "sseSplit";

const CHUNKS = [
	"최근 구매하신 ",
	"SF 소설 취향을 바탕으로 ",
	"몰입감이 높은 ",
	"책 2권을 골라봤어요. ",
	"아래 추천 도서도 함께 확인해 보세요.",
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
				? "… (답변 생성과 저장이 끝날 때까지 대기)"
				: CHUNKS.join("");
		}
		if (tabClosed) return "브라우저 탭이 닫혔습니다.";
		return CHUNKS.slice(0, Math.min(step, CHUNKS.length)).join("");
	})();

	const firstText = mode === "blockingJson" ? "저장 후 한 번에" : "저장 전 조각부터";

	return (
		<div className="bv-sim" role="region" aria-label="챗봇 JSON 응답과 SSE 응답의 저장 순서 비교 시뮬레이터">
			<div className="bv-sim__top">
				<div>
					<div className="bv-sim__eyebrow">
						<span className="bv-sim__dot" /> Interactive Lab
					</div>
					<p className="bv-sim__title">챗봇 응답 방식과 저장 순서</p>
					<p className="bv-sim__subtitle">
						질문을 보내고 답변이 보이는 순서를 비교해 보세요. 재생 속도는 실측값이 아닙니다.
					</p>
				</div>
				<div className="bv-sim__stat">
					<span className="bv-sim__stat-label">답변이 보이는 시점</span>
					<span
						className={`bv-sim__stat-value ${
							mode === "sseSplit" ? "bv-sim__stat-value--good" : "bv-sim__stat-value--bad"
						}`}
					>
						{firstText}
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
						JSON 응답
					</button>
					<button
						type="button"
						className={`bv-sim__mode ${mode === "sseSplit" ? "is-active-good" : ""}`}
						onClick={() => startQuestion("sseSplit")}
					>
						SSE 응답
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
							브라우저 탭 닫기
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
									? "연결 끊김"
									: step < 6
										? mode === "sseSplit"
											? `delta ${step} 수신`
											: "응답 대기"
										: step === 6
											? "도서 확인 · 저장 중"
											: mode === "sseSplit" ? "done 수신" : "응답 완료"}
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
							<span className="bv-sim__panel-title">백엔드 수신과 저장</span>
							<span className={`bv-sim__pill ${savedInDb ? "bv-sim__pill--good" : ""}`}>
								{savedInDb ? "저장 완료" : isRunning ? "진행 중" : "대기"}
							</span>
						</div>
						<div className="bv-sim__panel-body">
							{savedInDb
								? tabClosed
									? "탭이 닫힌 뒤에도 답변을 끝까지 받아 질문과 함께 저장했습니다."
									: mode === "sseSplit"
										? "질문과 답변을 MySQL에 저장한 뒤 done을 보냈습니다."
										: "질문과 답변을 MySQL에 저장한 뒤 JSON으로 응답했습니다."
								: isRunning
									? "AI 서버의 답변을 받고 있습니다. 아직 대화 이력에는 저장하지 않았습니다."
									: "질문을 보내면 처리를 시작합니다."}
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
						? "사용자가 돌아오면 저장된 질문과 답변을 대화 이력에서 볼 수 있습니다."
						: "브라우저로 보내는 일만 멈추고, 백엔드는 답변 수신과 저장을 계속합니다."
					: mode === "sseSplit"
						? "delta는 바로 보여 주는 미리보기이고, done은 저장이 끝난 뒤 보내는 전체 답변입니다."
						: "답변 생성, 도서 확인, 저장이 모두 끝난 뒤 답변을 한 번에 보여 줍니다."}
			</div>
		</div>
	);
}
