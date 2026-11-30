let handler = async (m, { conn, text, participants, usedPrefix, isAdmin, isOwner }) => {
	if (!(isAdmin || isOwner)) {
		global.dfail('admin', m, conn);
		return;
	}
	if (!text) throw `Silahkan masukan pesan anda\nContoh Ketik ${usedPrefix}tagall Hai`;

	const displayUsers = [];
	const mentionSet = new Set();
	for (const u of participants || []) {
		const real = conn.getJid ? conn.getJid(u.phoneNumber || u.jid || u.id) : conn.decodeJid(u.id);
		if (real) {
			displayUsers.push(real);
			mentionSet.add(real);
		}
		if (u.lid) mentionSet.add(conn.decodeJid(u.lid));
	}
	mentionSet.add(m.sender);

	let teks =
		'╔══「 *TAG ALL* 」\n║ *Dari:* ' +
		`@${m.sender.split('@')[0]}` +
		'\n║ *Pesan:* ' +
		text +
		'\n║ \n' +
		displayUsers.map((v) => '╟ @' + v.replace(/@.+/, '')).join('\n') +
		'\n╚════════════════';

	conn.reply(m.chat, teks, m, {
		mentions: Array.from(mentionSet),
	});
};

handler.help = ['tagall'];
handler.tags = ['group'];
handler.command = /^tagall$/i;
handler.premium = false;
handler.group = true;
handler.limit = true;

export default handler;
