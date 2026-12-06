const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfg = require('./config');

const dir = path.join(__dirname, '..', 'data');
fs.mkdirSync(dir, { recursive: true });
const db = new Database(path.join(dir, 'bot.db'));
db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS guild_settings (
  guild_id TEXT PRIMARY KEY,
  panel_channel_id TEXT,
  panel_message_id TEXT,
  roblox_group_id INTEGER,
  default_role_id TEXT,
  checkin_role_id TEXT,
  log_channel_id TEXT
);
CREATE TABLE IF NOT EXISTS rank_roles (
  guild_id TEXT,
  rank INTEGER,
  role_id TEXT,
  PRIMARY KEY (guild_id, rank)
);
CREATE TABLE IF NOT EXISTS users (
  guild_id TEXT,
  discord_id TEXT,
  status TEXT DEFAULT 'none',          -- none | checkedin | checkedout
  nickname TEXT,
  prev_nickname TEXT,
  roblox_id TEXT,
  roblox_name TEXT,
  roblox_display TEXT,
  roblox_rank INTEGER,
  roblox_role TEXT,
  checked_in_at INTEGER,
  checked_out_at INTEGER,
  PRIMARY KEY (guild_id, discord_id)
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  guild_id TEXT,
  discord_id TEXT,
  expires_at INTEGER,
  used INTEGER DEFAULT 0,
  discord_ok INTEGER DEFAULT 0,
  discord_name TEXT,
  roblox_id TEXT,
  roblox_name TEXT,
  roblox_display TEXT
);
`);

function upsert(table, keys, data) {
  const cols = Object.keys(data);
  const updates = cols.filter((c) => !keys.includes(c));
  const sql =
    `INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map((c) => '@' + c).join(',')}) ` +
    (updates.length
      ? `ON CONFLICT(${keys.join(',')}) DO UPDATE SET ${updates.map((c) => `${c}=@${c}`).join(',')}`
      : `ON CONFLICT(${keys.join(',')}) DO NOTHING`);
  db.prepare(sql).run(data);
}

// ── 서버 설정 ──
const getSettings = (guildId) =>
  db.prepare('SELECT * FROM guild_settings WHERE guild_id = ?').get(guildId) || null;
const setSettings = (guildId, fields) => upsert('guild_settings', ['guild_id'], { guild_id: guildId, ...fields });

// ── 랭크 → 역할 매핑 ──
const getRankRoles = (guildId) =>
  db.prepare('SELECT rank, role_id FROM rank_roles WHERE guild_id = ?').all(guildId);
const setRankRole = (guildId, rank, roleId) =>
  upsert('rank_roles', ['guild_id', 'rank'], { guild_id: guildId, rank, role_id: roleId });
const delRankRole = (guildId, rank) =>
  db.prepare('DELETE FROM rank_roles WHERE guild_id = ? AND rank = ?').run(guildId, rank);

// ── 유저 ──
const getUser = (guildId, discordId) =>
  db.prepare('SELECT * FROM users WHERE guild_id = ? AND discord_id = ?').get(guildId, discordId) || null;
const saveUser = (guildId, discordId, fields) =>
  upsert('users', ['guild_id', 'discord_id'], { guild_id: guildId, discord_id: discordId, ...fields });
const findByRoblox = (guildId, robloxId) =>
  db.prepare('SELECT * FROM users WHERE guild_id = ? AND roblox_id = ?').all(guildId, String(robloxId));

// ── 웹 인증 세션 ──
function createSession(guildId, discordId) {
  db.prepare('DELETE FROM sessions WHERE guild_id = ? AND discord_id = ?').run(guildId, discordId);
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions (token, guild_id, discord_id, expires_at) VALUES (?,?,?,?)').run(
    token,
    guildId,
    discordId,
    Date.now() + cfg.sessionMinutes * 60 * 1000,
  );
  return token;
}
function getSession(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{48}$/.test(token)) return null;
  const s = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
  if (!s || s.used || s.expires_at < Date.now()) return null;
  return s;
}
function updateSession(token, fields) {
  const cols = Object.keys(fields);
  db.prepare(`UPDATE sessions SET ${cols.map((c) => `${c}=@${c}`).join(',')} WHERE token=@token`).run({
    ...fields,
    token,
  });
}
setInterval(() => db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now() - 3600_000), 600_000).unref();

module.exports = {
  getSettings, setSettings,
  getRankRoles, setRankRole, delRankRole,
  getUser, saveUser, findByRoblox,
  createSession, getSession, updateSession,
};
