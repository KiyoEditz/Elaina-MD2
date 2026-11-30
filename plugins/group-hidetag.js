import { generateWAMessageFromContent } from 'baileys';

let handler = async (m, { conn, text, participants, isOwner, isAdmin }) => {
	if (!(isAdmin || isOwner)) {
		global.dfail('admin', m, conn);
		return;
	}
	const mentionSet = new Set();
	for (const u of participants || []) {
		const real = conn.getJid ? conn.getJid(u.phoneNumber || u.jid || u.id) : conn.decodeJid(u.id);
		if (real) mentionSet.add(real);
		if (u.lid) mentionSet.add(conn.decodeJid(u.lid));
	}
	let users = Array.from(mentionSet);
	let q = m.quoted ? m.quoted : m;
	let c = m.quoted ? m.quoted : m.msg;
	const msg = await conn.cMod(
		m.chat,
		generateWAMessageFromContent(
			m.chat,
			{
				[c?.toJSON ? q.mtype : 'extendedTextMessage']: c?.toJSON
					? c.toJSON()
					: {
							text: text || q.text || '',
						},
			},
			{
				quoted: m,
				userJid: conn.user.id,
			}
		),
		text || q.text,
		conn.user.jid,
		{ mentions: users }
	);
	await conn.relayMessage(m.chat, msg.message, { messageId: msg.key.id });
};

handler.help = ['pengumuman', 'hidetag'].map((v) => v + ' <text/reply>');
handler.tags = ['group'];
handler.command = /^(pengumuman|announce|hiddentag|hidetag)$/i;
handler.group = true;

export default handler;
