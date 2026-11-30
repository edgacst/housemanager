import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, ChevronDown, Circle } from 'lucide-react';

export interface SetupStatus {
  /** 진행 중인 계약 수와 그중 이메일이 등록된 수 */
  activeContracts: number;
  contractsWithEmail: number;
  missingEmailNames: string[];
  ruleEnabled: boolean | null;
  /** 가입 정보로 자동으로 정해진 보낸사람 이름과 답장 주소 */
  senderName: string;
  replyTo: string;
}

type StepState = 'done' | 'todo' | 'loading';

function Step({ number, title, state, summary, open, onToggle, children }: {
  number: number; title: string; state: StepState; summary: string; open: boolean; onToggle: () => void; children: ReactNode;
}) {
  return (
    <li className={`rounded-xl border ${state === 'done' ? 'border-emerald-100 bg-emerald-50/40' : 'border-blue-100 bg-white'}`}>
      <button type="button" onClick={onToggle} aria-expanded={open}
        className="flex w-full items-start gap-3 rounded-xl p-3 text-left focus:outline-none focus:ring-2 focus:ring-blue-500">
        {state === 'done'
          ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
          : <Circle className="mt-0.5 h-5 w-5 shrink-0 text-blue-500" aria-hidden="true" />}
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-gray-900">{number}단계. {title}
            <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold ${state === 'done' ? 'bg-emerald-100 text-emerald-800' : state === 'loading' ? 'bg-gray-100 text-gray-600' : 'bg-blue-100 text-blue-800'}`}>
              {state === 'done' ? '완료' : state === 'loading' ? '확인 중' : '해야 할 일'}
            </span>
          </span>
          <span className="mt-0.5 block text-sm text-gray-600">{summary}</span>
        </span>
        <ChevronDown className={`mt-1 h-4 w-4 shrink-0 text-gray-500 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open && <div className="space-y-3 border-t border-gray-100 px-4 pb-4 pt-3 text-sm leading-relaxed text-gray-700">{children}</div>}
    </li>
  );
}

function GoTo({ target, children }: { target: string; children: ReactNode }) {
  return (
    <button type="button" className="font-semibold text-blue-700 underline"
      onClick={() => document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
      {children}
    </button>
  );
}

export function ReminderSetupGuide({ status }: { status: SetupStatus }) {
  const emailDone = status.activeContracts > 0 && status.contractsWithEmail === status.activeContracts;
  const ruleDone = status.ruleEnabled === true;
  const states: StepState[] = [emailDone ? 'done' : 'todo', status.ruleEnabled === null ? 'loading' : ruleDone ? 'done' : 'todo'];
  const firstTodo = states.findIndex((state) => state === 'todo');
  const doneCount = states.filter((state) => state === 'done').length;
  const [openStep, setOpenStep] = useState<number | null>(null);
  // 불러오기가 끝나면 처음 한 번, 아직 안 한 첫 단계를 펼친다.
  const opened = useRef(false);
  const loading = states.includes('loading');
  useEffect(() => {
    if (opened.current || loading) return;
    opened.current = true;
    setOpenStep(firstTodo === -1 ? null : firstTodo);
  }, [loading, firstTodo]);
  const toggle = (index: number) => setOpenStep((current) => current === index ? null : index);

  return (
    <section className="space-y-3 rounded-2xl bg-blue-50/60 p-4 shadow-sm" aria-labelledby="setup-guide-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="setup-guide-title" className="font-bold text-gray-900">처음 설정 안내 · {doneCount}/2 완료</h2>
        <div className="h-2 w-40 overflow-hidden rounded-full bg-white" role="progressbar" aria-valuemin={0} aria-valuemax={2} aria-valuenow={doneCount} aria-label="설정 진행률">
          <div className="h-full rounded-full bg-blue-600 transition-all" style={{ width: `${(doneCount / 2) * 100}%` }} />
        </div>
      </div>
      <p className="text-sm text-gray-700">
        {doneCount === 2
          ? '설정이 모두 끝났습니다. 이제 미납이 생기면 정해 둔 일정에 맞춰 우리 회사 이름으로 자동 안내합니다.'
          : '두 가지만 해 두면, 이후에는 미납이 생길 때 세입자에게 우리 회사 이름으로 자동 안내합니다. 각 단계를 누르면 방법이 나옵니다.'}
      </p>
      {status.senderName && (
        <p className="rounded-lg bg-white p-3 text-sm text-gray-700">
          보낸사람 <strong>{status.senderName}</strong>{status.replyTo && <> · 답장 받는 곳 <strong className="[overflow-wrap:anywhere]">{status.replyTo}</strong></>}
          <span className="block text-xs text-gray-500">가입할 때 입력한 회사 이름과 이메일로 자동 설정되었습니다. 바꾸려면 아래 <GoTo target="sender-title">발신 정보</GoTo>에서 바꿀 수 있습니다.</span>
        </p>
      )}

      <ol className="space-y-2">
        <Step number={1} title="세입자 이메일 등록" state={states[0]} open={openStep === 0} onToggle={() => toggle(0)}
          summary={status.activeContracts === 0
            ? '진행 중인 계약이 없습니다.'
            : `진행 중인 계약 ${status.activeContracts}건 중 ${status.contractsWithEmail}건에 이메일이 있습니다.`}>
          <ol className="list-decimal space-y-2 pl-5">
            <li>위쪽 메뉴의 <strong>계약</strong>을 누릅니다.</li>
            <li>세입자 계약을 눌러 상세를 열고 <em>수정</em>을 누릅니다.</li>
            <li><strong>이메일</strong> 칸에 세입자 이메일을 입력하고 저장합니다. 새 계약은 등록할 때 함께 입력하세요.</li>
          </ol>
          {status.missingEmailNames.length > 0 && (
            <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
              이메일이 없는 세입자: {status.missingEmailNames.slice(0, 8).join(', ')}{status.missingEmailNames.length > 8 ? ` 외 ${status.missingEmailNames.length - 8}명` : ''}
            </p>
          )}
          <p>이메일이 없는 세입자도 <strong>세입자 포털</strong>에 연결되어 있으면 PC·휴대폰 알림(웹 푸시)으로 안내를 받습니다. 이메일도 포털 연결도 없으면 안내를 보낼 수 없습니다.</p>
        </Step>

        <Step number={2} title="자동 안내 켜기" state={states[1]} open={openStep === 1} onToggle={() => toggle(1)}
          summary={ruleDone ? '자동 안내를 사용 중입니다.' : '안내 일정을 확인하고 자동 안내를 켭니다.'}>
          <ol className="list-decimal space-y-2 pl-5">
            <li>아래 <GoTo target="rule-title">안내 규칙 · 모든 건물 공통</GoTo>에서 <strong>미납 자동 안내 사용</strong>을 체크합니다.</li>
            <li>안내 일정을 확인합니다. 기본값은 <strong>납부기한 1일 후 1차, 7일 후 2차, 30일 후 최종 안내</strong>이고, 미납 합계가 1만 원 미만이면 보내지 않으며, 오전 10시부터 보냅니다.</li>
            <li><em>공통 규칙 저장</em>을 누릅니다. 모든 건물과 앞으로 등록할 건물에 적용됩니다.</li>
            <li>일정이 다른 건물이 있으면 <em>건물별 예외 설정</em>에서 &lsquo;이 건물만 따로 설정&rsquo; 또는 &lsquo;보내지 않음&rsquo;을 고릅니다.</li>
          </ol>
          <p>
            저장하면 <GoTo target="due-title">지금 보낼 안내</GoTo>에 대상이 바로 보입니다. 정해 둔 시각이 되면 자동으로 보내고,
            기다리지 않으려면 <em>지금 보내기</em>를 누르면 됩니다. 세입자에게 가는 메일 모양은 <GoTo target="sender-title">발신 정보</GoTo>의
            <em> 내 메일로 미리보기 받기</em>로 확인할 수 있습니다.
          </p>
          <p className="rounded-lg bg-gray-50 p-2 text-xs text-gray-600">
            알아 두세요: 밤 9시~아침 8시에는 보내지 않습니다. 같은 미납에 같은 단계 안내는 한 번만 가고, 입금이 기록되면 다음 단계는 가지 않습니다.
          </p>
        </Step>
      </ol>
    </section>
  );
}
