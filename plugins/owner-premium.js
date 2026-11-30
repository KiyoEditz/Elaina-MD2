let handler = async (m, { conn, args, usedPrefix, command }) => {
	let who;
	if (m.quoted) {
		who = m.quoted.sender;
	} else if (m.mentionedJid?.[0]) {
		who = m.mentionedJid[0];
	} else if (args[1]) {
		who = args[1].replace(/[^0-9]/g, '') + '@s.whatsapp.net';
	} else if (/^(del|hapus|-)/i.test(command) && args[0]) {
		who = args[0].replace(/[^0-9]/g, '') + '@s.whatsapp.net';
	}

	if (!who) throw `Siapa yang ingin diubah status premium-nya?`;
	who = conn.getJid ? conn.getJid(who) : who;

	if (!global.db.data.users[who]) {
		global.db.data.users[who] = { name: conn.getName(who) || who.split('@')[0], premium: false, premiumTime: 0 };
	}
	let user = global.db.data.users[who];

	switch (command.toLowerCase()) {
		case 'addprem':
		case 'tambahprem':
		case '+prem':
			if (!args[0]) throw `Mau berapa hari??`;

			if (args[0] == 'permanen') {
				user.premium = true;
				user.premiumTime = 0;
				await m.reply(`✅ *Success* \n\n*Nama:* ${user.name}\n*Status Premium:* Permanen\n*Tanggal:* ${new Date().toLocaleDateString()}`);
				await conn.reply(who, `✨ *Premium Info*\n\n*Nama:* ${user.name}\n*Status Premium:* Permanen\n*Tanggal:* ${new Date().toLocaleDateString()}`, null);
			} else {
				if (isNaN(args[0])) return m.reply(`⚠️ Hanya Nomor!\n\nContoh:\n${usedPrefix + command} 30 @${m.sender.split`@`[0]}`);
				let txt = Number(args[0]);
				let jumlahHari = 86400000 * txt;

				let now = new Date();
				if (now.getTime() < (user.premiumTime || 0)) {
					user.premiumTime += jumlahHari;
				} else {
					user.premiumTime = now.getTime() + jumlahHari;
				}
				user.premium = true;

				let tanggalBerakhir = new Date(user.premiumTime).toLocaleDateString();

				await m.reply(`✅ *Success* \n\n*Nama:* ${user.name}\n*Durasi:* ${txt} Hari\n*Mulai:* ${now.toLocaleDateString()}\n*Berakhir:* ${tanggalBerakhir}`);
				await conn.reply(who, `✨ *Premium Info*\n\n*Nama:* ${user.name}\n*Durasi:* ${txt} Hari\n*Mulai:* ${now.toLocaleDateString()}\n*Berakhir:* ${tanggalBerakhir}`, null);
			}
			break;

		case 'delprem':
		case 'delpremuser':
		case 'hapusprem':
		case '-prem':
			user.premium = false;
			user.premiumTime = 0;
			await m.reply(`⚠️ *Success* \n\n*Nama:* ${user.name}\nStatus premium dihapus pada ${new Date().toLocaleDateString()}.`);
			await conn.reply(who, `✨ *Premium Info*\n\n*Nama:* ${user.name}\nStatus premium dihapus pada ${new Date().toLocaleDateString()}.`, null);
			break;

		default:
			throw `Command tidak valid. Gunakan addprem atau delprem.`;
	}
};

handler.help = ['addprem <hari|permanen> <@user>', 'delprem <@user>'];
handler.tags = ['owner'];
handler.command = /^(add|tambah|\+|del|hapus|-)p(rem)?(user)?$/i;
handler.group = false;
handler.owner = true;

export default handler;
