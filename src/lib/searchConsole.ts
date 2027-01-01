import { JWT } from 'google-auth-library';

const SITE = encodeURIComponent('https://023-dev.github.io/');

export interface SearchRow {
    label: string;
    impressions: number;
    clicks: number;
    position: number;
}

export interface SearchStats {
    total: SearchRow;
    queries: SearchRow[];
    pages: SearchRow[];
}

/** 로컬 대시보드(/stats)용 최근 30일 구글 검색 실적. */
export async function getSearchStats(): Promise<SearchStats> {
    const client = new JWT({
        email: import.meta.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
        key: import.meta.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
        scopes: ['https://www.googleapis.com/auth/webmasters.readonly'],
    });
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

    const query = async (dimensions: string[]): Promise<SearchRow[]> => {
        const { data } = await client.request<{
            rows?: { keys?: string[]; impressions: number; clicks: number; position: number }[];
        }>({
            url: `https://www.googleapis.com/webmasters/v3/sites/${SITE}/searchAnalytics/query`,
            method: 'POST',
            // dataState 'all'은 아직 확정되지 않은 최근 며칠의 수치도 포함한다.
            data: { startDate: daysAgo(29), endDate: daysAgo(0), dimensions, rowLimit: 20, dataState: 'all' },
        });
        return (data.rows ?? []).map(({ keys, impressions, clicks, position }) => ({
            label: keys?.[0] ?? '',
            impressions,
            clicks,
            position,
        }));
    };

    const [[total], queries, pages] = await Promise.all([query([]), query(['query']), query(['page'])]);
    return { total: total ?? { label: '', impressions: 0, clicks: 0, position: 0 }, queries, pages };
}
