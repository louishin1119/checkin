const cfg = require('./config');

async function getJson(url, opts = {}) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  return r.json();
}

// 로블록스 유저 공개 정보 (생성일, 소개, 밴 여부 등)
const getUser = (id) => getJson(`https://users.roblox.com/v1/users/${id}`);

// 그룹 정보
const getGroup = (groupId) => getJson(`https://groups.roblox.com/v1/groups/${groupId}`);

// 유저가 해당 그룹에 속해 있으면 { roleId, name, rank } 반환, 아니면 null
async function getGroupRole(userId, groupId) {
  const data = await getJson(`https://groups.roblox.com/v2/users/${userId}/groups/roles`);
  const hit = (data.data || []).find((g) => Number(g.group.id) === Number(groupId));
  if (!hit) return null;
  return { roleId: hit.role.id, name: hit.role.name, rank: hit.role.rank };
}

// ── OAuth 2.0 ──
const redirectUri = `${cfg.baseUrl}/auth/roblox/callback`;

function authorizeUrl(state) {
  const p = new URLSearchParams({
    client_id: cfg.robloxClientId,
    redirect_uri: redirectUri,
    scope: 'openid profile',
    response_type: 'code',
    state,
  });
  return `https://apis.roblox.com/oauth/v1/authorize?${p}`;
}

async function exchangeCode(code) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: cfg.robloxClientId,
    client_secret: cfg.robloxClientSecret,
    redirect_uri: redirectUri,
  });
  return getJson('https://apis.roblox.com/oauth/v1/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
}

// { sub, name, nickname, preferred_username, ... }
const userinfo = (accessToken) =>
  getJson('https://apis.roblox.com/oauth/v1/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

module.exports = { getUser, getGroup, getGroupRole, authorizeUrl, exchangeCode, userinfo };
