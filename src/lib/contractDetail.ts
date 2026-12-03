import { createContext, useContext } from 'react';

/** 어느 목록에서든 계약 상세 창을 연다 (AppShell이 제공). 닫으면 원래 보던 목록으로 돌아온다. */
const OpenContractContext = createContext<((contractId: string) => void) | null>(null);

export const OpenContractProvider = OpenContractContext.Provider;

export function useOpenContract() {
  return useContext(OpenContractContext);
}
