import { useEffect, useRef, useState } from 'react';
import { BadgeCheck, Send } from 'lucide-react';
import { Button, Field, Input, Select } from '@/components/forms';
import { applyPreset, detectPreset, headerKey, loadPresets, savePreset, type CellValue, type ImportKind, type ImportPreset } from '@/lib/importExcel';
import { fetchPublishedPresets, requestPreset } from '@/lib/importPresets';

/**
 * 가져오기 양식 도구 (건물·계약 / 수납 공통)
 * - 파일을 올리면 공식 양식·내 양식과 열 제목을 비교해 맞는 양식을 자동으로 적용한다
 * - 저장한 양식을 골라 적용하거나, 지금 짝짓기를 내 양식으로 저장한다
 * - 지금 짝짓기를 공식 양식으로 등록해 달라고 요청한다 (열 제목과 짝짓기만 보낸다)
 */
export function PresetTools<K extends string>({ kind, headers, mapping, onApply }: {
  kind: ImportKind; headers: CellValue[]; mapping: (K | '')[]; onApply: (mapping: (K | '')[]) => void;
}) {
  const [official, setOfficial] = useState<ImportPreset[]>([]);
  const [mine, setMine] = useState<ImportPreset[]>(() => loadPresets(kind));
  const [recognized, setRecognized] = useState<string>('');
  const [name, setName] = useState('');
  const [asking, setAsking] = useState(false);
  const [source, setSource] = useState('');
  const [requestName, setRequestName] = useState('');
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const lastSignature = useRef('');
  const onApplyRef = useRef(onApply);
  onApplyRef.current = onApply;

  useEffect(() => {
    let active = true;
    fetchPublishedPresets(kind).then((list) => { if (active) setOfficial(list); });
    return () => { active = false; };
  }, [kind]);

  // 새 파일(열 제목이 바뀜)이 들어오면 한 번만 자동 인식한다.
  const signature = headers.map(headerKey).join('|');
  useEffect(() => {
    if (!signature || signature === lastSignature.current) return;
    const all = [...official, ...mine];
    const found = detectPreset(headers, all);
    if (!found && !official.length) return; // 공식 양식을 아직 못 불러왔으면 다음에 다시 본다
    lastSignature.current = signature;
    if (found) {
      onApplyRef.current(applyPreset<K>(found.preset, headers));
      setRecognized(`${found.preset.source ? `${found.preset.source} · ` : ''}${found.preset.name}`);
    } else setRecognized('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, official, mine]);

  function apply(value: string) {
    const [group, index] = value.split(':');
    const preset = (group === 'o' ? official : mine)[Number(index)];
    if (!preset) return;
    onApply(applyPreset<K>(preset, headers));
    setRecognized(`${preset.source ? `${preset.source} · ` : ''}${preset.name}`);
  }

  async function sendRequest() {
    setMessage(null);
    try {
      await requestPreset(kind, requestName || name || '새 양식', source, headers, mapping as string[]);
      setMessage({ text: '요청을 보냈습니다. 운영자가 확인한 뒤 공식 양식으로 공개하면 같은 양식을 올리는 모든 사용자가 자동으로 쓸 수 있습니다.', error: false });
      setAsking(false);
    } catch (error) { setMessage({ text: error instanceof Error ? error.message : '요청을 보내지 못했습니다.', error: true }); }
  }

  return (
    <div className="space-y-2">
      {recognized && (
        <p className="flex items-center gap-2 rounded-lg bg-emerald-50 p-2 text-sm text-emerald-900">
          <BadgeCheck size={17} aria-hidden="true" /> <span>올린 파일을 <strong>{recognized}</strong>(으)로 알아보고 자동으로 짝지었습니다. 틀린 곳이 있으면 아래에서 고치세요.</span>
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        {(official.length > 0 || mine.length > 0) && (
          <div className="w-64">
            <Field label="양식 적용"><Select value="" onChange={(event) => apply(event.target.value)}>
              <option value="">양식을 고르세요</option>
              {official.length > 0 && <optgroup label="공식 양식">{official.map((preset, index) => <option key={preset.id ?? preset.name} value={`o:${index}`}>{preset.source ? `${preset.source} · ` : ''}{preset.name}</option>)}</optgroup>}
              {mine.length > 0 && <optgroup label="내가 저장한 양식">{mine.map((preset, index) => <option key={preset.name} value={`m:${index}`}>{preset.name}</option>)}</optgroup>}
            </Select></Field>
          </div>
        )}
        <div className="w-52"><Field label="내 양식으로 저장"><Input value={name} maxLength={30} placeholder="예: 홈버튼 양식" onChange={(event) => setName(event.target.value)}
          hint="이 브라우저에 저장합니다" /></Field></div>
        <Button type="button" variant="secondary" disabled={!name.trim()} onClick={() => { setMine(savePreset(name.trim(), headers, mapping as string[], kind)); setMessage({ text: `"${name.trim()}" 양식을 저장했습니다.`, error: false }); setName(''); }}>저장</Button>
        <Button type="button" variant="ghost" onClick={() => { setAsking((value) => !value); setRequestName(name); }}><Send size={15} aria-hidden="true" /> 공식 양식으로 등록 요청</Button>
      </div>
      {asking && (
        <div className="flex flex-wrap items-end gap-3 rounded-xl bg-gray-50 p-3">
          <div className="w-44"><Field label="쓰던 서비스 이름"><Input value={source} maxLength={40} placeholder="예: 홈버튼" onChange={(event) => setSource(event.target.value)} /></Field></div>
          <div className="w-56"><Field label="양식 이름"><Input value={requestName} maxLength={60} placeholder="예: 임대 현황 내보내기" onChange={(event) => setRequestName(event.target.value)} /></Field></div>
          <Button type="button" disabled={!source.trim() && !requestName.trim()} onClick={() => void sendRequest()}>요청 보내기</Button>
          <p className="w-full text-xs text-gray-500">열 제목과 지금 짝지은 항목만 보냅니다. 세입자 이름·금액 같은 자료 내용은 보내지 않습니다.</p>
        </div>
      )}
      {message && <p role={message.error ? 'alert' : 'status'} className={`text-sm ${message.error ? 'text-red-700' : 'text-green-700'}`}>{message.text}</p>}
    </div>
  );
}
