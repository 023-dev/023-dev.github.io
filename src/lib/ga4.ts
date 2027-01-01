import { BetaAnalyticsDataClient } from '@google-analytics/data';

// Environment variables
const propertyId = import.meta.env.GA4_PROPERTY_ID;
const privateKey = import.meta.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, '\n');
const clientEmail = import.meta.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;

let analyticsDataClient: BetaAnalyticsDataClient | null = null;

if (propertyId && privateKey && clientEmail) {
    analyticsDataClient = new BetaAnalyticsDataClient({
        credentials: {
            client_email: clientEmail,
            private_key: privateKey,
        },
    });
}

// Simple in-memory cache to prevent hitting API quotas
// Key: slug, Value: { views: number, timestamp: number }
const cache: Record<string, { views: number; timestamp: number }> = {};
const CACHE_DURATION = 1000 * 60 * 60; // 1 hour

export async function getPageViews(slug: string): Promise<number> {
    // Return cached value if valid
    const now = Date.now();
    if (cache[slug] && now - cache[slug].timestamp < CACHE_DURATION) {
        return cache[slug].views;
    }

    if (!analyticsDataClient) {
        console.warn('GA4 credentials not found');
        return 0;
    }

    try {
        const [response] = await analyticsDataClient.runReport({
            property: `properties/${propertyId}`,
            dateRanges: [
                {
                    startDate: '2020-01-01', // Count from the beginning
                    endDate: 'today',
                },
            ],
            dimensions: [
                {
                    name: 'pagePath',
                },
            ],
            metrics: [
                {
                    name: 'screenPageViews',
                },
            ],
            dimensionFilter: {
                filter: {
                    fieldName: 'pagePath',
                    // 이름이 겹치는 다른 글은 제외하고, 옛 주소(/slug, /blog/etc/slug)는 포함한다.
                    stringFilter: {
                        matchType: 'FULL_REGEXP',
                        value: `/(.+/)?${slug}/?`,
                    },
                },
            },
        });

        // Sum all matching rows (e.g., /blog/slug and /blog/slug/)
        let totalViews = 0;
        if (response.rows) {
            response.rows.forEach((row) => {
                if (row.metricValues && row.metricValues[0].value) {
                    totalViews += parseInt(row.metricValues[0].value, 10);
                }
            });
        }

        // Update cache
        cache[slug] = { views: totalViews, timestamp: now };
        return totalViews;
    } catch (error) {
        console.error('Error fetching GA4 data:', error);
        return 0; // Fallback
    }
}


export interface VisitorStats {
    today: number;
    total: number;
    trend: { date: string; count: number }[];
}

// Cache for visitor stats (1 hour)
let visitorStatsCache: { data: VisitorStats; timestamp: number } | null = null;

export async function getVisitorStats(): Promise<VisitorStats> {
    const now = Date.now();
    if (visitorStatsCache && now - visitorStatsCache.timestamp < CACHE_DURATION) {
        return visitorStatsCache.data;
    }

    if (!analyticsDataClient) {
        return { today: 0, total: 0, trend: [] };
    }

    try {
        const [todayResponse, totalResponse, trendResponse] = await Promise.all([
            // Today's Visitors
            analyticsDataClient.runReport({
                property: `properties/${propertyId}`,
                dateRanges: [{ startDate: 'today', endDate: 'today' }],
                metrics: [{ name: 'activeUsers' }],
            }),
            // Total Visitors
            analyticsDataClient.runReport({
                property: `properties/${propertyId}`,
                dateRanges: [{ startDate: '2020-01-01', endDate: 'today' }],
                metrics: [{ name: 'activeUsers' }],
            }),
            // 30 Days Trend
            analyticsDataClient.runReport({
                property: `properties/${propertyId}`,
                dateRanges: [{ startDate: '30daysAgo', endDate: 'today' }],
                dimensions: [{ name: 'date' }],
                metrics: [{ name: 'activeUsers' }],
                orderBys: [{ dimension: { dimensionName: 'date' } }],
            }),
        ]);

        const today = todayResponse[0].rows?.[0]?.metricValues?.[0]?.value
            ? parseInt(todayResponse[0].rows[0].metricValues[0].value, 10)
            : 0;

        const total = totalResponse[0].rows?.[0]?.metricValues?.[0]?.value
            ? parseInt(totalResponse[0].rows[0].metricValues[0].value, 10)
            : 0;

        const trend = (trendResponse[0].rows || []).map((row) => ({
            date: row.dimensionValues?.[0]?.value || '',
            count: parseInt(row.metricValues?.[0]?.value || '0', 10),
        }));

        const stats = { today, total, trend };
        visitorStatsCache = { data: stats, timestamp: now };
        return stats;
    } catch (error) {
        console.error('Error fetching visitor stats:', error);
        return { today: 0, total: 0, trend: [] };
    }
}

export interface DashboardRow {
    label: string;
    value: number;
}

export interface PageStats {
    path: string;
    views: number;
    visitors: number;
    /** 화면을 보고 있던 시간의 합(초) */
    seconds: number;
    /** 본문의 25·50·75·90% 지점에 도달한 횟수 */
    depth: number[];
}

export interface RecentView {
    /** YYYYMMDDHHmm */
    minute: string;
    place: string;
    device: string;
    source: string;
    path: string;
}

export interface Dashboard {
    timeZone: string;
    current: { engaged: number; sessions: number; views: number; seconds: number };
    previous: { engaged: number; sessions: number; views: number; seconds: number };
    daily: { date: string; engaged: number; views: number }[];
    pages: PageStats[];
    recent: RecentView[];
    sources: DashboardRow[];
    devices: DashboardRow[];
    countries: DashboardRow[];
    visitorTypes: DashboardRow[];
    landings: DashboardRow[];
    /** 글을 읽은 뒤 이동한 내부 페이지 */
    moves: { from: string; to: string; value: number }[];
    outbound: DashboardRow[];
}

const DASHBOARD_DAYS = 30;
const READ_EVENTS = ['read_25', 'read_50', 'read_75', 'read_90'];

/**
 * 로컬 대시보드(/stats)용 최근 30일 통계.
 * 인증 정보가 없으면 null을 반환하고, API 오류는 화면에 표시하도록 그대로 던진다.
 */
export async function getDashboard(): Promise<Dashboard | null> {
    const client = analyticsDataClient;
    if (!client) return null;

    const currentRange = { startDate: `${DASHBOARD_DAYS - 1}daysAgo`, endDate: 'today', name: 'current' };
    const previousRange = {
        startDate: `${DASHBOARD_DAYS * 2 - 1}daysAgo`,
        endDate: `${DASHBOARD_DAYS}daysAgo`,
        name: 'previous',
    };
    // 로컬 개발 서버의 방문을 제외한다.
    const hostFilter = {
        filter: { fieldName: 'hostName', stringFilter: { value: '023-dev.github.io' } },
    };

    const report = async (
        dimensions: string[],
        metrics: string[],
        { dateRanges = [currentRange], filters = [] as object[] } = {},
    ) => {
        const [response] = await client.runReport({
            property: `properties/${propertyId}`,
            dateRanges,
            dimensions: dimensions.map((name) => ({ name })),
            metrics: metrics.map((name) => ({ name })),
            dimensionFilter: { andGroup: { expressions: [hostFilter, ...filters] } },
            orderBys: [{ metric: { metricName: metrics[0] }, desc: true }],
        });
        const rows = (response.rows ?? []).map((row) => ({
            labels: (row.dimensionValues ?? []).map((dimension) => dimension.value ?? ''),
            values: (row.metricValues ?? []).map((metric) => Number(metric.value)),
        }));
        return { rows, timeZone: response.metadata?.timeZone || 'Asia/Seoul' };
    };

    const visitor = ['country', 'city', 'deviceCategory', 'sessionSource'];
    // GA4는 속성당 동시 요청을 10개까지 허용한다.
    const [summary, daily, pages, depth, sources, devices, countries, visitorTime, minutes] = await Promise.all([
        // 기간이 둘이면 GA4가 기간 이름을 차원 값으로 돌려준다.
        report([], ['engagedSessions', 'sessions', 'screenPageViews', 'userEngagementDuration'], {
            dateRanges: [currentRange, previousRange],
        }),
        report(['date'], ['engagedSessions', 'screenPageViews']),
        report(['pagePath'], ['screenPageViews', 'activeUsers', 'userEngagementDuration']),
        report(['pagePath', 'eventName'], ['eventCount'], {
            filters: [{ filter: { fieldName: 'eventName', inListFilter: { values: READ_EVENTS } } }],
        }),
        report(['sessionSource'], ['engagedSessions']),
        report(['deviceCategory'], ['engagedSessions']),
        report(['country'], ['engagedSessions']),
        report(['date', ...visitor], ['userEngagementDuration']),
        report(['dateHourMinute', ...visitor, 'pagePath'], ['screenPageViews']),
    ]);

    const [visitorTypes, landings, referrers, outbound] = await Promise.all([
        report(['newVsReturning'], ['engagedSessions']),
        report(['landingPage'], ['engagedSessions']),
        report(['pageReferrer', 'pagePath'], ['screenPageViews'], {
            filters: [
                {
                    filter: {
                        fieldName: 'pageReferrer',
                        stringFilter: { matchType: 'BEGINS_WITH', value: 'https://023-dev.github.io/blog/' },
                    },
                },
            ],
        }),
        report(['linkUrl'], ['eventCount'], {
            filters: [{ filter: { fieldName: 'eventName', stringFilter: { value: 'click' } } }],
        }),
    ]);

    const period = (name: string) => {
        const [engaged = 0, sessions = 0, views = 0, seconds = 0] =
            summary.rows.find((row) => row.labels[0] === name)?.values ?? [];
        return { engaged, sessions, views, seconds };
    };

    // GA4는 방문이 없는 날짜를 생략하므로 0으로 채운다.
    const dailyByDate = new Map(daily.rows.map((row) => [row.labels[0], row.values]));
    const today = new Date(new Date().toLocaleDateString('en-CA', { timeZone: daily.timeZone }));
    const days = Array.from({ length: DASHBOARD_DAYS }, (_, index) => {
        const day = new Date(today);
        day.setUTCDate(day.getUTCDate() - (DASHBOARD_DAYS - 1 - index));
        const date = day.toISOString().slice(0, 10);
        const [engaged = 0, views = 0] = dailyByDate.get(date.replaceAll('-', '')) ?? [];
        return { date, engaged, views };
    });

    // /blog/slug 와 /blog/slug/ 를 같은 페이지로 합친다.
    const pageStats = new Map<string, PageStats>();
    const pageAt = (pagePath: string) => {
        const path = pagePath.replace(/\/*$/, '/');
        const page = pageStats.get(path) ?? { path, views: 0, visitors: 0, seconds: 0, depth: READ_EVENTS.map(() => 0) };
        pageStats.set(path, page);
        return page;
    };
    for (const { labels, values } of pages.rows) {
        const page = pageAt(labels[0]);
        page.views += values[0];
        page.visitors += values[1];
        page.seconds += values[2];
    }
    for (const { labels, values } of depth.rows) {
        pageAt(labels[0]).depth[READ_EVENTS.indexOf(labels[1])] += values[0];
    }

    // 체류 시간은 조회보다 늦은 시각에 기록되므로, 같은 날 같은 조건의 체류 시간이 0초인 조회만 뺀다.
    const stayed = new Set(visitorTime.rows.filter((row) => row.values[0] > 0).map((row) => row.labels.join('|')));
    const recent = minutes.rows
        .filter(({ labels, values }) => {
            const [minute, country, city, device, source] = labels;
            return values[0] > 0 && stayed.has([minute.slice(0, 8), country, city, device, source].join('|'));
        })
        .map(({ labels: [minute, country, city, device, source, path] }) => ({
            minute,
            place: city && city !== '(not set)' ? `${country} · ${city}` : country,
            device,
            source,
            path,
        }))
        .sort((a, b) => b.minute.localeCompare(a.minute));

    const moves = new Map<string, Dashboard['moves'][number]>();
    for (const { labels, values } of referrers.rows) {
        const from = new URL(labels[0]).pathname.replace(/\/*$/, '/');
        const to = labels[1].replace(/\/*$/, '/');
        // 글 목록에서 출발한 이동과 새로고침은 제외한다.
        if (from === '/blog/' || from === to) continue;
        const move = moves.get(`${from} ${to}`) ?? { from, to, value: 0 };
        move.value += values[0];
        moves.set(`${from} ${to}`, move);
    }

    const toRows = ({ rows }: typeof sources) =>
        rows.map(({ labels, values }) => ({ label: labels[0], value: values[0] })).filter((row) => row.value > 0);

    return {
        timeZone: daily.timeZone,
        current: period('current'),
        previous: period('previous'),
        daily: days,
        pages: [...pageStats.values()].filter((page) => page.views > 0).sort((a, b) => b.views - a.views),
        recent,
        sources: toRows(sources),
        devices: toRows(devices),
        countries: toRows(countries),
        visitorTypes: toRows(visitorTypes),
        landings: toRows(landings),
        moves: [...moves.values()].sort((a, b) => b.value - a.value),
        outbound: toRows(outbound),
    };
}
