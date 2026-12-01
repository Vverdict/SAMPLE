const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } = require('discord.js');
const { getGuildStore, saveGuildStore } = require('./storage');
const { postTodaysBoard } = require('./work-board');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('set-work-channel')
    .setDescription('Channel where the daily staff Work Board (Group 1-12) is auto-posted')
    .addChannelOption(o => o.setName('channel').setDescription('Work channel').addChannelTypes(ChannelType.GuildText).setRequired(true))
    .addRoleOption(o => o.setName('ping_role').setDescription('Role to ping when a new board is posted'))
    .addRoleOption(o => o.setName('staff_role').setDescription('Only this role (and admins) may pick work; leave empty to allow anyone'))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const channel = interaction.options.getChannel('channel');
    const ping = interaction.options.getRole('ping_role');
    const staff = interaction.options.getRole('staff_role');
    const store = getGuildStore(interaction.guildId);
    if (!store.settings) store.settings = {};
    store.settings.workBoardChannelId = channel.id;
    store.settings.workBoardPingRoleId = ping ? ping.id : '';
    store.settings.workBoardStaffRoleId = staff ? staff.id : '';
    saveGuildStore(interaction.guildId, store);
    await interaction.reply({
      content: `✅ Work Board will auto-post in ${channel} every match day.`,
      flags: MessageFlags.Ephemeral,
    });
    await postTodaysBoard(interaction.guild); // posts today's board right away if it isn't up yet
  },
};
