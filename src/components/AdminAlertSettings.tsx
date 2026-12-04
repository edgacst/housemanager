import { useEffect, useState } from 'react';
import { BellRing, MessageCircleQuestion } from 'lucide-react';
import { DeviceNotifications } from '@/components/DeviceNotifications';
import { Button } from '@/components/forms';
import { fetchBoardList } from '@/lib/board';
import { supabase } from '@/lib/supabase';

const alertKinds = [
  { id: 'admin_signup', label: '새 회원 가입', detail: '가입 순번과 전체 회원 수 (이메일·전화번호는 표시하지 않음)' },
  { id: 'admin_board', label: '문의게시판 새 글·추가 문의', detail: '분류와 제목 (비밀글은 제목 대신 분류만)' },
  { id: 'admin_inquiry', label: '요금제 문의 접수', detail: '문의한 요금제' },
  { id: 'admin_daily', label: '매일 아침 9시 요약', detail: '어제 가입·로그인·게시판·문의 수와 답변 대기 건수' },
] as const;

interface AlertSettings {
  muted: string[];
  quiet_start: number | null;
  quiet_end: number | null;
}

const hours = Array.from({ length: 24 }, (_, hour) => hour);

/** 운영자 알림: 이 휴대폰에서 알림 켜기, 종류별 끄기, 방해 금지 시간 */
export function AdminAlertSettings() {
  const [settings, setSettings] = useState<AlertSettings | 'error' | null>(null);
  const [waiting, setWaiting] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void supabase.rpc('site_admin_alert_settings').abortSignal(controller.signal).then(({ data, error }) => {
      if (!controller.signal.aborted) setSettings(error ? 'error' : data as AlertSettings);
    });
    void fetchBoardList({ page: 1, category: null, mine: false, waiting: true }, controller.signal)
      .then((list) => { if (!controller.signal.aborted) setWaiting(list.total); }, () => undefined);
    return () => controller.abort();
  }, []);

  async function save(next: AlertSettings) {
    setSettings(next);
    setBusy(true);
    setMessage(null);
    const { error } = await supabase.rpc('site_admin_save_alert_settings', {
      p_muted: next.muted, p_quiet_start: next.quiet_start, p_quiet_end: next.quiet_end,
    });
    setBusy(false);
    setMessage(error ? { tone: 'error', text: '알림 설정을 저장하지 못했습니다. 다시 시도해 주세요.' } : { tone: 'ok', text: '저장했습니다.' });
  }

  const quietOn = settings && settings !== 'error' && settings.quiet_start !== null;

  return (
    <section id="admin-alerts" aria-labelledby="admin-alerts-title" data-tone="violet" className="tinted-card scroll-mt-4 rounded-2xl p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="admin-alerts-title" className="flex items-center gap-2 text-xl font-bold">
          <BellRing size={20} aria-hidden="true" className="tint-accent" /> 운영 알림
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <a href="/qna?waiting=1" className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-[#174d64] hover:bg-slate-50">
            <MessageCircleQuestion size={16} aria-hidden="true" /> 게시판 답변 대기
            {waiting !== null && <span className={`rounded-full px-1.5 text-xs leading-5 ${waiting > 0 ? 'bg-red-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{waiting}</span>}
          </a>
          <DeviceNotifications />
        </div>
      </div>
      <p className="mt-2 break-keep text-sm text-slate-700">
        휴대폰으로 이 페이지를 연 뒤 <b>알림 → 알림 켜기</b>를 누르면 그 휴대폰으로 운영 알림이 옵니다. 잠금 화면에는 이메일·전화번호가 나오지 않습니다.
        안드로이드는 크롬에서 바로 되고, 아이폰은 사파리 공유 버튼의 ‘홈 화면에 추가’로 설치한 앱에서 켜야 합니다.
      </p>

      {settings === null && <p role="status" className="mt-4 text-sm text-slate-600">알림 설정을 불러오는 중입니다.</p>}
      {settings === 'error' && <p role="alert" className="mt-4 text-sm text-red-700">알림 설정을 불러오지 못했습니다.</p>}
      {settings && settings !== 'error' && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <fieldset className="rounded-xl bg-white/70 p-4">
            <legend className="px-1 text-sm font-bold">받을 알림</legend>
            <ul className="space-y-2.5">
              {alertKinds.map((kind) => {
                const on = !settings.muted.includes(kind.id);
                return (
                  <li key={kind.id}>
                    <label className="flex items-start gap-2.5 text-sm">
                      <input type="checkbox" className="mt-0.5 h-4 w-4" checked={on} disabled={busy}
                        onChange={() => void save({ ...settings, muted: on ? [...settings.muted, kind.id] : settings.muted.filter((id) => id !== kind.id) })} />
                      <span><b>{kind.label}</b><span className="block text-xs text-slate-600">{kind.detail}</span></span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>
          <fieldset className="rounded-xl bg-white/70 p-4">
            <legend className="px-1 text-sm font-bold">방해 금지 시간</legend>
            <label className="flex items-center gap-2.5 text-sm">
              <input type="checkbox" className="h-4 w-4" checked={Boolean(quietOn)} disabled={busy}
                onChange={() => void save(quietOn ? { ...settings, quiet_start: null, quiet_end: null } : { ...settings, quiet_start: 22, quiet_end: 8 })} />
              <b>밤에는 휴대폰 알림을 울리지 않기</b>
            </label>
            {quietOn && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                <select aria-label="시작 시각" value={settings.quiet_start ?? 22} disabled={busy}
                  onChange={(event) => void save({ ...settings, quiet_start: Number(event.target.value) })}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1.5">
                  {hours.map((hour) => <option key={hour} value={hour}>{hour}시</option>)}
                </select>
                부터
                <select aria-label="끝 시각" value={settings.quiet_end ?? 8} disabled={busy}
                  onChange={(event) => void save({ ...settings, quiet_end: Number(event.target.value) })}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1.5">
                  {hours.map((hour) => <option key={hour} value={hour}>{hour}시</option>)}
                </select>
                까지
              </div>
            )}
            <p className="mt-3 text-xs text-slate-600">이 시간에 생긴 일은 휴대폰을 울리지 않고 알림 내역에만 쌓입니다(한국 시간 기준).</p>
          </fieldset>
        </div>
      )}
      {message && <p role={message.tone === 'error' ? 'alert' : 'status'} className={`mt-3 text-sm ${message.tone === 'error' ? 'text-red-700' : 'text-slate-600'}`}>{message.text}</p>}
      {settings === 'error' && <Button type="button" variant="secondary" className="mt-2" onClick={() => window.location.reload()}>다시 시도</Button>}
    </section>
  );
}
