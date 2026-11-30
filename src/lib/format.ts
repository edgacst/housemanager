export function formatKRW(amount: number): string {
  return amount.toLocaleString('ko-KR') + '원';
}

export function formatKRWShort(amount: number): string {
  if (amount >= 100000000) {
    const eok = amount / 100000000;
    return `${Number(eok.toFixed(1)).toLocaleString('ko-KR')}억원`;
  }
  if (amount >= 10000) {
    const man = Math.round(amount / 10000);
    return `${man.toLocaleString('ko-KR')}만원`;
  }
  return formatKRW(amount);
}

export function formatDate(dateStr: string): string {
  if (!dateStr) return '-';
  const [y, m, d] = dateStr.split('-');
  return `${y}.${m}.${d}`;
}

export function formatBuildingRoom(buildingName: string | undefined, roomNumber?: string): string {
  const building = buildingName || '건물 정보 없음';
  if (!roomNumber) return building;
  return `${building} · ${roomNumber}${roomNumber.endsWith('호') ? '' : '호'}`;
}

const seoulDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function todayISO(now = new Date()): string {
  return seoulDate.format(now);
}

export function nextYM(ym: string): string {
  const [year, month] = ym.split('-');
  if (month === '12') return `${String(Number(year) + 1).padStart(4, '0')}-01`;
  return `${year}-${String(Number(month) + 1).padStart(2, '0')}`;
}

export function previousYM(ym: string): string {
  const [year, month] = ym.split('-');
  if (month === '01') return `${String(Number(year) - 1).padStart(4, '0')}-12`;
  return `${year}-${String(Number(month) - 1).padStart(2, '0')}`;
}

export function daysUntil(dateStr: string, today = todayISO()): number {
  return (Date.parse(dateStr) - Date.parse(today)) / 86400000;
}

export function formatPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 11) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  return phone;
}
