export function recoveryPayload(input, projectUrl, email) {
  const proof = input.trim();
  if (/^\d{6,10}$/.test(proof)) return { email, token: proof, type: 'recovery' };

  try {
    const link = new URL(proof);
    const project = new URL(projectUrl);
    if (link.origin !== project.origin || link.pathname !== '/auth/v1/verify' ||
        link.username || link.password || link.searchParams.get('type') !== 'recovery') return null;
    const hash = link.searchParams.get('token') ?? link.searchParams.get('token_hash');
    if (!hash || !/^[a-z0-9_-]{16,512}$/i.test(hash)) return null;
    return { token_hash: hash, type: 'recovery' };
  } catch {
    return null;
  }
}
