const handler = async (m, { conn }) => {
	const chatID = m.chat;
	const onlineMembers = [];
	const mentions = [];

	const metadata = await conn.groupMetadata(chatID);
	for (const member of metadata.participants || []) {
		const realJid = conn.getJid ? conn.getJid(member.phoneNumber || member.jid || member.id) : member.id;
		if (realJid && realJid.endsWith('@s.whatsapp.net')) {
			const num = realJid.split('@')[0];
			onlineMembers.push(`│ ○ Name: ${conn.getName(realJid)}\n│ wa.me/${num}`);
			mentions.push(realJid);
		}
	}

	if (onlineMembers.length > 0) {
		const onlineList = onlineMembers.join('\n');
		await conn.reply(m.chat, `╭───「 *LIST•ONLINE* 」───⬣\n│\n${onlineList}\n╰──── •`, m, { mentions });
	} else {
		m.reply('Tidak ada anggota yang sedang online.');
	}
};

handler.help = ['here', 'listonline'];
handler.tags = ['group'];
handler.command = /^(here|(list)?online)$/i;
handler.group = true;
handler.admin = true;
handler.limit = true;

export default handler;
