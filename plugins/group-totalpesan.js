let handler = async (m, { conn }) => {
	let id = m.chat;
	let mCount = {};
	let totalM = 0;
	const cachedMsgs = Object.values(conn.chats?.[id]?.messages || {});
	for (const msg of cachedMsgs) {
		let rawUser = msg?.key?.fromMe ? conn.user.jid : msg?.participant || msg?.key?.participant || '';
		let user = conn.getJid ? conn.getJid(rawUser) : rawUser;
		if (!user) continue;
		mCount[user] = (mCount[user] || 0) + 1;
		totalM++;
	}
	if (!totalM) return m.reply('Belum ada riwayat pesan tersimpan di cache grup ini.');
	let sorted = Object.entries(mCount).sort((a, b) => b[1] - a[1]);
	let pesan = sorted.map((v) => `${v[0].replace(/(\d+)@.+/, '@$1')}: ${v[1]} pesan`).join('\n');
	await m.reply(`${totalM} pesan terakhir di cache\n${pesan}`, false, { mentions: sorted.map((v) => v[0]) });
};

handler.help = ['totalpesan'];
handler.tags = ['group'];
handler.command = /^totalpesan$/i;
handler.admin = true;
handler.group = true;

export default handler;
