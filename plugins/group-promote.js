function resolveParticipantId(targetJid, participants, conn) {
	const norm = conn.getJid ? conn.getJid(targetJid) : targetJid;
	const found = (participants || []).find((p) => {
		const pReal = conn.getJid ? conn.getJid(p.phoneNumber || p.jid || p.id) : p.id;
		const pLid = p.lid ? conn.decodeJid(p.lid) : '';
		return pReal === norm || p.id === targetJid || (pLid && pLid === targetJid);
	});
	return found ? found.id : norm;
}

let handler = async (m, { conn, participants, usedPrefix, isOwner, isAdmin }) => {
	if (!(isAdmin || isOwner)) {
		global.dfail('admin', m, conn);
		return;
	}
	let rawTargets = m.mentionedJid?.length ? m.mentionedJid : m.quoted?.sender ? [m.quoted.sender] : [];
	if (!rawTargets.length) throw `_Tag atau reply anggota yang ingin dijadikan admin_\n\nContoh: ${usedPrefix}promote @tag`;

	let users = [...new Set(rawTargets.map((u) => resolveParticipantId(u, participants, conn)))];
	await conn.groupParticipantsUpdate(m.chat, users, 'promote');
};

handler.help = ['promote @user'];
handler.tags = ['admin'];
handler.command = /^(promote|admin|\^|↑)$/i;
handler.group = true;
handler.botAdmin = true;

export default handler;
