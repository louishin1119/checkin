const { Client, GatewayIntentBits } = require('discord.js');
const cfg = require('./config');
const bot = require('./bot');
const web = require('./web');

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
});

bot.start(client);
web.start(client);

process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));
client.login(cfg.token);
