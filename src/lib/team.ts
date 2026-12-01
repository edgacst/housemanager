import { supabase } from '@/lib/supabase';

export type TeamRole = 'admin' | 'cashier' | 'accountant' | 'viewer';
/** view 조회 / payments 수납·고지서 / expenses 지출·정산 / manage 건물·호실·계약 관리 / owner 대표 전용 */
export type TeamPermission = 'view' | 'payments' | 'expenses' | 'manage' | 'owner';

export const TEAM_ROLE_LABELS: Record<TeamRole, string> = {
  admin: '관리자', cashier: '수납 담당', accountant: '경리', viewer: '조회 전용',
};

export const TEAM_ROLE_DESCRIPTIONS: Record<TeamRole, string> = {
  admin: '건물·호실·계약 등록과 수정, 수납, 고지서, 지출까지 대표와 같은 업무를 합니다 (요금제·팀원·백업·건물 삭제 제외)',
  cashier: '납부 처리, 입금 관리, 관리비 고지서 발행을 합니다',
  accountant: '지출 등록과 정산·보고서를 다룹니다',
  viewer: '건물·계약·수납·정산을 보기만 합니다',
};

/** DB의 team_role_allows()와 같은 권한표 */
export const TEAM_ROLE_PERMISSIONS: Record<TeamRole, TeamPermission[]> = {
  admin: ['view', 'payments', 'expenses', 'manage'],
  cashier: ['view', 'payments'],
  accountant: ['view', 'expenses'],
  viewer: ['view'],
};

export interface TeamContext {
  is_member: boolean;
  owner_id: string;
  company_name?: string;
  role?: TeamRole;
  all_buildings?: boolean;
  building_ids?: string[];
  permissions: TeamPermission[];
}

export interface TeamMember {
  member_id: string;
  email: string;
  name: string | null;
  role: TeamRole;
  all_buildings: boolean;
  building_ids: string[];
  created_at: string;
}

export interface TeamInvite {
  id: string;
  email: string;
  role: TeamRole;
  all_buildings: boolean;
  building_ids: string[];
  expires_at: string;
  expired: boolean;
  /** none: 이 이메일로 가입한 계정 없음 / unconfirmed: 가입했지만 인증 전 / ready: 다음 로그인 때 합류 / blocked: 합류할 수 없는 계정 */
  account_status?: 'none' | 'unconfirmed' | 'ready' | 'blocked';
}

export interface TeamOverview {
  members: TeamMember[];
  invites: TeamInvite[];
  /** null = 제한 없음 */
  limit: number | null;
  used: number;
}

/** 대표(팀원이 아닌 계정)는 모든 권한을 가진다. */
export const OWNER_CONTEXT: TeamContext = { is_member: false, owner_id: '', permissions: ['view', 'payments', 'expenses', 'manage', 'owner'] };

export function teamCan(context: TeamContext, permission: TeamPermission) {
  return context.permissions.includes(permission);
}

/** 새 건물 등록: 대표 또는 모든 건물을 맡은 관리자 */
export function teamCanCreateBuildings(context: TeamContext) {
  return !context.is_member || (context.role === 'admin' && context.all_buildings === true);
}

/** 회사 전체 작업(일괄 청구서, 미납 안내 지금 보내기 등): 대표 또는 모든 건물에 그 권한이 있는 팀원 */
export function teamCanCompanyWide(context: TeamContext, permission: TeamPermission) {
  return !context.is_member || (context.all_buildings === true && teamCan(context, permission));
}

function message(error: { code?: string; message: string } | null, fallback: string) {
  return error?.code === 'P0001' || error?.code === '42501' ? error.message : fallback;
}

export async function fetchTeamContext(): Promise<TeamContext> {
  const { data, error } = await supabase.rpc('my_team_context');
  if (error || !data) throw new Error('계정 권한을 불러오지 못했습니다.');
  return data as TeamContext;
}

export async function fetchTeam(): Promise<TeamOverview> {
  const { data, error } = await supabase.rpc('owner_team');
  if (error || !data) throw new Error(message(error, '팀원 목록을 불러오지 못했습니다.'));
  return data as TeamOverview;
}

/** 대표가 팀원 이메일·역할·담당 건물을 등록한다. 그 이메일로 가입·인증한 계정이 로그인하면 자동으로 합류한다. */
export async function addTeamMember(input: { email: string; role: TeamRole; allBuildings: boolean; buildingIds: string[] }) {
  const { error } = await supabase.rpc('owner_add_team_member', {
    p_email: input.email.trim(), p_role: input.role, p_all_buildings: input.allBuildings, p_building_ids: input.allBuildings ? null : input.buildingIds,
  });
  if (error) throw new Error(message(error, '팀원을 추가하지 못했습니다.'));
}

/** 메일 설정이 있으면 팀원에게 가입·로그인 안내 메일을 보낸다. sent=false면 대표가 직접 알려야 한다. */
export async function notifyTeamMember(email: string): Promise<{ sent: boolean }> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { sent: false };
  try {
    const response = await fetch('/local/v1/reminders/team-notice', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ email }),
      signal: AbortSignal.timeout(45_000),
    });
    const body = await response.json().catch(() => null);
    return { sent: response.ok && body?.sent === true };
  } catch {
    return { sent: false };
  }
}

export async function changeTeamInviteEmail(id: string, email: string) {
  const { error } = await supabase.rpc('owner_change_team_invite_email', { p_invite: id, p_email: email.trim() });
  if (error) throw new Error(message(error, '이메일을 바꾸지 못했습니다.'));
}

export async function cancelTeamInvite(id: string) {
  const { error } = await supabase.rpc('owner_cancel_team_invite', { p_invite: id });
  if (error) throw new Error(message(error, '초대를 취소하지 못했습니다.'));
}

export async function updateTeamMember(input: { memberId: string; role: TeamRole; allBuildings: boolean; buildingIds: string[] }) {
  const { error } = await supabase.rpc('owner_update_team_member', {
    p_member: input.memberId, p_role: input.role, p_all_buildings: input.allBuildings, p_building_ids: input.allBuildings ? null : input.buildingIds,
  });
  if (error) throw new Error(message(error, '팀원 정보를 바꾸지 못했습니다.'));
}

export async function removeTeamMember(memberId: string) {
  const { error } = await supabase.rpc('owner_remove_team_member', { p_member: memberId });
  if (error) throw new Error(message(error, '팀원을 내보내지 못했습니다.'));
}

export interface PendingTeamInvite {
  id: string;
  company_name: string;
  role: TeamRole;
  all_buildings: boolean;
  building_count: number;
  owns_buildings: boolean;
}

/** 로그인한 계정(이메일 인증 완료)을 팀원으로 등록해 둔 회사 목록 */
export async function fetchPendingTeamInvites(): Promise<PendingTeamInvite[]> {
  const { data, error } = await supabase.rpc('my_pending_team_invites');
  if (error) throw new Error('팀원 등록 정보를 확인하지 못했습니다.');
  return (data ?? []) as PendingTeamInvite[];
}

export async function joinTeam(inviteId: string): Promise<TeamContext> {
  const { data, error } = await supabase.rpc('join_team', { p_invite: inviteId });
  if (error || !data) throw new Error(message(error, '팀원으로 합류하지 못했습니다. 잠시 후 다시 시도해 주세요.'));
  return data as TeamContext;
}

export async function declineTeam(inviteId: string) {
  const { error } = await supabase.rpc('decline_team', { p_invite: inviteId });
  if (error) throw new Error(message(error, '거절하지 못했습니다.'));
}

export async function leaveTeam() {
  const { error } = await supabase.rpc('leave_team');
  if (error) throw new Error('회사에서 나가지 못했습니다.');
}
