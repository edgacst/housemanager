import { createContext, useContext } from 'react';
import { OWNER_CONTEXT, teamCan, teamCanCompanyWide, teamCanCreateBuildings, type TeamContext, type TeamPermission } from '@/lib/team';

/** 임대인 화면 전체에서 쓰는 로그인 계정의 회사 권한. 대표는 모든 권한. */
export const TeamAccessContext = createContext<TeamContext>(OWNER_CONTEXT);

export function useTeamAccess() {
  const context = useContext(TeamAccessContext);
  return {
    context,
    isMember: context.is_member,
    isOwner: !context.is_member,
    can: (permission: TeamPermission) => teamCan(context, permission),
    canCreateBuildings: teamCanCreateBuildings(context),
    canCompanyWide: (permission: TeamPermission) => teamCanCompanyWide(context, permission),
  };
}
