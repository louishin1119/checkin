const express = require('express');
const cookieParser = require('cookie-parser');
const crypto = require('crypto');
const cfg = require('./config');
const db = require('./db');
const roblox = require('./roblox');
const actions = require('./actions');

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ───────────────────────── 템플릿 ─────────────────────────
function layout(title, body) {
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
:root{--bg:#0b0b22;--card:#17173a;--line:#2a2a5a;--txt:#e8e8ff;--sub:#9b9bc8;--ok:#2ecc71;--bad:#e74c3c;--pri:#5865f2}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:radial-gradient(circle at 50% 0,#1a1a4a,var(--bg));color:var(--txt);font-family:-apple-system,"Segoe UI","Noto Sans KR","Malgun Gothic",sans-serif;display:flex;justify-content:center;padding:32px 16px}
.wrap{width:100%;max-width:520px}h1{font-size:22px;margin:0 0 4px}p.sub{color:var(--sub);margin:0 0 20px;font-size:14px}
.step{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 18px;margin-bottom:12px}
.step.done{border-color:#1f6b45}.step.off{opacity:.45}.step h2{font-size:15px;margin:0 0 6px;display:flex;gap:8px;align-items:center}
.num{background:var(--pri);border-radius:50%;width:22px;height:22px;display:inline-flex;align-items:center;justify-content:center;font-size:12px}
.done .num{background:var(--ok)}.step p{margin:4px 0;font-size:14px;color:var(--sub)}
.btn{display:inline-block;margin-top:10px;padding:10px 18px;border:0;border-radius:8px;background:var(--pri);color:#fff;font-size:14px;font-weight:600;text-decoration:none;cursor:pointer}
.btn.ok{background:#1f8f4f}.btn.gray{background:#3a3a6a}.btn.bad{background:#a33}
input[type=text]{width:100%;padding:10px 12px;margin-top:8px;border-radius:8px;border:1px solid var(--line);background:#0f0f2c;color:var(--txt);font-size:15px}
.chip{display:inline-block;padding:3px 10px;border-radius:99px;font-size:13px;margin:3px 4px 0 0;background:#262657;border:1px solid var(--line)}
.err{background:#3a1620;border:1px solid #7a2a3a;border-radius:12px;padding:14px 16px;margin-bottom:12px;font-size:14px}
b{color:#fff}small{color:var(--sub)}
</style></head><body><div class="wrap">${body}</div></body></html>`;
}
const errorPage = (res, msg, code = 400) =>
  res.status(code).send(layout('오류', `<h1>⚠️ 인증할 수 없습니다</h1><p class="sub">${esc(msg)}</p><p class="sub">디스코드로 돌아가 <b>체크인 하기</b> 버튼을 다시 눌러주세요.</p>`));

// ───────────────────────── 서버 ─────────────────────────
function start(client) {
  const app = express();
  app.disable('x-powered-by');
  app.use(cookieParser());
  app.use(express.urlencoded({ extended: false }));
  app.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' });
    next();
  });

  // 토큰 + 쿠키 일치 확인 (링크 도용 / 로그인 CSRF 방지)
  function requireSession(req, res, token) {
    const s = db.getSession(token);
    if (!s) return errorPage(res, '링크가 만료되었거나 이미 사용되었습니다.'), null;
    if (req.cookies.vt !== token) return errorPage(res, '이 링크를 처음 연 브라우저에서만 진행할 수 있습니다. 링크를 다시 열어주세요.'), null;
    return s;
  }
  const setCookie = (res, token) =>
    res.cookie('vt', token, { httpOnly: true, sameSite: 'lax', secure: cfg.secureCookie, maxAge: cfg.sessionMinutes * 60_000 });

  app.get('/', (req, res) => res.send(layout('체크인', '<h1>체크인 인증</h1><p class="sub">디스코드 패널의 체크인 버튼으로 접속해주세요.</p>')));

  // ── 개인정보 처리방침 / 서비스 약관 (Roblox 앱 심사용 공개 페이지) ──
  app.get('/privacy', (req, res) =>
    res.send(
      layout(
        '개인정보 처리방침',
        `<h1>개인정보 처리방침</h1><p class="sub">디스코드 체크인 인증 서비스</p>
        <div class="step"><h2>1. 수집하는 정보</h2>
          <p>디스코드 사용자 ID·표시 이름, 로블록스 사용자 ID·사용자 이름·표시 이름, 로블록스 그룹 가입 여부 및 그룹 역할, 사용자가 입력한 서버 별명, 체크인/체크아웃 시각.</p>
          <p>로블록스에서는 <b>openid, profile</b> 범위만 요청하며 비밀번호나 그 외 개인 정보는 수집하지 않습니다.</p></div>
        <div class="step"><h2>2. 이용 목적</h2>
          <p>디스코드 서버의 체크인 인증(계정 소유 확인, 그룹 가입 확인, 역할 지급 및 별명 설정)에만 사용합니다.</p></div>
        <div class="step"><h2>3. 보관 및 파기</h2>
          <p>정보는 해당 디스코드 서버 운영 기간 동안 보관되며, 삭제를 원하시면 서버 관리자에게 요청해 주세요. 인증 중 발급되는 로그인 토큰은 저장하지 않고 인증 즉시 폐기합니다.</p></div>
        <div class="step"><h2>4. 제3자 제공</h2>
          <p>수집한 정보를 외부에 판매하거나 제공하지 않습니다. 서버 관리자는 운영을 위해 위 정보를 조회할 수 있습니다.</p></div>
        <div class="step"><h2>5. 문의</h2><p>해당 디스코드 서버의 관리자에게 문의해 주세요.</p></div>`,
      ),
    ),
  );
  app.get('/terms', (req, res) =>
    res.send(
      layout(
        '서비스 약관',
        `<h1>서비스 약관</h1><p class="sub">디스코드 체크인 인증 서비스</p>
        <div class="step"><h2>1. 서비스 내용</h2>
          <p>본 서비스는 디스코드 서버의 체크인을 위해 디스코드·로블록스 계정을 확인하고 서버 역할과 별명을 설정합니다.</p></div>
        <div class="step"><h2>2. 이용 조건</h2>
          <p>본인 소유의 디스코드·로블록스 계정으로만 인증해야 하며, 타인의 계정 도용이나 부정 인증 시 체크인이 거부되거나 취소될 수 있습니다.</p></div>
        <div class="step"><h2>3. 면책</h2>
          <p>본 서비스는 있는 그대로 제공되며, 디스코드·로블록스 서비스 장애로 인한 인증 실패에 대해 책임지지 않습니다.</p></div>
        <div class="step"><h2>4. 변경</h2><p>약관은 서비스 운영상 필요 시 변경될 수 있습니다.</p></div>
        <p class="sub"><a style="color:#9b9bff" href="/privacy">개인정보 처리방침</a></p>`,
      ),
    ),
  );

  // ── 메인 인증 페이지 ──
  app.get('/verify/:token', async (req, res) => {
    const token = req.params.token;
    const s = db.getSession(token);
    if (!s) return errorPage(res, '링크가 만료되었거나 이미 사용되었습니다.');
    setCookie(res, token);

    const guild = client.guilds.cache.get(s.guild_id);
    const settings = db.getSettings(s.guild_id);
    if (!guild || !settings?.roblox_group_id) return errorPage(res, '서버 설정이 올바르지 않습니다. 관리자에게 문의하세요.');

    const flashErr = req.query.e ? `<div class="err">${esc(req.query.e)}</div>` : '';
    const discordDone = !!s.discord_ok;
    const robloxDone = !!s.roblox_id;

    // 그룹 가입 / 역할 확인
    let group = null;
    let groupRole = null;
    let groupErr = '';
    if (robloxDone) {
      try {
        [group, groupRole] = await Promise.all([roblox.getGroup(settings.roblox_group_id), roblox.getGroupRole(s.roblox_id, settings.roblox_group_id)]);
      } catch (e) {
        groupErr = '로블록스 서버에서 그룹 정보를 가져오지 못했습니다. 잠시 후 새로고침 해주세요.';
      }
    }

    // 지급 예정 역할 미리보기
    const previewIds = groupRole ? actions.rolesForCheckIn(s.guild_id, groupRole.rank) : [];
    const chips = previewIds
      .map((id) => guild.roles.cache.get(id))
      .filter(Boolean)
      .map((r) => `<span class="chip" style="border-color:${r.hexColor === '#000000' ? 'var(--line)' : r.hexColor}">${esc(r.name)}</span>`)
      .join('');

    const step1 = `<div class="step ${discordDone ? 'done' : ''}"><h2><span class="num">${discordDone ? '✓' : '1'}</span>디스코드 계정 확인</h2>
      ${discordDone ? `<p>연결됨: <b>${esc(s.discord_name)}</b></p>` : `<p>체크인을 요청한 본인인지 확인합니다.</p><a class="btn" href="/auth/discord">디스코드로 로그인</a>`}</div>`;

    const step2 = `<div class="step ${robloxDone ? 'done' : discordDone ? '' : 'off'}"><h2><span class="num">${robloxDone ? '✓' : '2'}</span>로블록스 계정 인증</h2>
      ${
        robloxDone
          ? `<p>연결됨: <b>${esc(s.roblox_display || s.roblox_name)}</b> (@${esc(s.roblox_name)})</p><a class="btn gray" href="/auth/roblox">다른 계정으로 다시 인증</a>`
          : discordDone
            ? `<p>로블록스 사이트에서 직접 로그인하여 계정을 인증합니다. (소개란 코드 입력 불필요)</p><a class="btn" href="/auth/roblox">로블록스로 인증</a>`
            : `<p>1단계를 먼저 완료해주세요.</p>`
      }</div>`;

    let step3 = `<div class="step off"><h2><span class="num">3</span>그룹 확인 및 별명 설정</h2><p>2단계를 먼저 완료해주세요.</p></div>`;
    if (robloxDone && groupErr) {
      step3 = `<div class="step"><h2><span class="num">3</span>그룹 확인</h2><p>${esc(groupErr)}</p><a class="btn gray" href="/verify/${token}">새로고침</a></div>`;
    } else if (robloxDone && !groupRole) {
      step3 = `<div class="step"><h2><span class="num">3</span>그룹 확인</h2>
        <p style="color:#ff8a8a">❌ <b>${esc(group?.name || '지정된 그룹')}</b> 그룹에 가입되어 있지 않아 인증할 수 없습니다.</p>
        <a class="btn" target="_blank" rel="noopener" href="https://www.roblox.com/groups/${settings.roblox_group_id}">그룹 페이지 열기</a>
        <a class="btn gray" href="/verify/${token}">가입 후 새로고침</a></div>`;
    } else if (robloxDone && groupRole) {
      const defNick = (s.roblox_display || s.roblox_name || '').slice(0, 32);
      step3 = `<div class="step"><h2><span class="num">3</span>그룹 확인 및 별명 설정</h2>
        <p>그룹: <b>${esc(group?.name)}</b> · 내 역할: <b>${esc(groupRole.name)}</b> <small>(랭크 ${groupRole.rank})</small></p>
        <p>인증 후 받게 될 디스코드 역할:</p><div>${chips || '<small>없음</small>'}</div>
        <p style="margin-top:12px">서버에서 사용할 별명 <small>(1~32자)</small></p>
        <form method="post" action="/verify/${token}/complete">
          <input type="text" name="nickname" maxlength="32" required value="${esc(defNick)}">
          <button class="btn ok" type="submit">인증 완료 · 체크인</button>
        </form>
        <p><small>인증을 완료하면 기존 역할은 제거되고 위 역할로 교체됩니다.</small></p></div>`;
    }

    res.send(layout('체크인 인증', `<h1>🌱 체크인 인증</h1><p class="sub">${esc(guild.name)}</p>${flashErr}${step1}${step2}${step3}`));
  });

  // ── Discord OAuth (본인 확인) ──
  const discordRedirect = `${cfg.baseUrl}/auth/discord/callback`;
  app.get('/auth/discord', (req, res) => {
    const token = req.cookies.vt;
    if (!db.getSession(token)) return errorPage(res, '세션이 만료되었습니다.');
    const p = new URLSearchParams({
      client_id: cfg.clientId,
      redirect_uri: discordRedirect,
      response_type: 'code',
      scope: 'identify',
      state: token,
    });
    res.redirect(`https://discord.com/oauth2/authorize?${p}`);
  });
  app.get('/auth/discord/callback', async (req, res) => {
    const { code, state } = req.query;
    const s = requireSession(req, res, state);
    if (!s) return;
    if (!code) return res.redirect(`/verify/${state}?e=${encodeURIComponent('디스코드 로그인이 취소되었습니다.')}`);
    try {
      const tr = await fetch('https://discord.com/api/v10/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          grant_type: 'authorization_code',
          code: String(code),
          redirect_uri: discordRedirect,
        }),
      });
      if (!tr.ok) throw new Error('token ' + tr.status);
      const { access_token } = await tr.json();
      const me = await (await fetch('https://discord.com/api/v10/users/@me', { headers: { Authorization: `Bearer ${access_token}` } })).json();
      if (me.id !== s.discord_id) {
        return res.redirect(`/verify/${state}?e=${encodeURIComponent('체크인을 요청한 디스코드 계정과 다른 계정으로 로그인했습니다.')}`);
      }
      db.updateSession(state, { discord_ok: 1, discord_name: me.global_name || me.username });
      res.redirect(`/verify/${state}`);
    } catch (e) {
      console.error('[web] discord oauth', e.message);
      res.redirect(`/verify/${state}?e=${encodeURIComponent('디스코드 인증 중 오류가 발생했습니다.')}`);
    }
  });

  // ── Roblox OAuth ──
  app.get('/auth/roblox', (req, res) => {
    const token = req.cookies.vt;
    const s = db.getSession(token);
    if (!s || !s.discord_ok) return errorPage(res, '디스코드 확인을 먼저 진행해주세요.');
    res.redirect(roblox.authorizeUrl(token));
  });
  app.get('/auth/roblox/callback', async (req, res) => {
    const { code, state } = req.query;
    const s = requireSession(req, res, state);
    if (!s) return;
    if (!s.discord_ok) return res.redirect(`/verify/${state}`);
    if (!code) return res.redirect(`/verify/${state}?e=${encodeURIComponent('로블록스 인증이 취소되었습니다.')}`);
    try {
      const t = await roblox.exchangeCode(String(code));
      const info = await roblox.userinfo(t.access_token);
      db.updateSession(state, {
        roblox_id: String(info.sub),
        roblox_name: info.preferred_username || info.name,
        roblox_display: info.nickname || info.name,
      });
      res.redirect(`/verify/${state}`);
    } catch (e) {
      console.error('[web] roblox oauth', e.message);
      res.redirect(`/verify/${state}?e=${encodeURIComponent('로블록스 인증 중 오류가 발생했습니다.')}`);
    }
  });

  // ── 인증 완료 (체크인 처리) ──
  app.post('/verify/:token/complete', async (req, res) => {
    const token = req.params.token;
    const s = requireSession(req, res, token);
    if (!s) return;
    const back = (m) => res.redirect(`/verify/${token}?e=${encodeURIComponent(m)}`);
    if (!s.discord_ok || !s.roblox_id) return back('인증 단계를 모두 완료해주세요.');

    const nickname = String(req.body.nickname || '').trim();
    if (nickname.length < 1 || nickname.length > 32) return back('별명은 1~32자여야 합니다.');
    if (/[@#:`]|discord/i.test(nickname)) return back('별명에 사용할 수 없는 문자(@ # : `) 또는 단어가 포함되어 있습니다.');

    const guild = client.guilds.cache.get(s.guild_id);
    const settings = db.getSettings(s.guild_id);
    const member = guild && (await guild.members.fetch(s.discord_id).catch(() => null));
    if (!member) return errorPage(res, '서버에서 유저를 찾을 수 없습니다.');

    // 그룹 가입 재확인 (서버측에서 다시 검증)
    let groupRole;
    try {
      groupRole = await roblox.getGroupRole(s.roblox_id, settings.roblox_group_id);
    } catch {
      return back('로블록스 서버에서 그룹 정보를 가져오지 못했습니다. 잠시 후 다시 시도해주세요.');
    }
    if (!groupRole) return back('로블록스 그룹에 가입되어 있지 않아 인증할 수 없습니다.');

    // 같은 로블록스 계정을 다른 디스코드 계정이 이미 사용 중인지
    const dup = db.findByRoblox(s.guild_id, s.roblox_id).find((u) => u.discord_id !== s.discord_id && u.status === 'checkedin');
    if (dup) return back('이미 다른 디스코드 계정에서 사용 중인 로블록스 계정입니다.');

    const { warnings } = await actions.checkIn(guild, member, {
      nickname,
      roblox: { id: s.roblox_id, name: s.roblox_name, display: s.roblox_display, rank: groupRole.rank, role: groupRole.name },
    });
    db.updateSession(token, { used: 1 });
    await actions.sendLog(
      guild,
      '✅ 체크인',
      `<@${s.discord_id}> (\`${s.discord_id}\`)\n로블록스: **${s.roblox_name}** (\`${s.roblox_id}\`)\n그룹 역할: ${groupRole.name} (랭크 ${groupRole.rank})\n별명: ${nickname}`,
      0x2ecc71,
    );

    res.clearCookie('vt');
    res.send(
      layout(
        '체크인 완료',
        `<h1>✅ 체크인 완료</h1><p class="sub">이제 디스코드로 돌아가셔도 됩니다.</p>
        <div class="step done"><p>별명: <b>${esc(nickname)}</b></p><p>로블록스: <b>${esc(s.roblox_name)}</b> · ${esc(groupRole.name)}</p>
        ${warnings.length ? `<p style="color:#ffcf6e">${warnings.map((w) => '⚠️ ' + esc(w)).join('<br>')}</p>` : ''}</div>`,
      ),
    );
  });

  app.listen(cfg.port, () => console.log(`[웹] ${cfg.baseUrl} (포트 ${cfg.port}) 실행 중`));
}

module.exports = { start };
