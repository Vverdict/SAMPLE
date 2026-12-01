// STAFF WORK BOARD for scrims (same pick / cancel flow as the tournament
// bot's "Distribute Work").
//
// ONE board message lives in the work channel. It always lists the day's 12
// groups as "1. Group N ... 12. Group M" — the same 12 groups the live panel
// shows that day (day 1: 1. Group 1 ... 12. Group 12, day 2: 1. Group 13 ...
// 12. Group 24, and so on). Staff press "Select work" to take groups and
// "Cancel work" to give them back. First come, first served.
// At 12 AM IST picking locks, and the bot then EDITS the same message to the
// next day's groups (all picks reset) — it never posts a second board.
//
// Setup: /set-work-channel (or env WORK_BOARD_CHANNEL_ID, WORK_BOARD_PING_ROLE_ID,
// WORK_BOARD_STAFF_ROLE_ID). Storage: store.settings.workBoard.
const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, MessageFlags,
} = require('discord.js');
const { getGuildStore, saveGuildStore, listGuildIds } = require('./storage');
const {
  groupDisplayName, lettersForDayBatch, dayLabelForBatch, todayDayNumber,
  elapsedCalendarBatchIndex,
} = require('./group-schedule');
const { canManageServer } = require('./access');

function cfg(store) {
  const s = store.settings || {};
  return {
    channelId: (process.env.WORK_BOARD_CHANNEL_ID || s.workBoardChannelId || '').trim(),
    pingRoleId: (process.env.WORK_BOARD_PING_ROLE_ID || s.workBoardPingRoleId || '').trim(),
    staffRoleId: (process.env.WORK_BOARD_STAFF_ROLE_ID || s.workBoardStaffRoleId || '').trim(),
  };
}

function getBoard(store) {
  return (store.settings && store.settings.workBoard) || null;
}

const syncing = new Set(); // guild ids currently syncing — stops double posts

const isClosed = (board) => todayDayNumber() > board.postedDayNumber;

function buildBoardPayload(board) {
  const closed = isClosed(board);
  const lines = board.tasks.map((t) => {
    if (t.assigneeId) return `**${t.n}.** ${t.title} — 🙋 picked by <@${t.assigneeId}>`;
    return `**${t.n}.** ${t.title} — ${closed ? '🔒 closed' : '🟢 open'}`;
  });
  const open = closed ? 0 : board.tasks.filter((t) => !t.assigneeId).length;
  const embed = new EmbedBuilder()
    .setTitle(closed ? '🔒 Work Board — closed' : `📤 Work Board — ${board.dateLabel}`)
    .setColor(open ? 0x57F287 : 0x5865F2)
    .setDescription(lines.join('\n').slice(0, 4000))
    .setFooter({
      text: closed
        ? 'Picking closed at 12 AM — this work can no longer be picked.'
        : (open ? `${open} group(s) still open — press Select work. First come, first served.` : 'All groups are taken.'),
    });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`wb_pick:${board.batch}`).setLabel('Select work').setEmoji('🙋').setStyle(ButtonStyle.Success).setDisabled(!open),
    new ButtonBuilder().setCustomId(`wb_unpick:${board.batch}`).setLabel('Cancel work').setEmoji('↩️').setStyle(ButtonStyle.Danger).setDisabled(closed),
  );
  return { embeds: [embed], components: [row], allowedMentions: { parse: [] } };
}

async function refreshBoardMessage(guild, board) {
  try {
    const channel = await guild.channels.fetch(board.channelId);
    const message = channel && await channel.messages.fetch(board.messageId);
    if (message) await message.edit(buildBoardPayload(board));
  } catch { /* message gone */ }
}

// Makes sure the work channel shows today's board: posts it the first time,
// and on a new day edits the same message to the next 12 groups.
async function postTodaysBoard(guild) {
  if (syncing.has(guild.id)) return null;
  syncing.add(guild.id);
  try {
    return await syncBoard(guild);
  } finally {
    syncing.delete(guild.id);
  }
}

async function syncBoard(guild) {
  const store = getGuildStore(guild.id);
  const scrim = store.scrim;
  const { channelId, pingRoleId } = cfg(store);
  if (!scrim || !channelId) return null;

  const batch = elapsedCalendarBatchIndex(scrim);
  const letters = lettersForDayBatch(scrim.totalSlots, batch);
  if (!letters.length) return null;

  const channel = await guild.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased()) return null;

  if (!store.settings) store.settings = {};
  const { dateLabel } = dayLabelForBatch(scrim, batch);
  const freshBoard = () => ({
    batch, channelId, messageId: null, postedDayNumber: todayDayNumber(), dateLabel, locked: false,
    tasks: letters.map((letter, i) => ({ n: i + 1, title: groupDisplayName(letter), assigneeId: null })),
  });

  let board = store.settings.workBoard;

  if (board && board.messageId) {
    // Work channel was changed: remove the old board from the old channel.
    if (board.channelId !== channelId) {
      try {
        const oldChannel = await guild.channels.fetch(board.channelId);
        const oldMsg = oldChannel && await oldChannel.messages.fetch(board.messageId).catch(() => null);
        if (oldMsg) await oldMsg.delete().catch(() => {});
      } catch { /* gone */ }
      board = null;
    } else {
      const message = await channel.messages.fetch(board.messageId).catch(() => null);
      if (message) {
        if (board.batch !== batch) {
          // New day: same message, next 12 groups, picks reset.
          const next = freshBoard();
          next.messageId = message.id;
          store.settings.workBoard = next;
          saveGuildStore(guild.id, store);
          await message.edit(buildBoardPayload(next)).catch((err) => console.error('[work-board] edit failed:', err.message));
          return next;
        }
        if (isClosed(board) && !board.locked) {
          board.locked = true;
          saveGuildStore(guild.id, store);
          await refreshBoardMessage(guild, board);
        }
        return board;
      }
      board = null; // message was deleted — post a new one below
    }
  }

  // First post (or the old message is gone).
  const next = freshBoard();
  try {
    const msg = await channel.send({
      content: pingRoleId ? `<@&${pingRoleId}>` : undefined,
      ...buildBoardPayload(next),
      allowedMentions: pingRoleId ? { roles: [pingRoleId] } : { parse: [] },
    });
    next.messageId = msg.id;
    store.settings.workBoard = next;
    saveGuildStore(guild.id, store);
    return next;
  } catch (err) {
    console.error('[work-board] post failed:', err.message);
    return null;
  }
}

function startWorkBoardScheduler(client) {
  const tick = async () => {
    for (const guildId of listGuildIds()) {
      try {
        const guild = client.guilds.cache.get(guildId);
        if (!guild) continue;
        await postTodaysBoard(guild);
      } catch (err) {
        console.error(`[work-board] tick failed for ${guildId}:`, err.message);
      }
    }
  };
  setTimeout(tick, 20 * 1000).unref?.();
  setInterval(tick, 60 * 1000).unref?.();
}

// ------------------------------------------------------------ interactions
function canPick(interaction, store) {
  const { staffRoleId } = cfg(store);
  if (!staffRoleId) return true;
  return interaction.member.roles.cache.has(staffRoleId) || canManageServer(interaction.member);
}

async function handleWorkBoardInteraction(interaction) {
  const [action, batch] = interaction.customId.split(':');
  const store = getGuildStore(interaction.guildId);
  const board = getBoard(store);
  const eph = MessageFlags.Ephemeral;

  if (!board) return interaction.reply({ content: '❌ This work board no longer exists.', flags: eph });
  if (String(board.batch) !== String(batch)) {
    const msg = '🔄 The board has moved on to a new day — use the buttons on the board again.';
    return interaction.isMessageComponent() && interaction.customId.endsWith('_sel')
      ? interaction.update({ content: msg, components: [] })
      : interaction.reply({ content: msg, flags: eph });
  }
  const userId = interaction.user.id;

  if (action === 'wb_pick') {
    if (!canPick(interaction, store)) return interaction.reply({ content: '❌ Only staff can pick work.', flags: eph });
    if (isClosed(board)) return interaction.reply({ content: '🔒 Picking for this work closed at 12 AM.', flags: eph });
    const open = board.tasks.filter((t) => !t.assigneeId);
    if (!open.length) return interaction.reply({ content: '🔒 Every group on this board is already taken.', flags: eph });
    const menu = new StringSelectMenuBuilder().setCustomId(`wb_pick_sel:${batch}`)
      .setPlaceholder('Select the work you want to do…').setMinValues(1).setMaxValues(Math.min(open.length, 25))
      .addOptions(open.slice(0, 25).map((t) => ({ label: `${t.n}. ${t.title}`, value: String(t.n) })));
    return interaction.reply({ content: '🙋 **Select your work** — choose one or more:', components: [new ActionRowBuilder().addComponents(menu)], flags: eph });
  }

  if (action === 'wb_unpick') {
    const mine = board.tasks.filter((t) => t.assigneeId === userId);
    if (!mine.length) return interaction.reply({ content: 'ℹ️ You have no work picked on this board.', flags: eph });
    const menu = new StringSelectMenuBuilder().setCustomId(`wb_unpick_sel:${batch}`)
      .setPlaceholder('Select the work to cancel…').setMinValues(1).setMaxValues(Math.min(mine.length, 25))
      .addOptions(mine.slice(0, 25).map((t) => ({ label: `${t.n}. ${t.title}`, value: String(t.n) })));
    return interaction.reply({ content: '↩️ **Cancel work** — choose what to give back:', components: [new ActionRowBuilder().addComponents(menu)], flags: eph });
  }

  if (action === 'wb_pick_sel') {
    if (!canPick(interaction, store)) return interaction.update({ content: '❌ Only staff can pick work.', components: [] });
    if (isClosed(board)) return interaction.update({ content: '🔒 Picking for this work closed at 12 AM.', components: [] });
    const got = []; const missed = [];
    for (const v of interaction.values) {
      const task = board.tasks.find((t) => String(t.n) === v);
      if (!task) continue;
      if (task.assigneeId) { missed.push(task); continue; }
      task.assigneeId = userId;
      got.push(task);
    }
    saveGuildStore(interaction.guildId, store);
    await interaction.update({
      content: (got.length ? `🙋 You picked ${got.map((t) => `**${t.title}**`).join(', ')}.` : '') +
        (missed.length ? `${got.length ? '\n' : ''}❌ Too late for ${missed.map((t) => `**${t.title}**`).join(', ')} — already taken.` : ''),
      components: [],
    });
    return refreshBoardMessage(interaction.guild, board);
  }

  if (action === 'wb_unpick_sel') {
    const back = [];
    for (const v of interaction.values) {
      const task = board.tasks.find((t) => String(t.n) === v);
      if (task && task.assigneeId === userId) { task.assigneeId = null; back.push(task); }
    }
    saveGuildStore(interaction.guildId, store);
    await interaction.update({
      content: back.length ? `↩️ Cancelled ${back.map((t) => `**${t.title}**`).join(', ')} — back on the board for others.` : 'ℹ️ Nothing to cancel.',
      components: [],
    });
    return refreshBoardMessage(interaction.guild, board);
  }
}

module.exports = { startWorkBoardScheduler, handleWorkBoardInteraction, postTodaysBoard };
