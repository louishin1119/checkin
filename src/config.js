require('dotenv').config();

function need(key) {
  const v = process.env[key];
  if (!v) {
    console.error(`[설정 오류] 환경변수 ${key} 가 비어 있습니다. .env 파일을 확인하세요.`);
    process.exit(1);
  }
  return v;
}

const baseUrl = need('BASE_URL').replace(/\/+$/, '');

module.exports = {
  token: need('DISCORD_TOKEN'),
  clientId: need('DISCORD_CLIENT_ID'),
  clientSecret: need('DISCORD_CLIENT_SECRET'),
  guildId: process.env.GUILD_ID || null,
  robloxClientId: need('ROBLOX_CLIENT_ID'),
  robloxClientSecret: need('ROBLOX_CLIENT_SECRET'),
  baseUrl,
  secureCookie: baseUrl.startsWith('https://'),
  port: Number(process.env.PORT || 3000),
  minAccountAgeDays: Number(process.env.MIN_ACCOUNT_AGE_DAYS || 90),
  sessionMinutes: 15,
};
