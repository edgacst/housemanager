export const noticeStatuses = { draft: '임시저장', published: '게시', archived: '보관' } as const;
export type NoticeStatus = keyof typeof noticeStatuses;

export interface SiteNotice {
  id: string;
  title: string;
  body: string;
  status: NoticeStatus;
  pinned: boolean;
  updated_at: string;
  published_at: string | null;
}

export interface SiteAdminOverview {
  accounts: number;
  business_accounts: number;
  buildings: number;
  units: number;
  contracts: number;
  published_notices: number;
  draft_notices: number;
  archived_notices: number;
}

export const noticePageSize = 10;
export const noticeDateFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeZone: 'Asia/Seoul' });

export function noticeListNumber(total: number, pageIndex: number, rowIndex: number): number {
  return total - pageIndex * noticePageSize - rowIndex;
}
