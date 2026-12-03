import type { ReactNode } from 'react';
import { useOpenContract } from '@/lib/contractDetail';

/** 목록의 한 줄(또는 그 정보 부분)을 눌러 계약 상세를 여는 버튼. 안에 다른 버튼을 넣지 않는다. */
export function ContractLink({ contractId, label, className = '', children }: {
  contractId: string | null | undefined;
  /** 화면 낭독기에 덧붙여 읽을 말: 예) "최민수 계약 상세 보기" */
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const open = useOpenContract();
  if (!open || !contractId) return <div className={className}>{children}</div>;
  return (
    <button type="button" title="계약 상세 보기" onClick={() => open(contractId)}
      className={`contract-link group block min-w-0 cursor-pointer rounded-lg text-left transition hover:bg-black/[.03] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${className}`}>
      {children}
      <span className="sr-only">{label}</span>
    </button>
  );
}
