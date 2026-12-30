import { getJson, request } from './http.js';

const LOGIN = 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
const SCOPE = 'XboxLive.signin offline_access';
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  signal?.throwIfAborted();
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
});

async function form(url, values, signal) {
  const response = await fetch(url, { method: 'POST', body: new URLSearchParams(values), signal });
  return { ok: response.ok, body: await response.json() };
}
const post = (url, body, signal) => getJson(url, {
  method: 'POST', body: JSON.stringify(body), signal, headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
});

/** Step 1: get the code the player types in at Microsoft's page. */
export async function startSignIn(clientId, signal) {
  const { ok, body } = await form(`${LOGIN}/devicecode`, { client_id: clientId, scope: SCOPE }, signal);
  if (!ok) throw new Error(body.error_description?.split('\r\n')[0] ?? 'Microsoft refused the sign-in request.');
  return { code: body.user_code, url: body.verification_uri, deviceCode: body.device_code, interval: body.interval ?? 5, expires: Date.now() + body.expires_in * 1000 };
}

/** Step 2: wait until the player has approved the sign-in. */
export async function finishSignIn(clientId, start, signal) {
  let { interval } = start;
  while (Date.now() < start.expires) {
    await sleep(interval * 1000, signal);
    const { ok, body } = await form(`${LOGIN}/token`, { client_id: clientId, grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: start.deviceCode }, signal);
    if (ok) return minecraftAccount(clientId, body, signal);
    if (body.error === 'slow_down') interval += 5;
    else if (body.error === 'authorization_declined') throw new Error('The sign-in was declined.');
    else if (body.error !== 'authorization_pending') throw new Error('The sign-in did not complete. Try again.');
  }
  throw new Error('The sign-in code expired. Try again.');
}

export async function refreshAccount(clientId, refreshToken, signal) {
  const { ok, body } = await form(`${LOGIN}/token`, { client_id: clientId, grant_type: 'refresh_token', refresh_token: refreshToken, scope: SCOPE }, signal);
  if (!ok) throw Object.assign(new Error('Your sign-in has expired. Sign in again.'), { expired: true });
  return minecraftAccount(clientId, body, signal);
}

const XSTS_ERRORS = {
  2148916233: 'This Microsoft account has no Xbox profile yet. Create one at xbox.com, then try again.',
  2148916235: 'Xbox Live is not available in this account’s region.',
  2148916238: 'This is a child account. An adult must add it to a Microsoft family first.',
};

async function minecraftAccount(clientId, microsoft, signal) {
  const xbox = await post('https://user.auth.xboxlive.com/user/authenticate', {
    Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: `d=${microsoft.access_token}` },
    RelyingParty: 'http://auth.xboxlive.com', TokenType: 'JWT',
  }, signal);
  const response = await fetch('https://xsts.auth.xboxlive.com/xsts/authorize', {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ Properties: { SandboxId: 'RETAIL', UserTokens: [xbox.Token] }, RelyingParty: 'rp://api.minecraftservices.com/', TokenType: 'JWT' }),
  });
  const xsts = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(XSTS_ERRORS[xsts.XErr] ?? 'Xbox Live refused the sign-in.');
  const { uhs, xid } = xsts.DisplayClaims.xui[0];

  const login = await post('https://api.minecraftservices.com/authentication/login_with_xbox', { identityToken: `XBL3.0 x=${uhs};${xsts.Token}` }, signal)
    .catch((e) => { throw e.status === 403 ? new Error('Minecraft has not approved this launcher’s application ID yet. See README.md.') : e; });
  const headers = { Authorization: `Bearer ${login.access_token}` };
  let profile;
  try {
    profile = await (await request('https://api.minecraftservices.com/minecraft/profile', { headers, signal })).json();
  } catch (e) {
    if (e.status === 404) throw new Error('This account does not own Minecraft: Java Edition, or has no player name yet.');
    throw e;
  }
  return {
    id: profile.id, name: profile.name, xuid: xid ?? '', clientId, token: login.access_token,
    expires: Date.now() + login.expires_in * 1000, refreshToken: microsoft.refresh_token,
  };
}
