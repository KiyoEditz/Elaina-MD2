function formatRemaining(premiumTime, now) {
	if (!premiumTime || premiumTime <= 0) return 'Permanen';
	const diff = premiumTime - now;
	if (diff <= 0) return 'Expired';
	const days = Math.floor(diff / (24 * 60 * 60 * 1000));
	const hours = Math.floor(diff / (60 * 60 * 1000)) % 24;
	const minutes = Math.floor(diff / (60 * 1000)) % 60;
	return `${days} Hari ${hours} Jam ${minutes} Menit`;
}

let handler = async (m, { conn }) => {
	const now = Date.now();
	const users = global.db.data.users || {};
	const premEntries = new Map();

	// 1. User premium aktif dari database
	for (const [jid, data] of Object.entries(users)) {
		if (!data) continue;
		const expired = data.premiumTime > 0 && now >= data.premiumTime;
		if (expired) {
			data.premium = false;
			data.premiumTime = 0;
			continue;
		}
		const isActive = Boolean(data.premium) || (data.premiumTime > now);
		if (!isActive) continue;

		const resolvedJid = conn?.getJid ? conn.getJid(jid) || jid : jid;
		premEntries.set(resolvedJid, {
			jid: resolvedJid,
			name: data.name || conn?.getName?.(resolvedJid) || resolvedJid.split('@')[0],
			premiumTime: data.premiumTime || 0,
		});
	}

	// 2. User premium dari config global.prems (jika ada)
	for (const raw of global.prems || []) {
		const digits = String(raw || '').replace(/[^0-9]/g, '');
		if (!digits) continue;
		const jid = `${digits}@s.whatsapp.net`;
		if (!premEntries.has(jid)) {
			premEntries.set(jid, {
				jid,
				name: users[jid]?.name || conn?.getName?.(jid) || digits,
				premiumTime: 0,
			});
		}
	}

	let response = '• *PREMIUM SUBSCRIPTION*\n\n';
	const mentions = [];

	for (const entry of premEntries.values()) {
		const number = entry.jid.split('@')[0];
		const period = formatRemaining(entry.premiumTime, now);
		response += `∝───────•••───────\n◦  @${number}\n•  ${entry.name}\n*Active period*: ${period}\n∝───────•••───────\n`;
		mentions.push(entry.jid);
	}

	if (premEntries.size === 0) {
		response += '_Belum ada user premium aktif._\n\n';
	}

	response += `┌  ◦  Total Premium : *${premEntries.size}*\n`;
	response += '└  ◦  Upgrade Premium: *.owner*';

	await conn.reply(m.chat, response, m, { mentions });
};

handler.help = ['listpremium'];
handler.command = /^(listprem(ium|iums)?)$/i;
handler.tags = ['info'];

export default handler;
