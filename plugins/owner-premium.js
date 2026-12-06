function normalizePhoneToJid(raw = '') {
	let digits = String(raw).replace(/[^0-9]/g, '');
	if (!digits) return '';
	if (digits.startsWith('0')) {
		digits = '62' + digits.slice(1);
	} else if (digits.startsWith('8') && digits.length >= 9 && digits.length <= 13) {
		digits = '62' + digits;
	}
	if (digits.length < 9 || digits.length > 16) return '';
	return `${digits}@s.whatsapp.net`;
}

function isDurationToken(token = '') {
	const t = String(token || '').trim().toLowerCase();
	if (!t) return false;
	if (/^(permanen|permanent|perm|unlimited|inf)$/i.test(t)) return true;
	// Hanya angka bulat positif tanpa tanda '+' (agar '+62' tidak dianggap 62 hari)
	return /^\d{1,5}$/.test(t) && Number(t) > 0;
}

function isPermanentToken(token = '') {
	return /^(permanen|permanent|perm|unlimited|inf)$/i.test(String(token || '').trim());
}

function resolveTargetJid(rawJid, conn, participants = []) {
	if (!rawJid) return '';
	let jid = conn?.decodeJid ? conn.decodeJid(rawJid) : rawJid;
	if (conn?.getJid) {
		jid = conn.getJid(jid) || jid;
	}
	if (jid.endsWith('@lid') && global.db?.data?.lid?.[jid]) {
		jid = global.db.data.lid[jid];
	}
	if (jid.endsWith('@lid') && Array.isArray(participants)) {
		const found = participants.find((p) => {
			const pLid = conn?.decodeJid ? conn.decodeJid(p.lid || '') : p.lid || '';
			return pLid === jid;
		});
		const real = found?.phoneNumber || found?.jid || found?.id;
		if (real && !String(real).endsWith('@lid')) {
			const clean = conn?.decodeJid ? conn.decodeJid(real) : String(real);
			jid = clean.includes('@') ? clean : `${clean}@s.whatsapp.net`;
			if (conn?.registerLid) conn.registerLid(rawJid, jid);
		}
	}
	return jid;
}

function parsePremiumArgs(m, { args, text, isDelete, conn, participants }) {
	const rawText = String(text || '').trim();
	let who = '';
	let durationToken = '';

	// 1. Format dengan pemisah "|" — contoh: .addprem +62 851-7345-8128|30 atau .addprem @user|permanen
	if (!isDelete && rawText.includes('|')) {
		const [left, right] = rawText.split('|').map((s) => s.trim());
		if (isDurationToken(left) && !isDurationToken(right)) {
			durationToken = left;
			who = m.mentionedJid?.[0] || normalizePhoneToJid(right);
		} else {
			who = m.mentionedJid?.[0] || normalizePhoneToJid(left);
			durationToken = right;
		}
		return { who: resolveTargetJid(who, conn, participants), durationToken };
	}

	// 2. Reply / quote pesan user
	if (m.quoted?.sender) {
		who = m.quoted.sender;
		if (!isDelete) {
			durationToken = args.find((a) => isDurationToken(a)) || args[0] || '';
		}
		return { who: resolveTargetJid(who, conn, participants), durationToken };
	}

	// 3. Mention @user
	if (m.mentionedJid?.[0]) {
		who = m.mentionedJid[0];
		if (!isDelete) {
			const nonMentionArgs = args.filter((a) => !a.startsWith('@'));
			durationToken = nonMentionArgs.find((a) => isDurationToken(a)) || nonMentionArgs[0] || '';
		}
		return { who: resolveTargetJid(who, conn, participants), durationToken };
	}

	// 4. Nomor telepon manual (mendukung spasi, tanda +, tanda -)
	if (isDelete) {
		who = normalizePhoneToJid(rawText);
		return { who: resolveTargetJid(who, conn, participants), durationToken: '' };
	}

	if (args.length >= 2 && isDurationToken(args[0])) {
		durationToken = args[0];
		who = normalizePhoneToJid(args.slice(1).join(' '));
	} else if (args.length >= 2 && isDurationToken(args[args.length - 1])) {
		durationToken = args[args.length - 1];
		who = normalizePhoneToJid(args.slice(0, -1).join(' '));
	} else {
		who = normalizePhoneToJid(rawText);
		durationToken = '';
	}

	return { who: resolveTargetJid(who, conn, participants), durationToken };
}

let handler = async (m, { conn, args, text, usedPrefix, command, participants }) => {
	const isDelete = /^(del|hapus|-)/i.test(command);
	const { who, durationToken } = parsePremiumArgs(m, {
		args,
		text,
		isDelete,
		conn,
		participants,
	});

	if (!who) {
		return m.reply(
			`Target user tidak valid atau belum ditentukan!\n\nContoh penggunaan:\n` +
				`• ${usedPrefix}addprem 30 @user\n` +
				`• ${usedPrefix}addprem +62 851-7345-8128|30\n` +
				`• ${usedPrefix}addprem permanen 085173458128\n` +
				`• ${usedPrefix}delprem @user\n` +
				`• ${usedPrefix}delprem +62 851-7345-8128`
		);
	}

	if (!global.db.data.users[who]) {
		global.db.data.users[who] = {
			name: conn.getName(who) || who.split('@')[0],
			jid: who,
			lid: conn.getLid ? conn.getLid(who) || '' : '',
			premium: false,
			premiumTime: 0,
			limit: 10,
			exp: 0,
			level: 0,
			role: 'Beginner',
		};
	}

	const user = global.db.data.users[who];
	const displayNumber = who.split('@')[0];
	const displayName = user.name || conn.getName(who) || displayNumber;

	const syncLinkedLid = (premium, premiumTime) => {
		const linkedLid = user.lid || (conn.getLid ? conn.getLid(who) : '') || global.db.data.lidReverse?.[who];
		if (linkedLid && global.db.data.users[linkedLid]) {
			global.db.data.users[linkedLid].premium = premium;
			global.db.data.users[linkedLid].premiumTime = premiumTime;
		}
	};

	switch (command.toLowerCase()) {
		case 'addprem':
		case 'addpremuser':
		case 'tambahprem':
		case '+prem': {
			if (!durationToken) {
				return m.reply(
					`Masukkan durasi premium (jumlah hari atau "permanen")!\n\nContoh:\n` +
						`• ${usedPrefix + command} 30 @${displayNumber}\n` +
						`• ${usedPrefix + command} ${displayNumber}|30\n` +
						`• ${usedPrefix + command} permanen ${displayNumber}`
				);
			}

			if (isPermanentToken(durationToken)) {
				user.premium = true;
				user.premiumTime = 0;
				syncLinkedLid(true, 0);
				if (typeof global.saveDatabase === 'function') global.saveDatabase();

				const dateStr = new Date().toLocaleDateString('id-ID');
				await m.reply(
					`✅ *Success*\n\n*Nama:* ${displayName}\n*Nomor:* ${displayNumber}\n*Status Premium:* Permanen\n*Tanggal:* ${dateStr}`
				);
				await conn
					.reply(
						who,
						`✨ *Premium Info*\n\n*Nama:* ${displayName}\n*Status Premium:* Permanen\n*Tanggal:* ${dateStr}`,
						null
					)
					.catch(() => {});
			} else {
				if (!isDurationToken(durationToken)) {
					return m.reply(
						`⚠️ Durasi harus berupa angka hari atau "permanen"!\n\nContoh:\n` +
							`• ${usedPrefix + command} 30 @${displayNumber}\n` +
							`• ${usedPrefix + command} ${displayNumber}|30`
					);
				}

				const days = Number(durationToken);
				const jumlahHari = 86400000 * days;
				const now = new Date();
				if (now.getTime() < (user.premiumTime || 0)) {
					user.premiumTime += jumlahHari;
				} else {
					user.premiumTime = now.getTime() + jumlahHari;
				}
				user.premium = true;
				syncLinkedLid(true, user.premiumTime);
				if (typeof global.saveDatabase === 'function') global.saveDatabase();

				const tanggalMulai = now.toLocaleDateString('id-ID');
				const tanggalBerakhir = new Date(user.premiumTime).toLocaleDateString('id-ID');

				await m.reply(
					`✅ *Success*\n\n*Nama:* ${displayName}\n*Nomor:* ${displayNumber}\n*Durasi:* ${days} Hari\n*Mulai:* ${tanggalMulai}\n*Berakhir:* ${tanggalBerakhir}`
				);
				await conn
					.reply(
						who,
						`✨ *Premium Info*\n\n*Nama:* ${displayName}\n*Durasi:* ${days} Hari\n*Mulai:* ${tanggalMulai}\n*Berakhir:* ${tanggalBerakhir}`,
						null
					)
					.catch(() => {});
			}
			break;
		}

		case 'delprem':
		case 'delpremuser':
		case 'hapusprem':
		case '-prem': {
			user.premium = false;
			user.premiumTime = 0;
			syncLinkedLid(false, 0);
			if (typeof global.saveDatabase === 'function') global.saveDatabase();

			const dateStr = new Date().toLocaleDateString('id-ID');
			await m.reply(
				`⚠️ *Success*\n\n*Nama:* ${displayName}\n*Nomor:* ${displayNumber}\nStatus premium dihapus pada ${dateStr}.`
			);
			await conn
				.reply(who, `✨ *Premium Info*\n\n*Nama:* ${displayName}\nStatus premium dihapus pada ${dateStr}.`, null)
				.catch(() => {});
			break;
		}

		default:
			throw `Command tidak valid. Gunakan addprem atau delprem.`;
	}
};

handler.help = ['addprem <hari|permanen> <@user|nomor>', 'addprem <nomor>|<hari|permanen>', 'delprem <@user|nomor>'];
handler.tags = ['owner'];
handler.command = /^(add|tambah|\+|del|hapus|-)p(rem)?(user)?$/i;
handler.group = false;
handler.owner = true;

export default handler;
