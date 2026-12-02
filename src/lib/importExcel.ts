/**
 * 다른 서비스에서 내려받은 엑셀·CSV를 읽어 하우스매니저 항목으로 바꾼다.
 * 1) 파일 읽기 → 2) 제목 줄 찾기 → 3) 열 자동 짝짓기(같은 뜻의 여러 이름) → 4) 값 정리(금액·날짜·전화…) → 5) 검사
 * 파일은 브라우저 안에서만 읽고, 검사를 통과한 줄만 서버로 보낸다.
 */
import type { BuildingType, Contract, Unit, UnitUsage, Building } from '@/lib/types';

export type FieldKey =
  | 'building' | 'address' | 'building_type' | 'room' | 'floor' | 'exclusive_area' | 'rooms' | 'bathrooms' | 'usage'
  | 'tenant_name' | 'tenant_phone' | 'tenant_email' | 'deposit' | 'monthly_rent' | 'maintenance_fee'
  | 'start_date' | 'end_date' | 'payment_day' | 'vat_type' | 'memo';

export interface FieldDef { key: FieldKey; label: string; group: '건물·호실' | '계약'; synonyms: string[]; hint?: string }

/** 같은 뜻으로 쓰이는 이름들. 공백·기호를 뺀 소문자로 비교하고, 포함 관계도 본다. */
export const IMPORT_FIELDS: FieldDef[] = [
  { key: 'building', label: '건물 이름', group: '건물·호실', synonyms: ['건물명', '건물', '건물이름', '단지명', '빌딩명', '물건명', '현장명', '주택명', 'building'] },
  { key: 'address', label: '주소', group: '건물·호실', synonyms: ['주소', '소재지', '건물주소', '도로명주소', '지번주소', 'address'] },
  { key: 'building_type', label: '건물 유형', group: '건물·호실', synonyms: ['건물유형', '건물종류', '주택유형', '건물구분', '유형', '구분', '용도구분', '주택종류'] },
  { key: 'room', label: '호실', group: '건물·호실', synonyms: ['호실', '호수', '호', '방번호', '동호수', '호실명', '세대', 'room', 'unit'] },
  { key: 'floor', label: '층', group: '건물·호실', synonyms: ['층', '층수', '해당층', 'floor'] },
  { key: 'exclusive_area', label: '전용면적', group: '건물·호실', synonyms: ['전용면적', '면적', '전용', '평수', '실면적', 'area'], hint: '제목에 "평"이 있으면 ㎡로 바꿉니다' },
  { key: 'rooms', label: '방 수', group: '건물·호실', synonyms: ['방수', '방개수', '방', '룸수'] },
  { key: 'bathrooms', label: '화장실 수', group: '건물·호실', synonyms: ['화장실', '욕실', '화장실수', '욕실수'] },
  { key: 'usage', label: '용도', group: '건물·호실', synonyms: ['용도', '호실용도', '사용용도'] },
  { key: 'tenant_name', label: '세입자 이름', group: '계약', synonyms: ['임차인', '세입자', '임차인명', '세입자명', '계약자', '입주자', '성명', '이름', '상호', 'tenant', 'name'] },
  { key: 'tenant_phone', label: '연락처', group: '계약', synonyms: ['연락처', '전화번호', '휴대폰', '핸드폰', '휴대전화', '전화', '임차인연락처', 'phone', 'mobile'] },
  { key: 'tenant_email', label: '이메일', group: '계약', synonyms: ['이메일', '메일', 'email', 'e-mail'] },
  { key: 'deposit', label: '보증금', group: '계약', synonyms: ['보증금', '임대보증금', '계약금', '보증금액', 'deposit'] },
  { key: 'monthly_rent', label: '월세', group: '계약', synonyms: ['월세', '월차임', '차임', '임대료', '월임대료', '월세금액', 'rent'] },
  { key: 'maintenance_fee', label: '관리비', group: '계약', synonyms: ['관리비', '월관리비', '관리비금액'] },
  { key: 'start_date', label: '계약 시작일', group: '계약', synonyms: ['계약시작일', '시작일', '계약일', '입주일', '계약기간시작', '임대시작일', '계약개시일', 'start'] },
  { key: 'end_date', label: '계약 종료일', group: '계약', synonyms: ['계약종료일', '종료일', '만기일', '만료일', '계약만료일', '계약기간종료', '임대종료일', '퇴실예정일', 'end'] },
  { key: 'payment_day', label: '납부일', group: '계약', synonyms: ['납부일', '월세납부일', '결제일', '입금일', '납입일', '지급일', '약정일'] },
  { key: 'vat_type', label: '부가세', group: '계약', synonyms: ['부가세', '과세구분', '과세여부', '부가가치세'] },
  { key: 'memo', label: '메모', group: '계약', synonyms: ['메모', '비고', '특이사항', '참고', 'memo', 'note'] },
];

export type CellValue = string | number | boolean | Date | null;
export interface SheetRows { name: string; rows: CellValue[][] }

/* ───────── 파일 읽기 ───────── */

/** CSV를 줄·칸으로 나눈다 (큰따옴표 안의 쉼표·줄 바꿈 처리). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += char;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((line) => line.some((value) => value.trim() !== ''));
}

/** 한글 CSV는 엑셀이 EUC-KR로 저장하는 경우가 많아, UTF-8로 깨지면 EUC-KR로 다시 읽는다. */
export function decodeCsv(buffer: ArrayBuffer) {
  const utf8 = new TextDecoder('utf-8').decode(buffer).replace(/^\uFEFF/, '');
  if (!utf8.includes('\uFFFD')) return utf8;
  try { return new TextDecoder('euc-kr').decode(buffer); } catch { return utf8; }
}

export async function readImportFile(file: File): Promise<SheetRows[]> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.csv')) return [{ name: 'CSV', rows: parseCsv(decodeCsv(await file.arrayBuffer())) }];
  if (name.endsWith('.xls')) throw new Error('예전 엑셀 형식(.xls)은 읽을 수 없습니다. 엑셀에서 "다른 이름으로 저장 → Excel 통합 문서(.xlsx)"로 바꿔 주세요.');
  if (!name.endsWith('.xlsx')) throw new Error('엑셀(.xlsx) 또는 CSV 파일을 골라 주세요.');
  const { default: readExcelFile } = await import('read-excel-file/browser');
  const sheets = await readExcelFile(file) as { sheet: string; data: CellValue[][] }[];
  return sheets.map((sheet) => ({ name: sheet.sheet, rows: sheet.data.filter((line) => line.some((value) => value !== null && String(value).trim() !== '')) }));
}

/* ───────── 제목 줄 찾기와 열 짝짓기 ───────── */

const squash = (text: unknown) => String(text ?? '').toLowerCase().replace(/[\s()[\]{}·.,:/_\-*※#]/g, '');

function fieldScore(header: string, field: { synonyms: string[] }) {
  const value = squash(header);
  if (!value) return 0;
  let best = 0;
  for (const synonym of field.synonyms.map(squash)) {
    if (value === synonym) best = Math.max(best, 100);
    else if (synonym.length >= 2 && value.includes(synonym)) best = Math.max(best, 60 + synonym.length);
  }
  return best;
}

/** 위쪽 15줄 중에서 아는 항목 이름이 가장 많은 줄을 제목 줄로 본다. */
export function findHeaderRow(rows: CellValue[][], fields: { synonyms: string[] }[] = IMPORT_FIELDS) {
  let bestIndex = 0;
  let bestCount = 0;
  rows.slice(0, 15).forEach((row, index) => {
    const count = row.filter((cell) => typeof cell === 'string' && fields.some((field) => fieldScore(cell, field) >= 60)).length;
    if (count > bestCount) { bestCount = count; bestIndex = index; }
  });
  return bestIndex;
}

export type ColumnMapping = (FieldKey | '')[];

/** 열마다 가장 잘 맞는 항목을 고른다. 한 항목은 한 열에만 짝짓는다(점수가 높은 열 우선). */
export function autoMap(headers: CellValue[]): ColumnMapping {
  return autoMapWith(headers, IMPORT_FIELDS) as ColumnMapping;
}

/** 열마다 가장 잘 맞는 항목 (항목 목록을 받는 일반형) */
export function autoMapWith<K extends string>(headers: CellValue[], fields: { key: K; synonyms: string[] }[]): (K | '')[] {
  const candidates: { column: number; key: K; score: number }[] = [];
  headers.forEach((header, column) => {
    for (const field of fields) {
      const score = fieldScore(String(header ?? ''), field);
      if (score >= 60) candidates.push({ column, key: field.key, score });
    }
  });
  candidates.sort((a, b) => b.score - a.score);
  const mapping: (K | '')[] = headers.map(() => '');
  const used = new Set<K>();
  for (const { column, key } of candidates) {
    if (mapping[column] || used.has(key)) continue;
    mapping[column] = key;
    used.add(key);
  }
  return mapping;
}

/* ───────── 값 정리 ───────── */

const text = (value: CellValue) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? '').trim());

/** "1억 2천만", "1,000만원", "50만", "500,000", 500000 → 원. 제목에 "만원"이 있으면 숫자에 1만을 곱한다. */
export function parseMoney(value: CellValue, header = ''): number | null {
  if (value === null || value === '') return null;
  const inManwon = /만\s*원/.test(header) && !/천\s*원/.test(header);
  if (typeof value === 'number') return Math.round(inManwon ? value * 10_000 : value);
  const raw = String(value).replace(/[,\s원₩]/g, '');
  if (!raw || raw === '-') return null;
  if (/^\d+(\.\d+)?$/.test(raw)) return Math.round(Number(raw) * (inManwon ? 10_000 : 1));
  // "1억2천만" → 1억 + 2천만, "1,000만" → 1000만. 억 뒤의 "2천"·"5백"은 관례대로 2천만·5백만으로 본다.
  const units: Record<string, number> = { 억: 1e8, 천만: 1e7, 백만: 1e6, 만: 1e4, 천: 1e3, 백: 1e2, '': 1 };
  const tokens = [...raw.matchAll(/(\d+(?:\.\d+)?)(억|천만|백만|만|천|백)?/g)];
  if (!tokens.length || tokens.map((token) => token[0]).join('') !== raw) return null;
  const hasEok = tokens.some((token) => token[2] === '억');
  return Math.round(tokens.reduce((total, [, number, unit = '']) => {
    const multiplier = hasEok && (unit === '천' || unit === '백') ? units[unit] * 1e4 : units[unit];
    return total + Number(number) * multiplier;
  }, 0));
}

const pad = (value: number) => String(value).padStart(2, '0');
function isoDate(year: number, month: number, day: number) {
  if (year < 100) year += year >= 70 ? 1900 : 2000;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** 날짜 칸, 엑셀 날짜 숫자, "2024.3.1", "24-03-01", "20240301", "2024년 3월 1일" → YYYY-MM-DD */
export function parseDate(value: CellValue): string | null {
  if (value === null || value === '') return null;
  if (value instanceof Date) return isoDate(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
  if (typeof value === 'number') {
    if (value > 19000000 && value < 21000000) return parseDate(String(value));
    if (value < 1 || value > 80000) return null;
    const date = new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86_400_000);
    return isoDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }
  const raw = String(value).trim();
  let match = /^(\d{4})(\d{2})(\d{2})$/.exec(raw);
  if (match) return isoDate(Number(match[1]), Number(match[2]), Number(match[3]));
  match = /^(\d{2,4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*일?\.?$/.exec(raw);
  if (match) return isoDate(Number(match[1]), Number(match[2]), Number(match[3]));
  return null;
}

/** 계약 기간이 "2024.03.01 ~ 2026.02.28" 한 칸에 있으면 나눈다. */
export function parsePeriod(value: CellValue): [string | null, string | null] {
  const parts = text(value).split(/\s*[~∼〜]\s*|\s+-\s+/);
  return parts.length === 2 ? [parseDate(parts[0]), parseDate(parts[1])] : [null, null];
}

export function parsePhone(value: CellValue) {
  const digits = text(value).replace(/[^0-9]/g, '');
  if (/^01\d{8,9}$/.test(digits)) return digits.length === 10 ? `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}` : `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  if (/^10\d{8}$/.test(digits)) return parsePhone(`0${digits}`);
  return text(value).slice(0, 30);
}

/** "매월 5일", "5", "말일", 날짜 → 1~28 */
export function parsePaymentDay(value: CellValue): number | null {
  if (value === null || value === '') return null;
  if (value instanceof Date) return Math.min(value.getUTCDate(), 28);
  const raw = text(value);
  if (/말일|마지막/.test(raw)) return 28;
  const date = parseDate(value);
  if (date && raw.length >= 6) return Math.min(Number(date.slice(8, 10)), 28);
  const match = /(\d{1,2})/.exec(raw);
  if (!match) return null;
  const day = Number(match[1]);
  return day >= 1 && day <= 31 ? Math.min(day, 28) : null;
}

export function parseNumber(value: CellValue): number | null {
  if (value === null || value === '') return null;
  if (typeof value === 'number') return value;
  const match = /-?\d+(\.\d+)?/.exec(text(value).replace(/,/g, ''));
  return match ? Number(match[0]) : null;
}

export function parseArea(value: CellValue, header = ''): number | null {
  const number = parseNumber(value);
  if (number === null) return null;
  const pyeong = /평/.test(header) || /평/.test(text(value));
  return Math.round((pyeong ? number * 3.3058 : number) * 100) / 100;
}

/** 호실: 끝의 "호"를 빼고, "101동 202호"는 "101동 202"로 둔다. 숫자 호수는 앞자리로 층을 짐작한다(302 → 3층, B101 → 지하 1층). */
export function parseRoom(value: CellValue) {
  const room = text(value).replace(/\s*호$/, '').trim();
  const basement = /^(?:B|b|지하)\s*(\d)/.exec(room);
  const digits = /(\d{3,4})$/.exec(room);
  const floor = basement ? -Number(basement[1]) : digits ? Number(digits[1].slice(0, -2)) : null;
  return { room, floor };
}

export function parseVat(value: CellValue) {
  const raw = squash(value);
  if (!raw) return null;
  if (/면세|비과세|해당없음|없음|주거/.test(raw)) return 'exempt' as const;
  if (/과세|별도|포함|vat|있음|상가|사업/.test(raw)) return 'taxable' as const;
  return null;
}

export function parseBuildingType(value: CellValue): BuildingType | null {
  const raw = squash(value);
  if (!raw) return null;
  if (/원룸|고시/.test(raw)) return 'oneroom';
  if (/오피스텔/.test(raw)) return 'officetel';
  if (/다가구|단독/.test(raw)) return 'multiplex';
  if (/다세대|빌라|연립/.test(raw)) return 'rowhouse';
  if (/상가|근린|점포|사무/.test(raw)) return 'commercial';
  if (/아파트/.test(raw)) return 'apartment';
  return 'other';
}

export function parseUsage(value: CellValue): UnitUsage | null {
  const raw = squash(value);
  if (!raw) return null;
  if (/주거|주택|원룸|투룸|쓰리룸|가정/.test(raw)) return 'residential';
  if (/상가|점포|근린|매장|식당/.test(raw)) return 'commercial';
  if (/사무/.test(raw)) return 'office';
  return 'other';
}

/* ───────── 줄 만들기와 검사 ───────── */

export interface ImportRow {
  building: string; address: string; building_type: BuildingType | ''; room: string; floor: number | null;
  exclusive_area: number | null; rooms: number | null; bathrooms: number | null; usage: UnitUsage | '';
  tenant_name: string; tenant_phone: string; tenant_email: string; deposit: number | null; monthly_rent: number | null; maintenance_fee: number | null;
  start_date: string | null; end_date: string | null; payment_day: number | null; vat_type: 'taxable' | 'exempt' | null; memo: string;
}

export interface CheckedRow { line: number; data: ImportRow; errors: string[]; warnings: string[] }

export interface ImportOptions {
  /** 건물 열이 없을 때 모든 줄에 쓸 건물 이름 */
  defaultBuilding: string;
}

export function buildRows(sheet: CellValue[][], headerIndex: number, mapping: ColumnMapping, options: ImportOptions): ImportRow[] {
  const headers = sheet[headerIndex] ?? [];
  const columnOf = (key: FieldKey) => mapping.indexOf(key);
  const cell = (row: CellValue[], key: FieldKey) => { const index = columnOf(key); return index < 0 ? null : row[index] ?? null; };
  const head = (key: FieldKey) => { const index = columnOf(key); return index < 0 ? '' : String(headers[index] ?? ''); };
  return sheet.slice(headerIndex + 1).map((row) => {
    const { room, floor } = parseRoom(cell(row, 'room'));
    let start = parseDate(cell(row, 'start_date'));
    let end = parseDate(cell(row, 'end_date'));
    if (!start && !end) [start, end] = parsePeriod(cell(row, 'start_date') ?? cell(row, 'end_date'));
    const floorCell = parseNumber(cell(row, 'floor'));
    return {
      building: text(cell(row, 'building')) || options.defaultBuilding.trim(),
      address: text(cell(row, 'address')),
      building_type: parseBuildingType(cell(row, 'building_type')) ?? '',
      room, floor: floorCell ?? floor,
      exclusive_area: parseArea(cell(row, 'exclusive_area'), head('exclusive_area')),
      rooms: parseNumber(cell(row, 'rooms')), bathrooms: parseNumber(cell(row, 'bathrooms')),
      usage: parseUsage(cell(row, 'usage')) ?? '',
      tenant_name: text(cell(row, 'tenant_name')).slice(0, 100),
      tenant_phone: cell(row, 'tenant_phone') === null ? '' : parsePhone(cell(row, 'tenant_phone')),
      tenant_email: text(cell(row, 'tenant_email')).toLowerCase(),
      deposit: parseMoney(cell(row, 'deposit'), head('deposit')),
      monthly_rent: parseMoney(cell(row, 'monthly_rent'), head('monthly_rent')),
      maintenance_fee: parseMoney(cell(row, 'maintenance_fee'), head('maintenance_fee')),
      start_date: start, end_date: end,
      payment_day: parsePaymentDay(cell(row, 'payment_day')),
      vat_type: parseVat(cell(row, 'vat_type')),
      memo: text(cell(row, 'memo')).slice(0, 1000),
    };
  });
}

const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }) => a.start <= b.end && b.start <= a.end;

/** 줄마다 오류(가져올 수 없음)와 확인 필요(가져오지만 살펴볼 것)를 표시한다. */
export function checkRows(rows: ImportRow[], headerIndex: number, existing: { buildings: Building[]; units: Unit[]; contracts: Contract[] }): CheckedRow[] {
  const buildingByName = new Map(existing.buildings.map((building) => [building.name.trim().toLowerCase(), building]));
  const unitByKey = new Map(existing.units.map((unit) => [`${unit.building_id}|${unit.room_number}`, unit]));
  const seen = new Map<string, { start: string; end: string; line: number }[]>();
  return rows.map((data, index) => {
    const line = headerIndex + index + 2;
    const errors: string[] = [];
    const warnings: string[] = [];
    if (!data.building) errors.push('건물 이름이 없습니다');
    if (!data.room) errors.push('호실이 없습니다');
    const hasTenant = Boolean(data.tenant_name);
    if (hasTenant) {
      if (!data.start_date) errors.push('계약 시작일을 읽을 수 없습니다');
      if (!data.end_date) errors.push('계약 종료일을 읽을 수 없습니다');
      if (data.start_date && data.end_date && data.end_date <= data.start_date) errors.push('종료일이 시작일보다 빠릅니다');
      if (data.deposit === null && data.monthly_rent === null) warnings.push('보증금·월세가 비어 0원으로 들어갑니다');
      if (data.payment_day === null) warnings.push('납부일이 없어 매월 25일로 들어갑니다');
      if (data.tenant_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.tenant_email)) warnings.push('이메일 형식이 아니라 빼고 들어갑니다');
    } else if (data.deposit || data.monthly_rent || data.start_date) {
      warnings.push('세입자 이름이 없어 호실만 등록합니다');
    }
    if (data.building && data.room && hasTenant && data.start_date && data.end_date && !errors.length) {
      const period = { start: data.start_date, end: data.end_date };
      const key = `${data.building.toLowerCase()}|${data.room}`;
      const inFile = seen.get(key) ?? [];
      const clash = inFile.find((other) => overlaps(other, period));
      if (clash) errors.push(`${clash.line}번째 줄과 같은 호실·같은 기간입니다`);
      inFile.push({ ...period, line });
      seen.set(key, inFile);
      const building = buildingByName.get(data.building.toLowerCase());
      const unit = building ? unitByKey.get(`${building.id}|${data.room}`) : undefined;
      if (unit && existing.contracts.some((contract) => contract.unit_id === unit.id && contract.status === 'active'
        && overlaps({ start: contract.start_date, end: contract.end_date }, period))) {
        errors.push('이미 등록된 같은 호실 계약과 기간이 겹칩니다');
      }
    }
    if (data.end_date && data.end_date < new Date().toISOString().slice(0, 10)) warnings.push('이미 끝난 계약입니다 (지난 계약으로 들어갑니다)');
    return { line, data, errors, warnings };
  });
}

/** 서버로 보낼 모양 (빈 값은 빼서 서버 기본값을 쓴다) */
export function toServerRow(row: ImportRow) {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null && value !== ''));
}

/* ───────── 짝짓기 양식: 내가 저장한 양식(이 브라우저)과 공식 양식(모든 사용자) ───────── */

export type ImportKind = 'portfolio' | 'payments';
/** 양식은 열 제목(비교용으로 정리한 글자) → 항목 이름 */
export interface ImportPreset { id?: string; name: string; source?: string; columns: Record<string, string> }

/** 열 제목을 비교용으로 정리한다 (소문자, 공백·기호 제거). 공식 양식도 이 모양으로 저장한다. */
export const headerKey = (header: unknown) => squash(header);

const presetKey = (kind: ImportKind) => (kind === 'portfolio' ? 'housemanager.import-presets' : 'housemanager.import-presets.payments');

export function loadPresets(kind: ImportKind = 'portfolio'): ImportPreset[] {
  try { return JSON.parse(localStorage.getItem(presetKey(kind)) ?? '[]') as ImportPreset[]; } catch { return []; }
}

export function presetColumns(headers: CellValue[], mapping: string[]) {
  const columns: Record<string, string> = {};
  headers.forEach((header, index) => { const key = mapping[index]; if (key && headerKey(header)) columns[headerKey(header)] = key; });
  return columns;
}

export function savePreset(name: string, headers: CellValue[], mapping: string[], kind: ImportKind = 'portfolio') {
  const presets = [...loadPresets(kind).filter((preset) => preset.name !== name), { name, columns: presetColumns(headers, mapping) }].slice(-20);
  try { localStorage.setItem(presetKey(kind), JSON.stringify(presets)); } catch { /* 저장 공간을 쓸 수 없으면 건너뜀 */ }
  return presets;
}

export function applyPreset<K extends string>(preset: ImportPreset, headers: CellValue[]): (K | '')[] {
  return headers.map((header) => (preset.columns[headerKey(header)] as K | undefined) ?? '');
}

/**
 * 올린 파일의 열 제목이 양식과 얼마나 맞는지: 맞는 열 수 ÷ (양식 열 수와 파일 열 수 중 작은 쪽).
 * 파일이 양식의 일부 열만 쓰더라도 알아보도록 작은 쪽으로 나눈다. 70% 이상이고 3개 이상(양식 열이 그보다 적으면 전부) 맞는 양식 중 가장 잘 맞는 것을 고른다.
 */
export function detectPreset(headers: CellValue[], presets: ImportPreset[]) {
  const present = new Set(headers.map(headerKey).filter(Boolean));
  let best: { preset: ImportPreset; score: number; matched: number } | null = null;
  for (const preset of presets) {
    const keys = Object.keys(preset.columns);
    if (!keys.length) continue;
    const matched = keys.filter((key) => present.has(key)).length;
    const score = matched / Math.min(keys.length, present.size);
    if (matched >= Math.min(3, keys.length) && score >= 0.7 && (!best || score > best.score || (score === best.score && matched > best.matched))) best = { preset, score, matched };
  }
  return best;
}

/* ───────── 2차: 수납 내역 (월별 입금 기록) ───────── */

export type PaymentFieldKey = 'building' | 'room' | 'tenant_name' | 'month' | 'paid_at' | 'amount' | 'memo';
export interface PaymentFieldDef { key: PaymentFieldKey; label: string; synonyms: string[] }

const synonymsOf = (key: FieldKey) => IMPORT_FIELDS.find((field) => field.key === key)?.synonyms ?? [];

export const PAYMENT_FIELDS: PaymentFieldDef[] = [
  { key: 'building', label: '건물 이름', synonyms: synonymsOf('building') },
  { key: 'room', label: '호실', synonyms: synonymsOf('room') },
  { key: 'tenant_name', label: '세입자 이름', synonyms: synonymsOf('tenant_name') },
  { key: 'month', label: '납부 월 (몇 월분)', synonyms: ['납부월', '귀속월', '청구월', '해당월', '월분', '대상월', '부과월', '기준월', '년월', '연월', 'month'] },
  { key: 'paid_at', label: '입금일', synonyms: ['입금일', '입금일자', '납부일자', '수납일', '수납일자', '납입일자', '거래일', '거래일자', '결제일자', '입금날짜'] },
  { key: 'amount', label: '입금액', synonyms: ['입금액', '입금금액', '수납액', '수납금액', '납부액', '납부금액', '납입액', '받은금액', '금액', '입금'] },
  { key: 'memo', label: '메모', synonyms: synonymsOf('memo') },
];

/** "2026-01", "2026.1", "2026년 1월", "26.01", 날짜 칸 → YYYY-MM. "1월"처럼 연도가 없으면 fallbackYear를 쓴다. */
export function parseMonth(value: CellValue, fallbackYear?: number): string | null {
  if (value === null || value === '') return null;
  if (value instanceof Date) return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}`;
  if (typeof value === 'number') {
    if (value >= 190001 && value <= 210012) return parseMonth(String(value));
    const date = parseDate(value);
    return date ? date.slice(0, 7) : null;
  }
  const raw = String(value).trim().replace(/\s*분$/, '');
  let match = /^(\d{4})(\d{2})$/.exec(raw);
  if (match && Number(match[2]) >= 1 && Number(match[2]) <= 12) return `${match[1]}-${match[2]}`;
  match = /^(\d{2,4})\s*[.\-/년]\s*(\d{1,2})\s*월?(?:\s*[.\-/]\s*\d{1,2}\s*일?)?\.?$/.exec(raw);
  if (match) {
    const year = Number(match[1]) < 100 ? 2000 + Number(match[1]) : Number(match[1]);
    const month = Number(match[2]);
    return month >= 1 && month <= 12 ? `${year}-${pad(month)}` : null;
  }
  match = /^(\d{1,2})\s*월$/.exec(raw);
  if (match && fallbackYear && Number(match[1]) >= 1 && Number(match[1]) <= 12) return `${fallbackYear}-${pad(Number(match[1]))}`;
  return null;
}

/** 월별 열 양식: 제목 칸 중 납부 월로 읽히는 열 (예: "2026-01", "1월") */
export function monthColumns(headers: CellValue[], fallbackYear: number) {
  return headers.flatMap((header, column) => {
    const month = typeof header === 'number' && header < 13 ? null : parseMonth(header, fallbackYear);
    return month ? [{ column, month }] : [];
  });
}

export interface PaymentRow { building: string; room: string; tenant_name: string; month: string | null; paid_at: string | null; amount: number | null; memo: string; dateGuessed: boolean }
export interface CheckedPayment { line: number; data: PaymentRow; contractId: string | null; errors: string[]; warnings: string[] }

/** 납부일(1~28)로 그 달의 날짜를 만든다. 오늘보다 늦으면 오늘. */
function dueDateOf(month: string, paymentDay: number, today: string) {
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const date = `${month}-${pad(Math.min(paymentDay, last))}`;
  return date > today ? today : date;
}

/**
 * 표를 입금 줄로 바꾼다.
 * - 한 줄 한 입금: 납부 월·입금일·입금액 열
 * - 월별 열 양식: 월 열마다 입금액. 입금일이 없으므로 계약의 납부일로 넣는다(계약을 찾은 다음).
 */
export function buildPaymentRows(sheet: CellValue[][], headerIndex: number, mapping: (PaymentFieldKey | '')[], options: { defaultBuilding: string; wideYear: number | null }) {
  const headers = sheet[headerIndex] ?? [];
  const columnOf = (key: PaymentFieldKey) => mapping.indexOf(key);
  const cell = (row: CellValue[], key: PaymentFieldKey) => { const index = columnOf(key); return index < 0 ? null : row[index] ?? null; };
  const head = (key: PaymentFieldKey) => { const index = columnOf(key); return index < 0 ? '' : String(headers[index] ?? ''); };
  const wide = options.wideYear ? monthColumns(headers, options.wideYear) : [];
  const out: { line: number; data: PaymentRow }[] = [];
  sheet.slice(headerIndex + 1).forEach((row, index) => {
    const line = headerIndex + index + 2;
    const base = {
      building: text(cell(row, 'building')) || options.defaultBuilding.trim(),
      room: parseRoom(cell(row, 'room')).room,
      tenant_name: text(cell(row, 'tenant_name')),
      memo: text(cell(row, 'memo')).slice(0, 200),
    };
    if (wide.length) {
      for (const { column, month } of wide) {
        const amount = parseMoney(row[column] ?? null, String(headers[column] ?? ''));
        if (amount && amount > 0) out.push({ line, data: { ...base, month, paid_at: null, amount, dateGuessed: true } });
      }
      return;
    }
    const paidAt = parseDate(cell(row, 'paid_at'));
    const month = parseMonth(cell(row, 'month')) ?? (paidAt ? paidAt.slice(0, 7) : null);
    out.push({ line, data: { ...base, month, paid_at: paidAt, amount: parseMoney(cell(row, 'amount'), head('amount')), dateGuessed: !paidAt } });
  });
  return out;
}

/** 줄마다 계약을 찾고 검사한다. 같은 호실에 계약이 여럿이면 그 달을 포함하는 계약, 그래도 여럿이면 세입자 이름으로 고른다. */
export function checkPayments(rows: { line: number; data: PaymentRow }[], existing: { buildings: Building[]; units: Unit[]; contracts: Contract[] }, today: string): CheckedPayment[] {
  const buildingByName = new Map(existing.buildings.map((building) => [building.name.trim().toLowerCase(), building]));
  const unitByKey = new Map(existing.units.map((unit) => [`${unit.building_id}|${unit.room_number}`, unit]));
  return rows.map(({ line, data }) => {
    const errors: string[] = [];
    const warnings: string[] = [];
    let contractId: string | null = null;
    const row = { ...data };
    if (!row.building) errors.push('건물 이름이 없습니다');
    if (!row.room) errors.push('호실이 없습니다');
    if (!row.month) errors.push('납부 월을 읽을 수 없습니다');
    if (!row.amount || row.amount <= 0) errors.push('입금액을 읽을 수 없습니다');
    const building = row.building ? buildingByName.get(row.building.toLowerCase()) : undefined;
    if (row.building && !building) errors.push(`등록되지 않은 건물입니다 (${row.building})`);
    const unit = building && row.room ? unitByKey.get(`${building.id}|${row.room}`) : undefined;
    if (building && row.room && !unit) errors.push(`${row.building}에 ${row.room}호가 없습니다`);
    if (unit && row.month) {
      const month = row.month;
      let candidates = existing.contracts.filter((contract) => contract.unit_id === unit.id && contract.start_date.slice(0, 7) <= month && contract.end_date.slice(0, 7) >= month);
      if (candidates.length > 1 && row.tenant_name) candidates = candidates.filter((contract) => contract.tenant_name.trim() === row.tenant_name.trim());
      if (!candidates.length) errors.push(`${month.replace('-', '년 ')}월에 해당하는 계약이 없습니다`);
      else if (candidates.length > 1) errors.push('같은 달에 계약이 여럿이라 고를 수 없습니다 (세입자 이름 열을 짝지어 주세요)');
      else {
        contractId = candidates[0].id;
        if (row.tenant_name && candidates[0].tenant_name.trim() !== row.tenant_name.trim()) warnings.push(`계약의 세입자(${candidates[0].tenant_name})와 이름이 다릅니다`);
        if (!row.paid_at) row.paid_at = dueDateOf(month, candidates[0].payment_day, today);
      }
    }
    if (row.paid_at && row.paid_at > today) errors.push('입금일이 오늘보다 늦습니다');
    if (row.dateGuessed && row.paid_at && contractId) warnings.push('입금일이 없어 그 달 납부일로 넣습니다');
    return { line, data: row, contractId, errors, warnings };
  });
}
