// Fixed channel / role IDs for the bot.
// Paste the IDs between the quotes (leave '' to keep using whatever is saved
// in the admin panel). Each one can also be set from Railway -> Variables
// using the env var name shown next to it — the env var wins if both are set.
//
// These are applied on top of the per-server settings, and the admin panel
// shows "xxxxxx" for them instead of the real channel/role.
const ID_CONFIG = {
  verifyLogChannelId:              process.env.VERIFY_CHANNEL_ID           || '1577386116338683955',
  verifiedRoleId:                  process.env.VERIFY_ROLE_ID              || '1577385642457960498',
  registrationLogChannelId:        process.env.REGISTER_CHANNEL_ID         || '1577386162409181255',
  registeredRoleId:                process.env.REGISTER_ROLE_ID            || '1577385678654935040',
  requiredVerifyRoleId:            process.env.REQUIRED_VERIFY_ROLE_ID     || '1577380492049907906',
  privateVerifyLogChannelId:       process.env.PRIVATE_VERIFY_CHANNEL_ID   || '1577386847552929902',
  privateRegistrationLogChannelId: process.env.PRIVATE_REGISTER_CHANNEL_ID || '1577386882474573965',
};

// Copies every non-empty ID above into a guild's settings object.
function applyIdConfig(settings) {
  for (const [key, id] of Object.entries(ID_CONFIG)) {
    const clean = String(id || '').trim();
    if (clean) settings[key] = clean;
  }
  return settings;
}

module.exports = { ID_CONFIG, applyIdConfig };
