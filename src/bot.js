const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  Events,
  PermissionFlagsBits,
  SlashCommandBuilder,
  SnowflakeUtil,
  StringSelectMenuBuilder,
  MessageFlags,
} = require('discord.js');
const cfg = require('./config');
const db = require('./db');
const roblox = require('./roblox');
const actions = require('./actions');

const GREEN = 0x2ecc71;
const EPHEMERAL = MessageFlags.Ephemeral;
const ts = (ms, f = 'F') => `<t:${Math.floor(ms / 1000)}:${f}>`;

// ───────────────────────── 슬래시 명령어 정의 ─────────────────────────
const commandDefs = [
  new SlashCommandBuilder()
    .setName('패널설치')
    .setDescription('지정한 채널에 체크인/체크아웃 패널을 설치합니다. (관리자 전용)')
    .addChannelOption((o) =>
      o.setName('채널').setDescription('패널을 설치할 채널').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true),
    ),

  new SlashCommandBuilder()
    .setName('유저관리')
    .setDescription('유저의 디스코드/로블록스 정보를 확인하고 수동 체크인·체크아웃합니다. (관리자 전용)')
    .addUserOption((o) => o.setName('유저').setDescription('관리할 유저').setRequired(true)),

  new SlashCommandBuilder()
    .setName('로블록스')
    .setDescription('로블록스 연동 설정 (관리자 전용)')
    .addSubcommand((s) =>
      s
        .setName('그룹연동')
        .setDescription('로블록스 그룹과 지급할 역할을 설정합니다.')
        .addIntegerOption((o) => o.setName('그룹id').setDescription('로블록스 그룹 ID (숫자)').setRequired(true))
        .addRoleOption((o) => o.setName('기본역할').setDescription('서버에 처음 들어오면 지급할 역할').setRequired(true))
        .addRoleOption((o) => o.setName('체크인역할').setDescription('인증(체크인) 완료 시 지급할 역할').setRequired(true))
        .addChannelOption((o) =>
          o.setName('로그채널').setDescription('체크인/아웃/탈락 로그를 남길 채널 (선택)').addChannelTypes(ChannelType.GuildText),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('역할매핑')
        .setDescription('로블록스 그룹 랭크별로 추가 지급할 디스코드 역할을 지정합니다. (역할 생략 시 매핑 삭제)')
        .addIntegerOption((o) => o.setName('랭크').setDescription('로블록스 그룹 랭크 번호 (0~255)').setMinValue(0).setMaxValue(255).setRequired(true))
        .addRoleOption((o) => o.setName('역할').setDescription('해당 랭크에 지급할 역할')),
    ),
].map((c) => c.setDefaultMemberPermissions(PermissionFlagsBits.Administrator).setDMPermission(false).toJSON());

// ───────────────────────── 패널 / 관리 UI ─────────────────────────
function panelMessage() {
  const embed = new EmbedBuilder()
    .setColor(GREEN)
    .setTitle('🌱 체크인 안내')
    .setDescription(
      [
        '아래 **[체크인 하기]** 버튼을 눌러',
        '안내되는 웹사이트에서 로블록스 인증을 진행해주세요.',
        '',
        `• 디스코드 계정 생성 ${Math.round(cfg.minAccountAgeDays / 30)}개월 이상`,
        '• 프로필(프로필 사진·배너·표시 이름 등) 설정 필수',
        '• 로블록스 그룹 가입 필수',
        '',
        '퇴장/휴식 시에는 **[체크아웃 하기]** 버튼을 눌러주세요.',
      ].join('\n'),
    );
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('panel:checkin').setLabel('체크인 하기').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('panel:checkout').setLabel('체크아웃 하기').setStyle(ButtonStyle.Danger),
  );
  return { embeds: [embed], components: [row] };
}

async function buildUserPanel(guild, userId, note) {
  const settings = db.getSettings(guild.id);
  const user = await guild.client.users.fetch(userId, { force: true });
  const member = await guild.members.fetch(userId).catch(() => null);
  const rec = db.getUser(guild.id, userId);

  let rbxUser = null;
  let rbxGroup = null;
  if (rec?.roblox_id) {
    rbxUser = await roblox.getUser(rec.roblox_id).catch(() => null);
    if (settings?.roblox_group_id) rbxGroup = await roblox.getGroupRole(rec.roblox_id, settings.roblox_group_id).catch(() => null);
  }

  const created = SnowflakeUtil.timestampFrom(userId);
  const statusText = { checkedin: '✅ 체크인', checkedout: '🚪 체크아웃', none: '➖ 미인증' }[rec?.status || 'none'];

  const embed = new EmbedBuilder()
    .setColor(rec?.status === 'checkedin' ? GREEN : 0x95a5a6)
    .setTitle(`👤 ${user.globalName || user.username} 유저 정보`)
    .setThumbnail(user.displayAvatarURL({ size: 256 }))
    .addFields(
      {
        name: '디스코드',
        value: [
          `멘션: <@${userId}>`,
          `ID: \`${userId}\``,
          `계정 생성: ${ts(created)} (${ts(created, 'R')})`,
          member?.joinedTimestamp ? `서버 입장: ${ts(member.joinedTimestamp)} (${ts(member.joinedTimestamp, 'R')})` : '서버 입장: 서버에 없음',
          `현재 별명: ${member?.nickname || '없음'}`,
          `프로필: 사진 ${user.avatar ? 'O' : 'X'} / 배너 ${user.banner ? 'O' : 'X'} / 표시이름 ${user.globalName ? 'O' : 'X'}`,
        ].join('\n'),
      },
      {
        name: '체크인 상태',
        value: [
          `상태: ${statusText}`,
          `설정 별명: ${rec?.nickname || '-'}`,
          `체크인: ${rec?.checked_in_at ? ts(rec.checked_in_at) : '-'}`,
          `체크아웃: ${rec?.checked_out_at ? ts(rec.checked_out_at) : '-'}`,
        ].join('\n'),
      },
      {
        name: '로블록스',
        value: rec?.roblox_id
          ? [
              `이름: **${rec.roblox_name}** (표시: ${rec.roblox_display || '-'})`,
              `ID: \`${rec.roblox_id}\` · [프로필 보기](https://www.roblox.com/users/${rec.roblox_id}/profile)`,
              rbxUser?.created ? `계정 생성: ${ts(Date.parse(rbxUser.created), 'D')}` : null,
              rbxUser?.isBanned ? '⚠️ 로블록스 밴 계정' : null,
              rbxUser?.description ? `소개: ${rbxUser.description.slice(0, 150)}` : null,
              rbxGroup
                ? `그룹 역할: **${rbxGroup.name}** (랭크 ${rbxGroup.rank})`
                : '⚠️ 현재 설정된 그룹에 가입되어 있지 않음',
            ]
              .filter(Boolean)
              .join('\n')
          : '연동 정보 없음',
      },
      {
        name: `디스코드 역할 (${member ? member.roles.cache.size - 1 : 0})`,
        value: member ? [...member.roles.cache.filter((r) => r.id !== guild.id).values()].map((r) => `<@&${r.id}>`).join(' ').slice(0, 1000) || '없음' : '-',
      },
    );

  const menu = new StringSelectMenuBuilder()
    .setCustomId(`um:${userId}`)
    .setPlaceholder('수동 처리 선택...')
    .setDisabled(!member)
    .addOptions(
      { label: '수동 체크인', value: 'checkin', description: '역할 지급 후 체크인 처리', emoji: '✅' },
      { label: '수동 체크아웃', value: 'checkout', description: '체크인 역할 제거 후 기본 역할 지급', emoji: '🚪' },
    );
  return {
    content: note || '',
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(menu)],
  };
}

// ───────────────────────── 핸들러 ─────────────────────────
const isAdmin = (i) => i.memberPermissions?.has(PermissionFlagsBits.Administrator);

async function onCommand(i) {
  if (!isAdmin(i)) return i.reply({ content: '관리자만 사용할 수 있습니다.', flags: EPHEMERAL });

  if (i.commandName === '패널설치') {
    const channel = i.options.getChannel('채널', true);
    const msg = await channel.send(panelMessage()).catch(() => null);
    if (!msg) return i.reply({ content: `${channel} 에 메시지를 보낼 수 없습니다. 봇 권한을 확인하세요.`, flags: EPHEMERAL });
    db.setSettings(i.guildId, { panel_channel_id: channel.id, panel_message_id: msg.id });
    return i.reply({ content: `✅ ${channel} 에 패널을 설치했습니다.`, flags: EPHEMERAL });
  }

  if (i.commandName === '유저관리') {
    await i.deferReply({ flags: EPHEMERAL });
    const target = i.options.getUser('유저', true);
    return i.editReply(await buildUserPanel(i.guild, target.id));
  }

  if (i.commandName === '로블록스') {
    const sub = i.options.getSubcommand();
    if (sub === '그룹연동') {
      await i.deferReply({ flags: EPHEMERAL });
      const groupId = i.options.getInteger('그룹id', true);
      const defRole = i.options.getRole('기본역할', true);
      const inRole = i.options.getRole('체크인역할', true);
      const logCh = i.options.getChannel('로그채널');
      const group = await roblox.getGroup(groupId).catch(() => null);
      if (!group || group.errors) return i.editReply('❌ 해당 로블록스 그룹을 찾을 수 없습니다. 그룹 ID를 확인하세요.');
      db.setSettings(i.guildId, {
        roblox_group_id: groupId,
        default_role_id: defRole.id,
        checkin_role_id: inRole.id,
        log_channel_id: logCh?.id ?? null,
      });
      const me = i.guild.members.me;
      const tooHigh = [defRole, inRole].filter((r) => r.position >= me.roles.highest.position || r.managed);
      return i.editReply(
        [
          `✅ 로블록스 그룹 **${group.name}** (\`${groupId}\`) 연동 완료`,
          `• 기본 역할: ${defRole}`,
          `• 체크인 역할: ${inRole}`,
          `• 로그 채널: ${logCh ?? '없음'}`,
          tooHigh.length ? `\n⚠️ 봇의 최상위 역할이 ${tooHigh.join(', ')} 보다 낮아 지급이 실패할 수 있습니다. 서버 설정 > 역할에서 봇 역할을 위로 올려주세요.` : '',
        ].join('\n'),
      );
    }
    if (sub === '역할매핑') {
      const rank = i.options.getInteger('랭크', true);
      const role = i.options.getRole('역할');
      if (!role) {
        db.delRankRole(i.guildId, rank);
        return i.reply({ content: `🗑️ 랭크 ${rank} 매핑을 삭제했습니다.`, flags: EPHEMERAL });
      }
      db.setRankRole(i.guildId, rank, role.id);
      return i.reply({ content: `✅ 로블록스 랭크 **${rank}** → ${role} 매핑 완료 (체크인 시 체크인 역할과 함께 지급)`, flags: EPHEMERAL });
    }
  }
}

async function onCheckInButton(i) {
  const s = db.getSettings(i.guildId);
  if (!s?.roblox_group_id || !s.checkin_role_id) {
    return i.reply({ content: '아직 서버 설정이 완료되지 않았습니다. 관리자에게 문의하세요.', flags: EPHEMERAL });
  }
  const rec = db.getUser(i.guildId, i.user.id);
  if (rec?.status === 'checkedin') {
    return i.reply({ content: '이미 체크인 되어 있습니다. 다시 인증하려면 먼저 체크아웃 해주세요.', flags: EPHEMERAL });
  }

  // 1) 계정 생성일 심사
  const created = SnowflakeUtil.timestampFrom(i.user.id);
  const ageDays = (Date.now() - created) / 86_400_000;
  // 2) 프로필 심사 (프로필 사진/배너/표시이름/아바타 장식 중 하나도 없으면 탈락)
  const u = await i.client.users.fetch(i.user.id, { force: true });
  const hasProfile = !!(u.avatar || u.banner || u.globalName || u.avatarDecorationData);

  const reasons = [];
  if (ageDays < cfg.minAccountAgeDays) {
    reasons.push(`디스코드 계정 생성 후 ${cfg.minAccountAgeDays}일 이상 지나야 합니다. (현재 ${Math.floor(ageDays)}일)`);
  }
  if (!hasProfile) reasons.push('프로필이 비어 있습니다. 프로필 사진, 배너, 표시 이름 중 하나 이상을 설정해주세요.');

  if (reasons.length) {
    await actions.sendLog(i.guild, '❌ 가입심사 탈락', `${i.user} (\`${i.user.id}\`)\n${reasons.map((r) => `• ${r}`).join('\n')}`, 0xe74c3c);
    return i.reply({
      embeds: [new EmbedBuilder().setColor(0xe74c3c).setTitle('가입심사 탈락').setDescription(reasons.map((r) => `• ${r}`).join('\n'))],
      flags: EPHEMERAL,
    });
  }

  const token = db.createSession(i.guildId, i.user.id);
  const url = `${cfg.baseUrl}/verify/${token}`;
  return i.reply({
    embeds: [
      new EmbedBuilder()
        .setColor(GREEN)
        .setTitle('✅ 가입심사 통과')
        .setDescription(`아래 버튼을 눌러 웹사이트에서 인증을 진행해주세요.\n링크는 **${cfg.sessionMinutes}분** 동안만 유효하며, 다른 사람에게 공유하지 마세요.`),
    ],
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('인증 페이지로 이동').setStyle(ButtonStyle.Link).setURL(url))],
    flags: EPHEMERAL,
  });
}

async function onCheckOutButton(i) {
  const rec = db.getUser(i.guildId, i.user.id);
  if (rec?.status !== 'checkedin') return i.reply({ content: '현재 체크인 상태가 아닙니다.', flags: EPHEMERAL });
  await i.deferReply({ flags: EPHEMERAL });
  const member = await i.guild.members.fetch(i.user.id);
  const { warnings } = await actions.checkOut(i.guild, member);
  await actions.sendLog(i.guild, '🚪 체크아웃', `${i.user} (\`${i.user.id}\`)`, 0xe67e22);
  return i.editReply(['🚪 체크아웃 되었습니다. 수고하셨습니다!', ...warnings.map((w) => `⚠️ ${w}`)].join('\n'));
}

async function onUserMenu(i) {
  if (!isAdmin(i)) return i.reply({ content: '관리자만 사용할 수 있습니다.', flags: EPHEMERAL });
  const userId = i.customId.split(':')[1];
  const member = await i.guild.members.fetch(userId).catch(() => null);
  if (!member) return i.reply({ content: '해당 유저가 서버에 없습니다.', flags: EPHEMERAL });
  await i.deferUpdate();
  const action = i.values[0];
  let result;
  if (action === 'checkin') {
    const s = db.getSettings(i.guildId);
    if (!s?.checkin_role_id) result = '⚠️ /로블록스 그룹연동 설정이 먼저 필요합니다.';
    else {
      const { warnings } = await actions.checkIn(i.guild, member, {});
      result = ['✅ 수동 체크인 처리했습니다.', ...warnings.map((w) => `⚠️ ${w}`)].join('\n');
      await actions.sendLog(i.guild, '✅ 수동 체크인', `대상: <@${userId}>\n처리자: ${i.user}`, GREEN);
    }
  } else {
    const { warnings } = await actions.checkOut(i.guild, member);
    result = ['🚪 수동 체크아웃 처리했습니다.', ...warnings.map((w) => `⚠️ ${w}`)].join('\n');
    await actions.sendLog(i.guild, '🚪 수동 체크아웃', `대상: <@${userId}>\n처리자: ${i.user}`, 0xe67e22);
  }
  return i.editReply(await buildUserPanel(i.guild, userId, result));
}

function start(client) {
  client.once(Events.ClientReady, async (c) => {
    console.log(`[봇] ${c.user.tag} 로그인 완료`);
    try {
      if (cfg.guildId) await c.application.commands.set(commandDefs, cfg.guildId);
      else await c.application.commands.set(commandDefs);
      console.log('[봇] 슬래시 명령어 등록 완료');
    } catch (e) {
      console.error('[봇] 명령어 등록 실패', e);
    }
  });

  // 처음 들어오면 기본 역할 지급
  client.on(Events.GuildMemberAdd, async (member) => {
    if (member.user.bot) return;
    const s = db.getSettings(member.guild.id);
    if (!s?.default_role_id) return;
    await member.roles.add(s.default_role_id, '신규 입장: 기본 역할').catch((e) => console.error('[기본역할 지급 실패]', e.message));
  });

  client.on(Events.InteractionCreate, async (i) => {
    try {
      if (i.isChatInputCommand()) return await onCommand(i);
      if (i.isButton()) {
        if (i.customId === 'panel:checkin') return await onCheckInButton(i);
        if (i.customId === 'panel:checkout') return await onCheckOutButton(i);
      }
      if (i.isStringSelectMenu() && i.customId.startsWith('um:')) return await onUserMenu(i);
    } catch (e) {
      console.error('[인터랙션 오류]', e);
      const msg = { content: '처리 중 오류가 발생했습니다.', flags: EPHEMERAL };
      if (i.deferred || i.replied) await i.followUp(msg).catch(() => {});
      else await i.reply(msg).catch(() => {});
    }
  });
}

module.exports = { start };
