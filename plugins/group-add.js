let handler = async (m, { conn, text }) => {
	if (!text && !m.quoted) {
		return m.reply('Masukin Nomor atau reply pesan target. Contoh: .add 62xxx');
	}

	try {
		let jid;
		if (m.quoted?.sender) {
			jid = conn.getJid ? conn.getJid(m.quoted.sender) : m.quoted.sender;
		} else {
			const number = text.replace(/[^0-9]/g, '');
			if (!number) return m.reply('Nomor tidak valid!');
			jid = number + '@s.whatsapp.net';
		}

		const res = await conn.groupParticipantsUpdate(m.chat, [jid], 'add');

		if (Array.isArray(res) && res[0]?.status === '403') {
			const code = await conn.groupInviteCode(m.chat);
			const link = `https://chat.whatsapp.com/${code}`;
			await conn.sendMessage(jid, {
				text: `Bot tidak bisa menambahkan kamu langsung ke grup. Ini link undangannya: ${link}`,
			});
			m.reply('Gagal menambahkan langsung. Link grup telah dikirimkan ke nomor tersebut.');
		}
	} catch (err) {
		console.error('Error saat menambahkan peserta:', err);
		m.reply('Terjadi kesalahan saat menambahkan peserta. Pastikan bot adalah admin dan nomor benar.');
	}
};

handler.help = ['add', '+'].map((v) => v + ' nomor');
handler.tags = ['group'];
handler.command = /^(add|menambahkan|\+)$/i;
handler.group = true;
handler.admin = true;
handler.botAdmin = true;

export default handler;
