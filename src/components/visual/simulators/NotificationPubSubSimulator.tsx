import React, { useState } from "react";

type BrokerState = "online" | "disconnected";

export default function NotificationPubSubSimulator() {
	const [broker, setBroker] = useState<BrokerState>("online");
	const [dbCount, setDbCount] = useState<number>(2);
	const [clientFeed, setClientFeed] = useState<string[]>(["주문 접수 알림 (101번)", "배송 출발 알림 (102번)"]);
	const [syncPulse, setSyncPulse] = useState<boolean>(false);
	const [statusTone, setStatusTone] = useState<"" | "good" | "bad">("");
	const [log, setLog] = useState<string>(
		"사용자 A의 브라우저는 1번 인스턴스에 SSE로 연결되어 있고, 새 알림은 2번 인스턴스에서 생성됩니다. 아래 버튼으로 커밋·롤백·브로커 단절을 실험해 보세요."
	);

	const createAndCommit = () => {
		const nextId = 100 + dbCount + 1;
		const nextTotal = dbCount + 1;
		setDbCount(nextTotal);
		setSyncPulse(false);

		if (broker === "online") {
			setClientFeed((prev) => [...prev, `신규 알림 (${nextId}번)`]);
			setStatusTone("");
			setLog(
				`[2번 인스턴스 커밋 완료] AFTER_COMMIT 리스너가 Redis 채널로 'userA:${nextId}' 식별자만 발행했고, 1번 인스턴스가 'notification' SSE 이벤트를 보내 브라우저 목록을 즉시 갱신했습니다.`
			);
		} else {
			setStatusTone("bad");
			setLog(
				`[Redis 단절 중 커밋] 2번 인스턴스의 MySQL 저장(${nextId}번)은 실패 없이 완료되었습니다. 다만 Redis Pub/Sub 연결이 끊겨 있어 실시간 푸시 신호만 건너뛰었습니다. 이제 'Redis 재연결 복구'를 눌러 보세요.`
			);
		}
	};

	const createAndRollback = () => {
		setSyncPulse(false);
		setStatusTone("");
		setLog(
			"[2번 인스턴스 트랜잭션 롤백] 뒤쪽 비즈니스 예외로 DB 저장이 롤백되었습니다. AFTER_COMMIT 경계 덕분에 Redis 발행 자체가 호출되지 않아 롤백된 알림이 화면에 잘못 표시되지 않습니다."
		);
	};

	const toggleBroker = () => {
		if (broker === "online") {
			setBroker("disconnected");
			setSyncPulse(false);
			setStatusTone("bad");
			setLog(
				"[Redis 브로커 단절] 실시간 채널 연결이 끊겼습니다. 이 상태에서 '2번 인스턴스: 알림 생성 후 커밋'을 눌러 DB 저장 격리와 단절 구간 누락을 확인해 보세요."
			);
		} else {
			setBroker("online");
			setSyncPulse(true);
			const synced: string[] = [];
			for (let i = 1; i <= dbCount; i += 1) {
				synced.push(
					i === 1 ? "주문 접수 알림 (101번)" : i === 2 ? "배송 출발 알림 (102번)" : `신규 알림 (${100 + i}번)`
				);
			}
			setClientFeed(synced);
			setStatusTone("good");
			setLog(
				"[재구독 성공 및 재동기화] 5초 재연결 스레드가 구독을 복구하자마자 연결된 브라우저에 'notification-sync-required' 신호를 보냈고, 브라우저가 목록 API를 재조회해 단절 동안 쌓인 알림을 모두 맞췄습니다."
			);
		}
	};

	const missed = dbCount - clientFeed.length;

	return (
		<div className="bv-sim" role="region" aria-label="다중 인스턴스 SSE 및 Redis Pub/Sub 복구 시뮬레이터">
			<div className="bv-sim__top">
				<div>
					<div className="bv-sim__eyebrow">
						<span className="bv-sim__dot" /> Interactive Lab
					</div>
					<p className="bv-sim__title">다중 인스턴스 SSE 전달 및 브로커 단절 복구 실험</p>
					<p className="bv-sim__subtitle">
						2번 인스턴스에서 알림을 커밋하거나 롤백해 보고, Redis를 끊었다가 다시 연결해 밀린 알림이 어떻게 맞춰지는지 확인해 보세요.
					</p>
				</div>
				<div className="bv-sim__stat">
					<span className="bv-sim__stat-label">DB 원본 vs 화면 표시</span>
					<span
						className={`bv-sim__stat-value ${
							missed > 0 ? "bv-sim__stat-value--bad" : ""
						}`}
					>
						{dbCount}건 : {clientFeed.length}건
					</span>
				</div>
			</div>

			<div className="bv-sim__toolbar">
				<div className="bv-sim__actions">
					<button type="button" className="bv-sim__btn bv-sim__btn--primary" onClick={createAndCommit}>
						2번 인스턴스: 알림 생성 후 커밋
					</button>
					<button type="button" className="bv-sim__btn" onClick={createAndRollback}>
						2번 인스턴스: 저장 후 트랜잭션 롤백
					</button>
					<button
						type="button"
						className={`bv-sim__btn ${broker === "online" ? "bv-sim__btn--danger" : "bv-sim__btn--primary"}`}
						onClick={toggleBroker}
					>
						{broker === "online" ? "Redis 브로커 단절시키기" : "Redis 재연결 복구"}
					</button>
				</div>
			</div>

			<div className="bv-sim__stage">
				<div className="bv-sim__grid">
					<div className="bv-sim__panel">
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">2번 인스턴스 (MySQL)</span>
							<span className="bv-sim__pill">{dbCount}건 저장</span>
						</div>
						<div className="bv-sim__panel-body">
							AFTER_COMMIT 시점에만 식별자(userId:notificationId)를 발행하며, Redis 장애 시에도 DB 저장은 완료됩니다.
						</div>
					</div>

					<div className={`bv-sim__panel ${broker === "disconnected" ? "bv-sim__panel--bad" : ""}`}>
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">Redis Pub/Sub 채널</span>
							<span className={`bv-sim__pill ${broker === "disconnected" ? "bv-sim__pill--bad" : ""}`}>
								{broker === "online" ? "구독 활성" : "연결 끊김"}
							</span>
						</div>
						<div className="bv-sim__panel-body">
							{broker === "online"
								? syncPulse
									? "onChannelSubscribed 호출 직후 notification-sync-required 신호 전송 완료"
									: "메시지 비보관 · 구독 중인 모든 인스턴스로 즉시 전달"
								: "5초 간격 백그라운드 재구독 시도 중 (이 구간 발행은 유실됨)"}
						</div>
					</div>

					<div className={`bv-sim__panel ${missed > 0 ? "bv-sim__panel--bad" : ""}`}>
						<div className="bv-sim__panel-head">
							<span className="bv-sim__panel-title">1번 인스턴스 (브라우저)</span>
							<span className={`bv-sim__pill ${missed > 0 ? "bv-sim__pill--bad" : ""}`}>
								{missed > 0 ? `${missed}건 미수신` : "동기화됨"}
							</span>
						</div>
						<div className="bv-sim__panel-body">
							최근 표시: <strong>{clientFeed[clientFeed.length - 1]}</strong> (총 {clientFeed.length}건)
						</div>
					</div>
				</div>
			</div>

			<div
				className={`bv-sim__log ${
					statusTone === "good"
						? "bv-sim__log--good"
						: statusTone === "bad"
							? "bv-sim__log--bad"
							: ""
				}`}
			>
				{log}
			</div>
		</div>
	);
}
