export async function tenantAccountRequest<T>(action: 'login' | 'issue' | 'reset', body: object, accessToken?: string): Promise<T> {
  const response = await fetch(`/local/v1/tenant-accounts/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.message || '세입자 계정 서비스에 연결하지 못했습니다.');
  return result as T;
}
