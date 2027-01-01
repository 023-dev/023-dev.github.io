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
                    // 이름이 겹치는 다른 글은 제외하고, 카테고리를 옮긴 글의 옛 주소(/blog/etc/slug)는 포함한다.
                    stringFilter: {
                        matchType: 'FULL_REGEXP',
                        value: `/blog/(.+/)?${slug}/?`,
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

export interface Dashboard {
    timeZone: string;
    totalVisitors: number;
    current: { visitors: number; views: number; sessions: number };
    previous: { visitors: number; views: number; sessions: number };
    daily: { date: string; visitors: number; views: number }[];
    /** label은 글 slug */
    posts: DashboardRow[];
    sources: DashboardRow[];
    devices: DashboardRow[];
    countries: DashboardRow[];
}

const DASHBOARD_DAYS = 30;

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
        dimension: string | null,
        metrics: string[],
        dateRanges: { startDate: string; endDate: string; name?: string }[] = [currentRange],
        extraFilters: object[] = [],
    ) => {
        const [response] = await client.runReport({
            property: `properties/${propertyId}`,
            dateRanges,
            dimensions: dimension ? [{ name: dimension }] : [],
            metrics: metrics.map((name) => ({ name })),
            dimensionFilter: { andGroup: { expressions: [hostFilter, ...extraFilters] } },
            orderBys: [{ metric: { metricName: metrics[0] }, desc: true }],
        });
        const rows = (response.rows ?? []).map((row) => ({
            label: row.dimensionValues?.[0]?.value ?? '',
            values: (row.metricValues ?? []).map((metric) => Number(metric.value)),
        }));
        return { rows, timeZone: response.metadata?.timeZone || 'Asia/Seoul' };
    };

    const [total, summary, daily, pages, sources, devices, countries] = await Promise.all([
        report(null, ['activeUsers'], [{ startDate: '2020-01-01', endDate: 'today' }]),
        // 기간이 둘이면 GA4가 기간 이름을 차원 값으로 돌려준다.
        report(null, ['activeUsers', 'screenPageViews', 'sessions'], [currentRange, previousRange]),
        report('date', ['activeUsers', 'screenPageViews']),
        report('pagePath', ['screenPageViews'], [currentRange], [
            { filter: { fieldName: 'pagePath', stringFilter: { matchType: 'BEGINS_WITH', value: '/blog/' } } },
        ]),
        report('sessionSource', ['sessions']),
        report('deviceCategory', ['activeUsers']),
        report('country', ['activeUsers']),
    ]);

    const period = (name: string) => {
        const [visitors = 0, views = 0, sessions = 0] =
            summary.rows.find((row) => row.label === name)?.values ?? [];
        return { visitors, views, sessions };
    };

    // GA4는 방문이 없는 날짜를 생략하므로 0으로 채운다.
    const dailyByDate = new Map(daily.rows.map((row) => [row.label, row.values]));
    const today = new Date(new Date().toLocaleDateString('en-CA', { timeZone: daily.timeZone }));
    const days = Array.from({ length: DASHBOARD_DAYS }, (_, index) => {
        const day = new Date(today);
        day.setUTCDate(day.getUTCDate() - (DASHBOARD_DAYS - 1 - index));
        const date = day.toISOString().slice(0, 10);
        const [visitors = 0, views = 0] = dailyByDate.get(date.replaceAll('-', '')) ?? [];
        return { date, visitors, views };
    });

    // /blog/slug 와 /blog/slug/ 를 같은 글로 합친다.
    const viewsBySlug = new Map<string, number>();
    for (const { label, values } of pages.rows) {
        const slug = label.replace(/^\/blog\/|\/$/g, '');
        if (slug) viewsBySlug.set(slug, (viewsBySlug.get(slug) ?? 0) + values[0]);
    }

    const toRows = ({ rows }: typeof sources) => rows.map(({ label, values }) => ({ label, value: values[0] }));

    return {
        timeZone: daily.timeZone,
        totalVisitors: total.rows[0]?.values[0] ?? 0,
        current: period('current'),
        previous: period('previous'),
        daily: days,
        posts: [...viewsBySlug].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value),
        sources: toRows(sources),
        devices: toRows(devices),
        countries: toRows(countries),
    };
}
