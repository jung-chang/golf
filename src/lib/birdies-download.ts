const ACCOUNT_API = 'https://18birdies.com/usercentral/api/user';

/** Runs the same two requests as the 18Birdies account download page. */
export async function downloadBirdiesArchive(email: string, password: string, signal: AbortSignal): Promise<unknown> {
  const options: RequestInit = {
    method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
    signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
  };
  const headers = { 'content-type': 'application/json' };
  const login = await fetch(`${ACCOUNT_API}/userLogin`, {
    ...options, headers, body: JSON.stringify({ account: email, password }),
  });
  if (login.status === 429) throw new Error('18Birdies is limiting sign-ins. Try again later.');
  const body: unknown = login.ok ? await login.json().catch(() => null) : null;
  const session = body && typeof body === 'object' ? body as { token?: unknown; result?: unknown } : null;
  if (login.status === 401 || session?.result === 'INVALID_ACCOUNT_OR_PASSWORD') {
    throw new Error('18Birdies did not accept that email and password.');
  }
  if (typeof session?.token !== 'string' || !session.token) {
    throw new Error('Could not sign in to 18Birdies. You can still import an account JSON file.');
  }

  const archive = await fetch(`${ACCOUNT_API}/getMyData`, {
    ...options, headers: { ...headers, Token: session.token }, body: '{}',
  });
  if (!archive.ok) throw new Error('18Birdies could not download your account data. You can still import an account JSON file.');
  return archive.json();
}
