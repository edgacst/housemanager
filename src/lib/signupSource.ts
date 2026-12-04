/**
 * 가입 유입 경로: 광고 링크의 ?from=youtube (또는 utm_source)나 들어온 곳(검색엔진·플레이스토어 앱)을
 * 이 브라우저에 90일 동안 기억했다가 가입할 때 회원 정보에 함께 남긴다. 개인정보는 담지 않는다.
 */
const KEY = 'hm-signup-source';
const KEEP_MS = 90 * 24 * 60 * 60 * 1000;

interface Stored { source: string; campaign?: string; at: number }

export const SIGNUP_SOURCE_LABELS: Record<string, string> = {
  youtube: '유튜브', tiktok: '틱톡', naver: '네이버', google: '구글', daum: '다음', kakao: '카카오',
  instagram: '인스타그램', facebook: '페이스북', band: '밴드', blog: '블로그', playstore: '플레이스토어 앱',
  bing: '빙', direct: '직접 방문', other: '기타 사이트',
};

export function signupSourceLabel(source: string | null | undefined) {
  if (!source) return '기록 없음';
  return SIGNUP_SOURCE_LABELS[source] ?? source;
}

const clean = (value: string | null) => (value ?? '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 30);

/** 들어온 사이트 주소로 경로를 짐작한다 (광고 꼬리표가 없을 때만 쓴다). */
export function sourceFromReferrer(referrer: string, ownHost: string): string | null {
  if (!referrer) return null;
  if (referrer.startsWith('android-app://com.edgacst.houserent')) return 'playstore';
  let host = '';
  try { host = new URL(referrer).hostname.toLowerCase(); } catch { return null; }
  if (!host || host === ownHost || host.endsWith(`.${ownHost.replace(/^www\./, '')}`)) return null;
  const known: [RegExp, string][] = [
    [/(^|\.)youtube\.com$|(^|\.)youtu\.be$/, 'youtube'], [/(^|\.)tiktok\.com$/, 'tiktok'],
    [/blog\.naver\.com$|(^|\.)tistory\.com$|brunch\.co\.kr$/, 'blog'], [/(^|\.)naver\.com$/, 'naver'],
    [/(^|\.)google\./, 'google'], [/(^|\.)daum\.net$/, 'daum'], [/(^|\.)kakao\.com$/, 'kakao'],
    [/(^|\.)instagram\.com$/, 'instagram'], [/(^|\.)facebook\.com$|(^|\.)fb\.com$/, 'facebook'],
    [/(^|\.)band\.us$/, 'band'], [/(^|\.)bing\.com$/, 'bing'],
  ];
  return known.find(([pattern]) => pattern.test(host))?.[1] ?? 'other';
}

export function captureSignupSource() {
  try {
    const params = new URLSearchParams(window.location.search);
    const tagged = clean(params.get('from') ?? params.get('utm_source'));
    const campaign = clean(params.get('utm_campaign') ?? params.get('c')) || undefined;
    const current = readStored();
    if (tagged) {
      localStorage.setItem(KEY, JSON.stringify({ source: tagged, campaign, at: Date.now() } satisfies Stored));
      return;
    }
    if (current) return;
    const guessed = sourceFromReferrer(document.referrer, window.location.hostname);
    if (guessed) localStorage.setItem(KEY, JSON.stringify({ source: guessed, at: Date.now() } satisfies Stored));
  } catch { /* 저장소를 못 쓰는 브라우저는 기록하지 않는다 */ }
}

function readStored(): Stored | null {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Stored | null;
    if (!value?.source || Date.now() - value.at > KEEP_MS) return null;
    return value;
  } catch { return null; }
}

/** 가입 요청에 넣을 값. 기록이 없으면 '직접 방문'. */
export function signupSourceMeta() {
  const stored = readStored();
  return { signup_source: stored?.source ?? 'direct', ...(stored?.campaign ? { signup_campaign: stored.campaign } : {}) };
}
