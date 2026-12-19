let handler = async (m, { conn, isBotAdmin }) => {
	if (m.isGroup && isBotAdmin && m.key?.id) {
		const deleteKey = {
			remoteJid: m.key.remoteJid,
			fromMe: Boolean(m.key.fromMe),
			id: m.key.id,
			...(m.key.participant
				? { participant: m.key.participant }
				: typeof m.sender === 'string' && m.sender
					? { participant: m.sender }
					: {}),
		};
		await conn.sendMessage(m.chat, { delete: deleteKey }).catch(() => {});
	}
	await conn.sendMessage(
		m.chat,
		{ text: '*Minimal salam deckk*😹' },
		{ quoted: m, ephemeralExpiration: global.ephemeral }
	);
};

handler.customPrefix = /^(p)$/i;
handler.command = new RegExp();
handler.fail = null;

export default handler;
