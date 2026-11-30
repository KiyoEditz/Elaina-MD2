function resolveParticipantId(targetJid, participants, conn) {
	const norm = conn.getJid ? conn.getJid(targetJid) : targetJid;
	const found = (participants || []).find((p) => {
		const pReal = conn.getJid ? conn.getJid(p.phoneNumber || p.jid || p.id) : p.id;
		const pLid = p.lid ? conn.decodeJid(p.lid) : '';
		return pReal === norm || p.id === targetJid || (pLid && pLid === targetJid);
	});
	return found ? found.id : norm;
}

let handler = async (m, { conn, participants, groupMetadata }) => {
	let ownerGroup = conn.getJid ? conn.getJid(groupMetadata?.owner || m.chat.split('-')[0] + '@s.whatsapp.net') : m.chat.split('-')[0] + '@s.whatsapp.net';
	let botJid = conn.decodeJid(conn.user?.jid || conn.user?.id || '');

	let rawTargets = m.mentionedJid?.length ? m.mentionedJid : m.quoted?.sender ? [m.quoted.sender] : [];
	if (!rawTargets.length) throw `Tag atau reply orang yang ingin dikeluarkan!`;

	let targets = rawTargets
		.map((u) => (conn.getJid ? conn.getJid(u) : u))
		.filter((u) => u && u !== ownerGroup && u !== botJid)
		.map((u) => resolveParticipantId(u, participants, conn));

	targets = [...new Set(targets)];
	if (!targets.length) throw 'Tidak dapat mengeluarkan owner grup atau bot sendiri!';

	await conn.groupParticipantsUpdate(m.chat, targets, 'remove');
};

handler.help = ['kick @user / reply'];
handler.tags = ['admin'];
handler.command = /^(kick|-)$/i;
handler.group = true;
handler.admin = true;
handler.botAdmin = true;
handler.limit = true;

export default handler;
