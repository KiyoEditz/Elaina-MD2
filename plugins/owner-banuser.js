let acc = {};

let handler = async (m, { conn, text, isROwner, usedPrefix }) => {
	let [rawWho, time, reason] = (text || '').split('|').map((s) => s?.trim());
	if (!isROwner && !(time && rawWho && reason)) {
		throw `Masukkan waktu dan alasan\n\nContoh:\n${usedPrefix}ban nomor/tag/reply|hari|alasan`;
	}

	let who;
	if (m.isGroup) {
		who = m.mentionedJid?.[0]
			? m.mentionedJid[0]
			: m.quoted
				? m.quoted.sender
				: rawWho
					? rawWho.replace(/[^0-9]/g, '') + '@s.whatsapp.net'
					: false;
	} else {
		who = rawWho ? rawWho.replace(/[^0-9]/g, '') + '@s.whatsapp.net' : m.chat;
	}

	if (!who || who === '@s.whatsapp.net') throw 'Tag / reply / masukkan nomor target yang ingin di-ban!';
	who = conn.getJid ? conn.getJid(who) : who;

	let users = global.db.data.users;
	if (!(who in users)) {
		users[who] = { banned: false, bannedtime: 0, bannedreason: '' };
	}

	if (!isROwner) {
		acc[who] = {
			from: m.sender.split('@')[0],
			who: who.split('@')[0],
			reason,
			time,
		};
		const mainOwner = Array.isArray(global.owner?.[0]) ? global.owner[0][0] : global.owner?.[0] || global.numberowner;
		if (mainOwner) {
			await conn.reply(
				String(mainOwner).replace(/[^0-9]/g, '') + '@s.whatsapp.net',
				`*REQ BAN*\n(${users[m.sender]?.name || m.name})\n${Object.entries(acc[who])
					.map((v) => `*${v[0][0].toUpperCase() + v[0].substring(1)}:* ${v[1]}`)
					.join('\n')}`
			);
		}
		m.reply(`_Permintaan banned telah dikirim ke owner utama_\nSilahkan tunggu persetujuan dari Owner Utama`);
		return true;
	}

	const days = Number(time) || 1;
	users[who].banned = true;
	users[who].bannedreason = reason || '';
	users[who].bannedtime = Date.now() + 86400000 * days;

	m.reply(
		`_*Kontak tersebut telah berhasil dibanned*_\nBot tidak akan merespon nomor tersebut selama ${conn.msToDate(users[who].bannedtime - Date.now())}..${reason ? `\n*Alasan:* ${reason}` : ''}\n\nHubungi Owner untuk membuka banned`
	);
};

handler.help = ['ban @user|hari|alasan'];
handler.tags = ['owner'];
handler.command = /^ban(user)?$/i;
handler.owner = true;

export default handler;
