import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, EyeOff, Lock, MessageSquareText, PenLine, ShieldCheck } from 'lucide-react';
import { Button, Field, Input, Select, Textarea } from '@/components/forms';
import { useAuth } from '@/lib/auth';
import {
  BOARD_LIMITS, boardCategories, boardCategoryLabel, boardDate, boardListHref, boardListNumber, boardShortDate,
  createBoardPost, deleteBoardPost, fetchBoardList, fetchBoardPost, isBoardId, markBoardViewed, readBoardFilter, replyBoardPost,
  setBoardPostHidden, updateBoardPost, validateBoardDraft,
  type BoardDraft, type BoardList, type BoardPost,
} from '@/lib/board';
import { portalPaths } from '@/lib/portalEntry';

const linkButton = 'inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-[#174d64] hover:bg-slate-50';
const primaryLink = 'inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#14655f] px-4 text-sm font-bold text-white hover:bg-[#0f524d]';

/** 문의게시판: 목록(/qna), 글 보기(?id=), 글쓰기(?write=1), 고치기(?edit=) */
export function BoardPage({ search, navigate }: { search: string; navigate: (href: string) => void }) {
  const params = new URLSearchParams(search);
  const id = params.get('id');
  const edit = params.get('edit');

  return (
    <main id="content" tabIndex={-1}>
      <div className="bg-gradient-to-br from-[#07182d] via-[#0e2b44] to-[#15546a] text-white">
        <div className="mx-auto max-w-5xl px-5 py-10 sm:px-8 sm:py-14">
          <h1 className="text-4xl font-extrabold tracking-tight sm:text-5xl">문의게시판</h1>
          <p className="mt-3 break-keep text-slate-100">사용 방법, 오류, 요금 문의와 기능 제안을 남겨 주세요. 운영자가 직접 답변합니다.</p>
        </div>
      </div>
      <div className="mx-auto min-h-[24rem] max-w-5xl px-5 py-8 sm:px-8 sm:py-12">
        {params.get('write') === '1' ? <BoardEditor navigate={navigate} />
          : isBoardId(edit) ? <BoardEditor key={edit} postId={edit} navigate={navigate} />
            : isBoardId(id) ? <BoardDetail key={id} id={id} navigate={navigate} />
              : id !== null ? <p className="py-12 text-center text-sm text-slate-600">글을 찾을 수 없습니다.</p>
                : <BoardListView search={search} />}
      </div>
    </main>
  );
}

function StatusText({ status }: { status: 'waiting' | 'answered' }) {
  return status === 'answered'
    ? <span className="font-semibold text-[#14655f]">답변 완료</span>
    : <span className="font-semibold text-amber-700">답변 대기</span>;
}

function useSignedIn() {
  const { session } = useAuth();
  return { signedIn: Boolean(session), tenant: session?.user.app_metadata.managed_tenant === true };
}

function WriteButton() {
  const { signedIn, tenant } = useSignedIn();
  if (tenant) return null;
  return signedIn
    ? <a href="/qna?write=1" className={primaryLink}><PenLine size={16} aria-hidden="true" /> 글쓰기</a>
    : <a href={portalPaths.landlord} className={linkButton}><PenLine size={16} aria-hidden="true" /> 로그인하고 글쓰기</a>;
}

function BoardListView({ search }: { search: string }) {
  const filter = readBoardFilter(search);
  const [list, setList] = useState<BoardList | 'error' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { signedIn } = useSignedIn();

  useEffect(() => {
    const controller = new AbortController();
    setList(null);
    void fetchBoardList(filter, controller.signal).then((next) => {
      if (!controller.signal.aborted) setList(next);
    }, () => {
      if (!controller.signal.aborted) setList('error');
    });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, attempt]);

  const chip = (active: boolean) => `inline-flex min-h-9 items-center rounded-full px-3 text-sm font-semibold ${active ? 'bg-[#10233a] text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'}`;
  const admin = list && list !== 'error' && list.admin;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="분류" className="flex flex-wrap gap-1.5">
          <a href={boardListHref({ mine: filter.mine, waiting: filter.waiting })} aria-current={!filter.category ? 'page' : undefined} className={chip(!filter.category)}>전체</a>
          {boardCategories.map((category) => (
            <a key={category.id} href={boardListHref({ category: category.id, mine: filter.mine, waiting: filter.waiting })}
              aria-current={filter.category === category.id ? 'page' : undefined} className={chip(filter.category === category.id)}>{category.label}</a>
          ))}
        </nav>
        <WriteButton />
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {signedIn && <a href={boardListHref({ ...filter, page: 1, mine: !filter.mine })} className="font-semibold text-[#174d64] underline-offset-2 hover:underline">
          {filter.mine ? '✓ 내 글만 보는 중' : '내 글만 보기'}</a>}
        {admin && <a href={boardListHref({ ...filter, page: 1, waiting: !filter.waiting })} className="font-semibold text-amber-800 underline-offset-2 hover:underline">
          {filter.waiting ? '✓ 답변 대기만 보는 중' : '답변 대기만 보기'}</a>}
      </div>

      {list === null && <p role="status" className="py-12 text-center text-sm text-slate-600">글 목록을 불러오는 중입니다.</p>}
      {list === 'error' && <div className="space-y-3 py-12 text-center">
        <p role="alert" className="text-sm text-slate-700">글 목록을 불러오지 못했습니다.</p>
        <Button variant="secondary" onClick={() => setAttempt((value) => value + 1)}>다시 시도</Button>
      </div>}
      {list && list !== 'error' && (
        <>
          <table aria-label="문의게시판 글 목록" className="mt-4 w-full table-fixed border-t-2 border-[#10233a] text-sm">
            <thead className="hidden border-b border-slate-300 bg-slate-50 text-slate-700 sm:table-header-group">
              <tr>
                <th scope="col" className="w-16 py-2.5 font-semibold">번호</th>
                <th scope="col" className="w-24 py-2.5 font-semibold">분류</th>
                <th scope="col" className="px-3 py-2.5 font-semibold">제목</th>
                <th scope="col" className="w-24 py-2.5 font-semibold">상태</th>
                <th scope="col" className="w-32 py-2.5 font-semibold">글쓴이</th>
                <th scope="col" className="w-20 py-2.5 font-semibold">날짜</th>
                <th scope="col" className="w-16 py-2.5 font-semibold">조회</th>
              </tr>
            </thead>
            <tbody>
              {list.rows.length ? list.rows.map((row, index) => (
                <tr key={row.id} className={`border-b border-slate-200 hover:bg-slate-50 ${row.hidden ? 'opacity-60' : ''}`}>
                  <td className="hidden py-3 text-center tabular-nums text-slate-500 sm:table-cell">{boardListNumber(list.total, filter.page, list.page_size, index)}</td>
                  <td className="hidden py-3 text-center text-slate-600 sm:table-cell">{boardCategoryLabel(row.category)}</td>
                  <td className="px-3 py-3 sm:px-3">
                    <a href={`/qna?id=${row.id}`} className="flex min-w-0 items-center gap-1.5 font-medium text-[#10233a] hover:underline">
                      {row.secret && <Lock size={14} aria-label="비밀글" className="shrink-0 text-slate-500" />}
                      <span className="min-w-0 truncate">{row.title ?? '비밀글입니다'}</span>
                      {row.reply_count > 0 && <span className="shrink-0 font-bold text-[#14655f]">[{row.reply_count}]</span>}
                      {row.hidden && <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-semibold text-slate-500"><EyeOff size={12} aria-hidden="true" />숨김</span>}
                    </a>
                    <span className="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs text-slate-500 sm:hidden">
                      <span>{boardCategoryLabel(row.category)}</span>·<StatusText status={row.status} />·<span>{row.author_label}{row.mine && ' (나)'}</span>·
                      <time dateTime={row.created_at}>{boardShortDate.format(new Date(row.created_at))}</time>·<span>조회 {row.view_count.toLocaleString('ko-KR')}</span>
                    </span>
                  </td>
                  <td className="hidden py-3 text-center sm:table-cell"><StatusText status={row.status} /></td>
                  <td className="hidden truncate px-2 py-3 text-center text-slate-600 sm:table-cell">{row.author_label}{row.mine && ' (나)'}</td>
                  <td className="hidden py-3 text-center tabular-nums text-slate-500 sm:table-cell"><time dateTime={row.created_at}>{boardShortDate.format(new Date(row.created_at))}</time></td>
                  <td className="hidden py-3 text-center tabular-nums text-slate-500 sm:table-cell">{row.view_count.toLocaleString('ko-KR')}</td>
                </tr>
              )) : (
                <tr><td colSpan={7} className="px-4 py-14 text-center text-slate-600">
                  {filter.page > 1 ? '이 페이지에 표시할 글이 없습니다.' : filter.mine ? '아직 쓴 글이 없습니다.' : '아직 올라온 글이 없습니다. 첫 문의를 남겨 주세요.'}
                </td></tr>
              )}
            </tbody>
          </table>
          {(filter.page > 1 || list.total > filter.page * list.page_size) && (
            <nav aria-label="게시판 페이지" className="mt-5 flex flex-wrap items-center justify-center gap-3">
              {filter.page > 1 && <a href={boardListHref({ ...filter, page: filter.page - 1 })} className={linkButton}>이전</a>}
              <span className="text-sm text-slate-600">{filter.page} / {Math.max(1, Math.ceil(list.total / list.page_size))}쪽</span>
              {filter.page * list.page_size < list.total && <a href={boardListHref({ ...filter, page: filter.page + 1 })} className={linkButton}>다음</a>}
            </nav>
          )}
          <p className="mt-6 break-keep rounded-xl bg-slate-50 p-4 text-sm leading-relaxed text-slate-600">
            누구나 읽을 수 있는 공개 게시판입니다. 계좌번호·연락처 같은 개인정보나 결제 관련 내용은 <b>비밀글</b>로 남겨 주세요. 비밀글은 글쓴이와 운영자만 볼 수 있습니다.
          </p>
        </>
      )}
    </>
  );
}

function BoardDetail({ id, navigate }: { id: string; navigate: (href: string) => void }) {
  const [post, setPost] = useState<BoardPost | null | 'error' | undefined>();
  const [attempt, setAttempt] = useState(0);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { signedIn } = useSignedIn();

  useEffect(() => { markBoardViewed(id); }, [id]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchBoardPost(id, controller.signal).then((next) => {
      if (!controller.signal.aborted) setPost(next);
    }, () => {
      if (!controller.signal.aborted) setPost('error');
    });
    return () => controller.abort();
  }, [id, attempt]);

  async function run(action: () => Promise<void>, after?: () => void) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
      after?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : '처리하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  }

  function sendReply(event: FormEvent) {
    event.preventDefault();
    const body = reply.trim();
    if (!body) { setError('답글 내용을 입력해 주세요.'); return; }
    if (body.length > BOARD_LIMITS.reply) { setError(`답글은 ${BOARD_LIMITS.reply.toLocaleString('ko-KR')}자까지 쓸 수 있습니다.`); return; }
    void run(() => replyBoardPost(id, body), () => { setReply(''); setAttempt((value) => value + 1); });
  }

  function remove() {
    if (!window.confirm('이 글을 지울까요? 답글도 함께 지워지고 되돌릴 수 없습니다.')) return;
    void run(() => deleteBoardPost(id), () => navigate('/qna'));
  }

  return (
    <>
      <a href="/qna" className={linkButton}><ArrowLeft size={16} aria-hidden="true" /> 글 목록</a>
      {post === undefined && <p role="status" className="py-12 text-center text-sm text-slate-600">글을 불러오는 중입니다.</p>}
      {post === 'error' && <div className="space-y-3 py-12 text-center">
        <p role="alert" className="text-sm text-slate-700">글을 불러오지 못했습니다.</p>
        <Button variant="secondary" onClick={() => { setPost(undefined); setAttempt((value) => value + 1); }}>다시 시도</Button>
      </div>}
      {post === null && <p className="py-12 text-center text-sm text-slate-600">글을 찾을 수 없습니다. 지워졌거나 숨겨진 글일 수 있습니다.</p>}
      {post && post !== 'error' && post.locked && (
        <div className="mt-5 border-y-2 border-t-[#10233a] border-b-slate-200 px-5 py-12 text-center">
          <Lock size={28} aria-hidden="true" className="mx-auto text-slate-500" />
          <p className="mt-3 font-semibold text-[#10233a]">비밀글입니다.</p>
          <p className="mt-1 text-sm text-slate-600">{signedIn ? '글쓴이와 운영자만 볼 수 있습니다.' : '글쓴이라면 로그인한 뒤 다시 열어 주세요.'}</p>
          {!signedIn && <a href={portalPaths.landlord} className={`${linkButton} mt-4`}>로그인</a>}
        </div>
      )}
      {post && post !== 'error' && !post.locked && (
        <>
          <article className="mt-5 border-y border-t-2 border-t-[#10233a] border-b-slate-300">
            <header className="border-b border-slate-200 bg-slate-50 px-4 py-3 sm:px-5">
              <h2 className="break-words text-lg font-bold text-[#10233a] sm:text-xl">
                <span className="mr-2 font-semibold text-slate-500">[{boardCategoryLabel(post.category)}]</span>{post.title}
              </h2>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600">
                <span>{post.author_label}{post.mine && ' (나)'}</span><span aria-hidden="true" className="text-slate-300">|</span>
                <time dateTime={post.created_at}>{boardDate.format(new Date(post.created_at))}</time>
                {post.updated_at !== post.created_at && post.replies.length === 0 && <span>(수정됨)</span>}
                <span aria-hidden="true" className="text-slate-300">|</span><span>조회 {post.view_count.toLocaleString('ko-KR')}</span>
                <span aria-hidden="true" className="text-slate-300">|</span><StatusText status={post.status} />
                {post.secret && <span className="inline-flex items-center gap-1 font-semibold"><Lock size={12} aria-hidden="true" /> 비밀글</span>}
                {post.hidden && <span className="inline-flex items-center gap-1 font-semibold text-slate-500"><EyeOff size={12} aria-hidden="true" /> 숨긴 글 (운영자에게만 보임)</span>}
              </p>
            </header>
            <p className="min-h-32 whitespace-pre-wrap break-words px-4 py-6 leading-7 text-slate-700 sm:px-5">{post.body}</p>
            {(post.can_edit || post.mine || post.admin) && (
              <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 px-4 py-3 sm:px-5">
                {post.can_edit && <a href={`/qna?edit=${post.id}`} className={linkButton}>고치기</a>}
                {(post.mine || post.admin) && <Button type="button" variant="ghost" disabled={busy} onClick={remove}>지우기</Button>}
                {post.admin && <Button type="button" variant="ghost" disabled={busy}
                  onClick={() => void run(() => setBoardPostHidden(post.id, !post.hidden), () => setAttempt((value) => value + 1))}>
                  {post.hidden ? '숨김 풀기' : '숨기기'}</Button>}
              </div>
            )}
          </article>

          <section aria-labelledby="board-replies" className="mt-6">
            <h3 id="board-replies" className="flex items-center gap-2 text-lg font-bold text-[#10233a]">
              <MessageSquareText size={18} aria-hidden="true" /> 답변 {post.replies.length}
            </h3>
            {post.replies.length === 0 && <p className="mt-2 text-sm text-slate-600">아직 답변이 없습니다. 운영자가 확인 후 답변을 드립니다.</p>}
            <ul className="mt-3 border-t border-slate-300 empty:hidden">
              {post.replies.map((item) => (
                <li key={item.id} className={`border-b border-slate-200 px-4 py-3.5 sm:px-5 ${item.from_admin ? 'bg-[#f3fbf9]' : ''}`}>
                  <p className="flex flex-wrap items-center gap-x-2 text-sm">
                    {item.from_admin && <ShieldCheck size={15} aria-hidden="true" className="text-[#14655f]" />}
                    <span className={`font-bold ${item.from_admin ? 'text-[#14655f]' : 'text-[#10233a]'}`}>{item.author_label}</span>
                    <time dateTime={item.created_at} className="text-xs text-slate-500">{boardDate.format(new Date(item.created_at))}</time>
                  </p>
                  <p className="mt-1.5 whitespace-pre-wrap break-words leading-7 text-slate-700">{item.body}</p>
                </li>
              ))}
            </ul>
            {post.can_reply && (
              <form onSubmit={sendReply} className="mt-4 space-y-2">
                <label htmlFor="board-reply" className="text-sm font-semibold text-[#10233a]">{post.admin ? '운영자 답변' : '추가 문의'}</label>
                <Textarea id="board-reply" rows={post.admin ? 6 : 4} maxLength={BOARD_LIMITS.reply} value={reply} onChange={(event) => setReply(event.target.value)}
                  placeholder={post.admin ? '답변을 올리면 글쓴이에게 알림이 갑니다.' : '더 궁금한 점을 남기면 운영자에게 알림이 갑니다.'} />
                <Button type="submit" disabled={busy}>{busy ? '올리는 중…' : post.admin ? '답변 올리기' : '답글 올리기'}</Button>
              </form>
            )}
          </section>
        </>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    </>
  );
}

function BoardEditor({ postId, navigate }: { postId?: string; navigate: (href: string) => void }) {
  const { signedIn, tenant } = useSignedIn();
  const [draft, setDraft] = useState<BoardDraft>({ category: 'usage', title: '', body: '', secret: false });
  const [loading, setLoading] = useState(Boolean(postId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!postId) return;
    const controller = new AbortController();
    void fetchBoardPost(postId, controller.signal).then((post) => {
      if (controller.signal.aborted) return;
      if (!post || post.locked || !post.can_edit) setError('이 글은 고칠 수 없습니다. 운영자 답변이 달린 글은 답글로 추가해 주세요.');
      else setDraft({ category: post.category, title: post.title, body: post.body, secret: post.secret });
      setLoading(false);
    }, () => {
      if (!controller.signal.aborted) { setError('글을 불러오지 못했습니다.'); setLoading(false); }
    });
    return () => controller.abort();
  }, [postId]);

  if (!signedIn || tenant) {
    return (
      <div className="py-12 text-center">
        <p className="text-sm text-slate-700">{tenant ? '세입자 계정은 게시판에 글을 쓸 수 없습니다. 집 관련 문의는 세입자 포털에서 임대인에게 보내 주세요.' : '글을 쓰려면 로그인해 주세요.'}</p>
        <div className="mt-4 flex justify-center gap-2">
          <a href="/qna" className={linkButton}>글 목록</a>
          {!tenant && <a href={portalPaths.landlord} className={primaryLink}>로그인</a>}
        </div>
      </div>
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const invalid = validateBoardDraft(draft);
    if (invalid) { setError(invalid); return; }
    setBusy(true);
    setError('');
    try {
      if (postId) {
        await updateBoardPost(postId, draft);
        navigate(`/qna?id=${postId}`);
      } else {
        navigate(`/qna?id=${await createBoardPost(draft)}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '글을 올리지 못했습니다.');
      setBusy(false);
    }
  }

  return (
    <>
      <a href={postId ? `/qna?id=${postId}` : '/qna'} className={linkButton}><ArrowLeft size={16} aria-hidden="true" /> {postId ? '글로 돌아가기' : '글 목록'}</a>
      <form onSubmit={submit} data-tone="sky" className="tinted-card mt-5 space-y-4 rounded-2xl px-5 py-6 sm:px-8">
        <h2 className="text-xl font-bold text-[#10233a]">{postId ? '글 고치기' : '글쓰기'}</h2>
        {loading ? <p role="status" className="text-sm text-slate-600">글을 불러오는 중입니다.</p> : <>
          <Field label="분류" required>
            <Select value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value as BoardDraft['category'] })}>
              {boardCategories.map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}
            </Select>
          </Field>
          <Field label="제목" required>
            <Input value={draft.title} maxLength={BOARD_LIMITS.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })}
              placeholder="예: 관리비 고지서를 휴대폰으로 보내는 방법" />
          </Field>
          <Field label="내용" required>
            <Textarea rows={10} value={draft.body} maxLength={BOARD_LIMITS.body} onChange={(event) => setDraft({ ...draft, body: event.target.value })}
              hint="오류라면 어느 화면에서 무엇을 눌렀을 때 생겼는지 적어 주시면 빨리 해결할 수 있습니다." />
          </Field>
          <label className="flex items-start gap-2.5 rounded-xl bg-white/70 px-3.5 py-3 text-sm">
            <input type="checkbox" checked={draft.secret} onChange={(event) => setDraft({ ...draft, secret: event.target.checked })} className="mt-0.5 h-4 w-4" />
            <span><b className="inline-flex items-center gap-1"><Lock size={13} aria-hidden="true" /> 비밀글로 쓰기</b>
              <span className="block text-slate-600">글쓴이와 운영자만 볼 수 있습니다. 계좌·연락처·결제 내용이 있으면 꼭 체크해 주세요.</span></span>
          </label>
          <p className="text-xs text-slate-500">게시판에는 이름 첫 글자만 보입니다(예: 김**). 운영 정책에 맞지 않는 글은 운영자가 숨길 수 있습니다.</p>
        </>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy || loading}>{busy ? '올리는 중…' : postId ? '고친 내용 저장' : '글 올리기'}</Button>
        </div>
      </form>
    </>
  );
}
