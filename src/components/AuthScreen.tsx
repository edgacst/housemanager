import { useState } from 'react';
import { Building2, Lock, Mail, UserRound } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { tenantAccountRequest } from '@/lib/managedTenant';
import { portalPaths, type PortalRole } from '@/lib/portalEntry';
import { Button, Field, Input } from '@/components/forms';
import { PasswordInput } from '@/components/PasswordInput';
import { signupSourceMeta } from '@/lib/signupSource';

type Mode = 'signin' | 'signup';
const membershipTypes = { personal: '개인회원', business: '사업자 회원' } as const;
type MembershipType = keyof typeof membershipTypes;

const roles = {
  landlord: { title: '하우스매니저', description: '임대 사업자와 팀원을 위한 임대관리' },
  tenant: { title: '하우스매니저 세입자 포털', description: '월세 납부 내역을 확인하고 수리를 요청하세요' },
};

export function AuthScreen({ role, initialMode = 'signin', admin = false }: { role: PortalRole; initialMode?: Mode; admin?: boolean }) {
  return (
    <div className="auth-screen min-h-screen bg-gradient-to-b from-blue-600 to-blue-800 flex flex-col justify-center px-4 py-12">
      <div className="mx-auto w-full max-w-sm">
        <div className="text-center mb-8">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-white/10 backdrop-blur">
            <Building2 className="h-9 w-9 text-white" />
          </div>
          <h1 className="text-3xl font-bold text-white tracking-tight">{admin ? '사이트 운영 관리자 로그인' : roles[role].title}</h1>
          <p className="mt-2 text-sm text-blue-100">
            {admin ? '권한이 부여된 하우스매니저 계정으로 로그인하세요.' : roles[role].description}
          </p>
        </div>

        <div data-tone="blue" className="tinted-card rounded-2xl p-6 shadow-xl">
          <AuthForm role={role} initialMode={initialMode} showModeSwitch={!admin} />
        </div>

        <div className="mt-6 flex justify-center gap-4 text-sm text-blue-100 [&_a]:underline [&_a]:underline-offset-4">
          <a href="/">서비스 소개</a>
          {!admin && (role === 'landlord' ? <a href={portalPaths.tenant}>세입자 포털</a> : <a href={portalPaths.landlord}>임대인 관리 화면</a>)}
        </div>
      </div>
    </div>
  );
}

interface AuthFormProps {
  role: PortalRole;
  initialMode?: Mode;
  showModeSwitch?: boolean;
  onAuthenticated?: () => void;
}

export function AuthForm({ role, initialMode = 'signin', showModeSwitch = true, onAuthenticated }: AuthFormProps) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [membershipType, setMembershipType] = useState<MembershipType>('personal');
  const [companyName, setCompanyName] = useState('');
  const [businessRegistrationNumber, setBusinessRegistrationNumber] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  // 이메일 인증을 마치지 않은 계정으로 로그인하면 인증 메일을 다시 보낼 수 있게 한다.
  const [unconfirmed, setUnconfirmed] = useState('');
  const canSignUp = role !== 'tenant' || Boolean(new URLSearchParams(window.location.hash.slice(1)).get('invite')?.trim());
  const chooseMembership = role === 'landlord' && mode === 'signup';
  const businessSignup = chooseMembership && membershipType === 'business';
  const acceptsId = role === 'tenant' && mode === 'signin';
  const UsernameIcon = acceptsId ? UserRound : Mail;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setUnconfirmed('');
    const phone = contactPhone.trim();
    if (chooseMembership && !/^\+?[0-9]{7,15}$/.test(phone.replace(/[\s().-]/g, ''))) {
      setError('전화번호를 숫자 7~15자리로 입력해 주세요.');
      return;
    }
    const company = companyName.trim();
    const registrationNumber = businessRegistrationNumber.replace(/[\s-]/g, '');
    if (businessSignup && (!company || !/^[0-9]{10}$/.test(registrationNumber))) {
      setError(!company ? '회사명을 입력해 주세요.' : '사업자등록번호는 숫자 10자리로 입력해 주세요.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'signup') {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: {
              portal_role: role,
              ...signupSourceMeta(),
              ...(chooseMembership ? { account_type: membershipType, contact_phone: phone } : {}),
              ...(businessSignup ? { company_name: company, business_registration_number: registrationNumber } : {}),
            },
            emailRedirectTo: `${window.location.origin}${portalPaths[role]}`,
          },
        });
        if (error) throw error;
        if (!data.session) {
          setInfo(`${email.trim()}(으)로 인증 메일을 보냈습니다. 메일의 [이메일 인증하기]를 누른 뒤 로그인해 주세요. 메일이 안 보이면 스팸함도 확인해 주세요.`);
          setMode('signin');
          return;
        }
      } else if (acceptsId && !email.includes('@')) {
        const tokens = await tenantAccountRequest<{ access_token: string; refresh_token: string }>('login', { username: email, password });
        const { error } = await supabase.auth.setSession(tokens);
        if (error) throw error;
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
      }
      onAuthenticated?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '오류가 발생했습니다.';
      if (msg.includes('Invalid login')) setError('이메일 또는 비밀번호가 올바르지 않습니다.');
      else if (msg.includes('Email not confirmed')) {
        setError('이메일 인증을 아직 마치지 않았습니다. 가입할 때 받은 메일의 [이메일 인증하기]를 눌러 주세요.');
        setUnconfirmed(email.trim());
      }
      else if (msg.includes('sending confirmation') || msg.includes('Error sending')) setError('인증 메일을 보내지 못했습니다. 잠시 후 다시 시도하거나 운영자에게 문의해 주세요.');
      else if (msg.includes('already registered')) setError('이미 가입된 이메일입니다.');
      else if (msg.includes('Password')) setError('비밀번호는 6자 이상이어야 합니다.');
      else setError(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {showModeSwitch && (canSignUp ? <div className="grid grid-cols-2 gap-1 rounded-lg bg-gray-100 p-1 mb-6">
        {(['signin', 'signup'] as Mode[]).map((m) => (
          <button
            key={m}
            type="button"
            disabled={busy}
            onClick={() => {
              setMode(m);
              setError(null);
              setInfo(null);
            }}
            className={`rounded-md py-2 text-sm font-semibold transition-colors ${
              mode === m ? 'bg-white text-blue-700 shadow' : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            {m === 'signin' ? '로그인' : '회원가입'}
          </button>
        ))}
      </div> : <p className="mb-4 text-sm text-gray-700">임대인에게 받은 아이디와 비밀번호로 로그인하세요. 기존 이메일 계정도 사용할 수 있습니다.</p>)}

      {chooseMembership && (
        <p className="mb-4 rounded-lg bg-blue-50 p-3 text-sm text-blue-900">
          가입하면 <strong>스타터 요금제를 3개월 무료</strong>로 체험할 수 있고, 체험 중에는 프로 기능(자동 안내·부가세 자료)도 쓸 수 있습니다. 결제 정보는 필요 없고, 체험이 끝나면 자동 결제 없이 무료 플랜으로 바뀝니다.
        </p>
      )}
      <form onSubmit={handleSubmit} className="space-y-4">
        {chooseMembership && (
          <fieldset disabled={busy} className="grid grid-cols-2 gap-1 border-b border-gray-200">
            <legend className="sr-only">회원 유형</legend>
            {(Object.keys(membershipTypes) as MembershipType[]).map((type) => (
              <label key={type} className="cursor-pointer text-center">
                <input
                  type="radio"
                  name="membership_type"
                  value={type}
                  checked={membershipType === type}
                  onChange={() => { setMembershipType(type); setError(null); }}
                  className="peer sr-only"
                />
                <span className="block border-b-2 border-transparent px-2 py-2 text-sm font-semibold text-gray-600 hover:text-blue-700 peer-checked:border-blue-600 peer-checked:text-blue-700 peer-focus-visible:ring-2 peer-focus-visible:ring-inset peer-focus-visible:ring-blue-600">
                  {membershipTypes[type]}
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <div className="relative">
          <UsernameIcon aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <Input
            type={acceptsId ? 'text' : 'email'}
            required
            aria-label={acceptsId ? '아이디 또는 이메일' : '이메일'}
            placeholder={acceptsId ? '아이디 또는 이메일' : '이메일'}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="pl-10"
          />
        </div>
        <div className="relative">
          <Lock aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <PasswordInput
            required
            minLength={6}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            aria-label="비밀번호"
            placeholder={mode === 'signup' ? '비밀번호 (6자 이상)' : '비밀번호'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="pl-10"
          />
        </div>

        {chooseMembership && (
          <Field label="전화번호" required>
            <Input type="tel" required autoComplete="tel" placeholder="010-0000-0000"
              value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} />
          </Field>
        )}
        {businessSignup && <>
          <Field label="회사명" required>
            <Input required autoComplete="organization" value={companyName} onChange={(e) => setCompanyName(e.target.value)} />
          </Field>
          <Field label="사업자등록번호" required>
            <Input required inputMode="numeric" placeholder="000-00-00000" value={businessRegistrationNumber}
              onChange={(e) => setBusinessRegistrationNumber(e.target.value)} />
          </Field>
        </>}

        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-red-600">{error}</p>
        )}
        {info && (
          <p className="rounded-lg bg-green-50 px-3.5 py-2.5 text-sm text-green-700">{info}</p>
        )}

        <Button type="submit" disabled={busy} className="w-full py-3">
          {busy ? '처리 중...' : mode === 'signin' ? '로그인' : '회원가입'}
        </Button>
        {unconfirmed && (
          <Button type="button" variant="secondary" className="w-full" disabled={busy} onClick={async () => {
            setBusy(true);
            const { error: resendError } = await supabase.auth.resend({ type: 'signup', email: unconfirmed, options: { emailRedirectTo: `${window.location.origin}${portalPaths[role]}` } });
            setBusy(false);
            setError(null);
            if (resendError) setError(resendError.message.includes('rate') || resendError.message.includes('seconds')
              ? '잠시 후 다시 시도해 주세요. 인증 메일은 짧은 시간에 여러 번 보낼 수 없습니다.' : '인증 메일을 다시 보내지 못했습니다. 잠시 후 다시 시도해 주세요.');
            else setInfo(`${unconfirmed}(으)로 인증 메일을 다시 보냈습니다.`);
          }}>인증 메일 다시 보내기</Button>
        )}
        {mode === 'signin' && !acceptsId && <PasswordResetRequest email={email} disabled={busy} />}
        {mode === 'signin' && acceptsId && <p className="text-center text-xs text-gray-500">아이디로 로그인하는 세입자 계정의 비밀번호는 임대인에게 재발급을 요청해 주세요.</p>}
        {mode === 'signup' && (
          <nav aria-label="회원가입 이용 안내" className="flex flex-wrap justify-center gap-x-4 gap-y-2 text-xs font-medium text-blue-700 underline underline-offset-4">
            <a href="/terms" target="_blank" rel="noopener noreferrer">이용약관</a>
            <a href="/privacy" target="_blank" rel="noopener noreferrer">개인정보처리방침</a>
          </nav>
        )}
      </form>
    </>
  );
}

/** 비밀번호를 잊었을 때: 이메일로 재설정 링크를 보낸다. 가입 여부와 관계없이 같은 안내를 보여 준다. */
function PasswordResetRequest({ email, disabled }: { email: string; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  if (!open) {
    return (
      <button type="button" className="block w-full text-center text-sm text-blue-700 underline underline-offset-4" disabled={disabled}
        onClick={() => { setTarget(email.trim()); setOpen(true); setMessage(null); }}>비밀번호를 잊으셨나요?</button>
    );
  }
  return (
    <div className="space-y-2 rounded-lg bg-white/80 p-3">
      <p className="text-sm text-gray-700">가입한 이메일을 입력하면 비밀번호 재설정 링크를 보내 드립니다.</p>
      <input type="email" aria-label="비밀번호 재설정 이메일" value={target} disabled={busy} onChange={(event) => setTarget(event.target.value)}
        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" placeholder="you@example.com" />
      <div className="flex gap-2">
        <Button type="button" className="flex-1" disabled={busy || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(target.trim())} onClick={async () => {
          setBusy(true);
          setMessage(null);
          const { error } = await supabase.auth.resetPasswordForEmail(target.trim(), { redirectTo: `${window.location.origin}/reset-password` });
          setBusy(false);
          if (error && /sending|smtp|mail/i.test(error.message)) setMessage({ text: '메일 발송이 아직 준비되지 않아 재설정 메일을 보낼 수 없습니다. 운영자에게 문의해 주세요.', error: true });
          else if (error && /rate|seconds/i.test(error.message)) setMessage({ text: '잠시 후 다시 시도해 주세요. 재설정 메일은 짧은 시간에 여러 번 보낼 수 없습니다.', error: true });
          else setMessage({ text: `${target.trim()}(으)로 가입된 계정이 있으면 재설정 링크를 보냈습니다. 메일의 링크를 이 기기에서 열어 주세요.`, error: false });
        }}>{busy ? '보내는 중…' : '재설정 링크 보내기'}</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>닫기</Button>
      </div>
      {message && <p role={message.error ? 'alert' : 'status'} className={`text-sm ${message.error ? 'text-red-700' : 'text-green-700'}`}>{message.text}</p>}
    </div>
  );
}
