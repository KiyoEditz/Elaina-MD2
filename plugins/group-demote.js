let handler = async (m, { conn, usedPrefix, isAdmin, isOwner, participants }) => {
	if (!(isAdmin || isOwner)) {
		global.dfail('admin', m, conn);
		return;
	}
	let rawTargets = m.mentionedJid?.length ? m.mentionedJid : m.quoted?.sender ? [m.quoted.sender] : [];
	if (!rawTargets.length) throw `_Tag atau reply adminnya_\n\nContoh:\n${usedPrefix}demote @tag`;

	let adminList = (participants || []).filter((member) => member.admin === 'admin' || member.admin === 'superadmin');
	let targets = [];
	for (const raw of rawTargets) {
		const norm = conn.getJid ? conn.getJid(raw) : raw;
		const matched = adminList.find((p) => {
			const pReal = conn.getJid ? conn.getJid(p.phoneNumber || p.jid || p.id) : p.id;
			const pLid = p.lid ? conn.decodeJid(p.lid) : '';
			return pReal === norm || p.id === raw || (pLid && pLid === raw);
		});
		if (matched) targets.push(matched.id);
	}

	targets = [...new Set(targets)];
	if (!targets.length) throw 'User yang dipilih bukan admin grup!';
	await conn.groupParticipantsUpdate(m.chat, targets, 'demote');
};

handler.help = ['demote @user'];
handler.tags = ['admin'];
handler.command = /^(demote|member|↓)$/i;
handler.group = true;
handler.botAdmin = true;

export default handler;
