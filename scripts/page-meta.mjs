// 공개 페이지마다 검색엔진에 보일 제목·설명을 다르게 넣는다.
// 화면은 한 장(index.html)이라, 서버가 내보낼 때 주소에 맞게 <title>과 설명 태그를 바꿔 쓴다.
// (네이버 로봇은 자바스크립트를 잘 실행하지 않아 처음 받은 HTML이 그대로 검색 결과에 쓰인다.)
const SITE = 'https://houserent365.com';

export const PAGE_META = {
  '/': null, // 첫 화면은 index.html에 적힌 그대로
  '/features': ['주요 기능 | 하우스매니저 임대관리 프로그램', '월세 수납·미납 자동 안내, 관리비 고지서, 검침, 계약 만료 알림, 정산·부가세 보고서, 팀원 권한까지. 하우스매니저 기능을 한눈에.'],
  '/pricing': ['요금제 | 하우스매니저 임대관리 프로그램', '건물 규모에 맞는 스타터·프로·엔터프라이즈 요금제. 가입 후 3개월 무료, 결제 정보 없이 바로 시작하세요.'],
  '/guide': ['사용설명서 | 하우스매니저', '건물 등록부터 계약, 월세 수납, 관리비 고지서, 미납 안내까지 화면과 함께 따라 하는 하우스매니저 사용법.'],
  '/install': ['휴대폰 앱 설치 | 하우스매니저', '안드로이드·아이폰·PC에 하우스매니저 앱을 설치하는 방법. 플레이스토어에서 하우스매니저를 검색해도 됩니다.'],
  '/notices': ['공지사항 | 하우스매니저', '하우스매니저 새 기능, 점검, 서비스 소식을 알려 드립니다.'],
  '/qna': ['문의게시판 | 하우스매니저', '하우스매니저 사용 중 궁금한 점을 남겨 주세요. 운영자가 직접 답변합니다.'],
  '/signup': ['회원가입 | 하우스매니저 3개월 무료', '이메일로 1분 만에 가입하고 3개월 동안 무료로 임대관리를 시작하세요.'],
  '/terms': ['이용약관 | 하우스매니저', '하우스매니저 서비스 이용약관입니다.'],
  '/privacy': ['개인정보처리방침 | 하우스매니저', '하우스매니저 개인정보처리방침입니다.'],
};

const escape = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** index.html 내용에 주소별 제목·설명·대표 주소(canonical)를 넣어 돌려준다. 해당 없는 주소는 null. */
export function htmlForPage(html, pathname) {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (!(path in PAGE_META)) return null;
  const meta = PAGE_META[path];
  let out = html.replace('</head>', `    <link rel="canonical" href="${SITE}${path === '/' ? '/' : path}" />\n  </head>`);
  if (!meta) return out;
  const [title, description] = meta.map(escape);
  out = out
    .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
    .replace(/(<meta name="description" content=")[^"]*/, `$1${description}`)
    .replace(/(<meta property="og:title" content=")[^"]*/, `$1${title}`)
    .replace(/(<meta property="og:description" content=")[^"]*/, `$1${description}`)
    .replace(/(<meta property="og:url" content=")[^"]*/, `$1${SITE}${path}`);
  return out;
}
