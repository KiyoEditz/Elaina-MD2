let handler = async (m, { conn, participants, groupMetadata }) => {
	let pp = './src/avatar_contact.png';
	try {
		pp = await conn.profilePictureUrl(m.chat, 'image');
	} catch {}

	let chat = global.db.data.chats[m.chat] || {};
	let { isBanned, welcome, detect, sWelcome, sBye, sPromote, sDemote, antiLink, stiker, game, delete: del, viewonce } = chat;

	const groupAdmins = (participants || [])
		.filter((v) => v.admin === 'admin' || v.admin === 'superadmin')
		.map((v) => (conn.getJid ? conn.getJid(v.phoneNumber || v.jid || v.id) : v.id));

	let listAdmin = groupAdmins.map((v, i) => `${i + 1}. @${v.split('@')[0]}`).join('\n');
	let ownerJid = conn.getJid ? conn.getJid(groupMetadata.owner || m.chat.split('-')[0] + '@s.whatsapp.net') : groupMetadata.owner || m.chat.split('-')[0] + '@s.whatsapp.net';

	let text = `*「 Group Information 」*

*Name:*
${groupMetadata.subject || '-'}
*ID:* ${groupMetadata.id}
*Total Members:* ${participants.length} Members
*Description:*
${groupMetadata.desc || '-'}

*Group Owner:* @${ownerJid.split('@')[0]}
*Group Admins:*
${listAdmin || '-'}

*Group Settings:*
Banned: ${isBanned ? '✅' : '❌'}
Welcome: ${welcome ? '✅' : '❌'}
Detect: ${detect ? '✅' : '❌'}
Anti Delete: ${del ? '✅' : '❌'}
Anti Link: ${antiLink ? '✅' : '❌'}
Anti Sekali Lihat: ${viewonce ? '✅' : '❌'}
Otomatis Stiker: ${stiker ? '✅' : '❌'}
Fitur Game: ${game ? '✅' : '❌'}

*Message Settings:*
Welcome: ${sWelcome || '-'}
Bye: ${sBye || '-'}
Promote: ${sPromote || '-'}
Demote: ${sDemote || '-'}

*Sisa Masa Aktif Group:*
${chat.permanent ? 'Permanen' : chat.gcdate && chat.gcdate > Date.now() ? conn.msToDate(chat.gcdate - Date.now()) : 'Belum aktif'}`.trim();

	let mentionedJid = [...new Set([...groupAdmins, ownerJid])];
	await conn.sendFile(m.key.remoteJid, pp, 'pp.jpg', text, m, false, { mentions: mentionedJid });
};

handler.help = ['infogrup'];
handler.tags = ['group', 'info'];
handler.command = /^(gro?upinfo|info(gro?up|gc))$/i;
handler.group = true;

export default handler;
