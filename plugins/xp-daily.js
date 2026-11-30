import levelling from '../lib/levelling.js';

const free = 500;
const prem = 200000;

let handler = async (m, { conn, usedPrefix, isPrems, isMods, command }) => {
	let users = global.db.data.users[m.sender];
	if (!users) return;
	let { level = 0, exp = 0 } = users;
	let levelpast = levelling.findLevel(exp);
	let xp = Math.floor(((isPrems ? prem : free) * level) / 100 + free);
	let xpAfter = Math.floor(((isPrems ? prem : free) * levelpast) / 100 + free);
	let cooldown = isPrems || isMods ? 86400000 : 43200000;
	let time = (users.lastclaim || 0) + cooldown;

	if (Date.now() - (users.lastclaim || 0) < cooldown) {
		throw `Kamu sudah mengklaim klaim harian hari ini\ntunggu selama ${conn.msToDate(time - Date.now())} lagi`;
	}

	if (!users.autolevelup && !/now/i.test(command) && levelling.canLevelUp(level, exp, global.multiplier)) {
		return conn.reply(
			m.chat,
			`_Kamu memiliki XP yang cukup untuk menaikan level_ *${level} - ${levelpast}*\n\nNaikkan level! kamu akan dapat lebih banyak XP setiap claim harian (ketik ${usedPrefix}levelup)\n\nClaim sekarang : ${xp}\nClaim setelah naik level : ${xpAfter}\natau claim biasa (ketik ${usedPrefix}dailynow)`,
			m
		);
	}

	if (isPrems) users.limit = (users.limit || 0) + 10;
	users.exp = (users.exp || 0) + xp;
	users.lastclaim = Date.now();
	m.reply(`+${xp} XP${isPrems ? '\n+10 Limit' : ''}`);
};

handler.help = ['daily', 'dailynow'];
handler.tags = ['xp'];
handler.command = /^(daily|claimdaily)(now)?$/i;

export default handler;
