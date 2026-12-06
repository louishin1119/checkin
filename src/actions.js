const { PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const db = require('./db');

/** 체크인 시 지급할 역할 ID 목록 (체크인 역할 + 로블록스 랭크 매핑 역할) */
function rolesForCheckIn(guildId, rank) {
  const s = db.getSettings(guildId);
  const ids = [];
  if (s?.checkin_role_id) ids.push(s.checkin_role_id);
  if (rank != null) {
    const mapped = db.getRankRoles(guildId).find((r) => Number(r.rank) === Number(rank));
    if (mapped) ids.push(mapped.role_id);
  }
  return [...new Set(ids)];
}

/**
 * 체크인: 기존 역할 제거 → 새 역할 지급 → 별명 설정 → DB 기록
 * data = { nickname?, roblox?: { id, name, display, rank, role } }
 */
async function checkIn(guild, member, data = {}) {
  const warnings = [];
  const prev = db.getUser(guild.id, member.id);
  const addIds = rolesForCheckIn(guild.id, data.roblox?.rank ?? prev?.roblox_rank);

  // 기존 역할 제거 (everyone / 봇 연동 역할 / 봇보다 높은 역할 / 관리자 권한 역할은 건드리지 않음)
  const removable = member.roles.cache.filter(
    (r) =>
      r.id !== guild.id &&
      !r.managed &&
      r.editable &&
      !r.permissions.has(PermissionFlagsBits.Administrator) &&
      !addIds.includes(r.id),
  );
  try {
    if (removable.size) await member.roles.remove([...removable.keys()], '체크인: 기존 역할 제거');
  } catch (e) {
    warnings.push('기존 역할 제거 실패 (봇 역할 순위를 확인하세요)');
  }
  try {
    const roles = addIds.filter((id) => guild.roles.cache.has(id));
    if (roles.length) await member.roles.add(roles, '체크인: 역할 지급');
  } catch (e) {
    warnings.push('역할 지급 실패 (봇 역할이 지급할 역할보다 위에 있어야 합니다)');
  }

  let prevNick = prev?.status === 'checkedin' ? prev.prev_nickname : member.nickname;
  if (data.nickname) {
    try {
      await member.setNickname(data.nickname, '체크인: 별명 설정');
    } catch (e) {
      warnings.push('별명 변경 실패 (서버 소유자이거나 봇보다 높은 역할일 수 있습니다)');
    }
  }

  const rb = data.roblox;
  db.saveUser(guild.id, member.id, {
    status: 'checkedin',
    nickname: data.nickname ?? prev?.nickname ?? null,
    prev_nickname: prevNick ?? null,
    ...(rb && {
      roblox_id: String(rb.id),
      roblox_name: rb.name,
      roblox_display: rb.display,
      roblox_rank: rb.rank,
      roblox_role: rb.role,
    }),
    checked_in_at: Date.now(),
  });
  return { warnings };
}

/** 체크아웃: 체크인/랭크 역할 제거 → 기본 역할 지급 → 별명 복구 → DB 기록 */
async function checkOut(guild, member) {
  const warnings = [];
  const s = db.getSettings(guild.id);
  const rec = db.getUser(guild.id, member.id);

  const removeIds = [s?.checkin_role_id, ...db.getRankRoles(guild.id).map((r) => r.role_id)].filter(
    (id) => id && member.roles.cache.has(id),
  );
  try {
    if (removeIds.length) await member.roles.remove(removeIds, '체크아웃: 역할 제거');
  } catch (e) {
    warnings.push('역할 제거 실패 (봇 역할 순위를 확인하세요)');
  }
  try {
    if (s?.default_role_id && guild.roles.cache.has(s.default_role_id))
      await member.roles.add(s.default_role_id, '체크아웃: 기본 역할 지급');
  } catch (e) {
    warnings.push('기본 역할 지급 실패');
  }
  try {
    await member.setNickname(rec?.prev_nickname || null, '체크아웃: 별명 복구');
  } catch (e) {
    warnings.push('별명 복구 실패');
  }

  db.saveUser(guild.id, member.id, { status: 'checkedout', checked_out_at: Date.now() });
  return { warnings };
}

/** 로그 채널에 기록 (설정된 경우) */
async function sendLog(guild, title, description, color = 0x95a5a6) {
  const s = db.getSettings(guild.id);
  if (!s?.log_channel_id) return;
  const ch = await guild.channels.fetch(s.log_channel_id).catch(() => null);
  if (!ch?.isTextBased()) return;
  await ch
    .send({ embeds: [new EmbedBuilder().setTitle(title).setDescription(description).setColor(color).setTimestamp()] })
    .catch(() => {});
}

module.exports = { checkIn, checkOut, rolesForCheckIn, sendLog };
