import fs from 'fs';
import { createDatabaseBackup, createScriptBackup } from '../lib/backup.js';

function getPrimaryOwnerNum() {
	const first = global.owner?.[0];
	const raw = Array.isArray(first) ? first[0] : first || global.numberowner || '6285874068202';
	return String(raw).replace(/[^0-9]/g, '');
}

let handler = (m) => m;

handler.all = async function (m, { isOwner } = {}) {
	let conn = this;
	if (m.isBaileys) return;
	if (m.chat.endsWith('broadcast')) return;

	let setting = global.db.data.settings[this.user.jid] || {};
	let chats = global.db.data.chats[m.chat] || {};
	let user = global.db.data.users[m.sender] || {};
	let { name, banned, registered } = user;

	let teks2 = `Bot utama: @${(global.conn?.user?.jid || '').split('@')[0]}\n\nInstagram Bot: ${global.instagram || 'https://www.instagram.com/kiyoeditz'}`.trim();

	if (/^bot$/i.test(m.text)) {
		if (m.isGroup && chats.isBanned) return;
		await this.reply(
			m.chat,
			`Hai, ${global.ucap()} ${user.registered ? name : m.name}\n${banned ? '_*Kamu telah di banned/dilarang menggunakan bot!*_\n_Hubungi Owner untuk membuka banned_' : 'Ada yg bisa dibantu?'}\n` + teks2,
			m
		);
		if (fs.existsSync('./src/vn/hyu.mp3')) {
			this.sendFile(m.chat, './src/vn/hyu.mp3', 'vn.mp3', null, m, true, {
				mimetype: 'audio/mp4',
				ephemeralExpiration: 86400,
			});
		}
	}

	if (/ bot |^bot | bot$/i.test(m.text) && !chats.isBanned) {
		if (!setting.autoresp) return;
		this.respon = this.respon ? this.respon : {};
		if (m.chat in this.respon) {
			if (this.respon[m.chat].date > Date.now() && this.respon[m.chat].date !== 0) return;
			else this.respon[m.chat].bot += 1;
			if (this.respon[m.chat].bot > 4) {
				this.respon[m.chat].date = Date.now() + 86400000 / 4;
				return;
			}
		} else {
			this.respon[m.chat] = { bot: 0, date: 0 };
		}
		m.reply(
			this.pickRandom([
				'Iyaa.. Apa?',
				'Hai, Bot disini',
				'Saya terpanggil',
				'Ciee manggil"',
				'Apa sob?',
				'Apa panggil" -_-',
				'Bot bot bot bot tross',
				'Kalau mau pakai, pakai aja.. Jngn pnggil" trus..',
				'Piuuuu.... Dummmm... ',
				'Tetetetetetete mantapu jiwaa',
			]),
			m.chat,
			global.fakeImgReply || {}
		);
	}

	if (/audio/i.test(m.quoted && m.quoted.mimetype) && m.quoted.seconds == 1 && m.quoted.isBaileys && m.quoted.fromMe) {
		m.reply(this.pickRandom(['Kenafahh🙄', 'Bagus ya suaraku :v', 'Aku masih bocil kaka 😶']), m.chat, global.fakeImgReply || {});
	}

	if (/(ass?alam)/i.test(m.text)) {
		m.reply(`_Wa'alaikumsalam Wr. Wb._`, m.chat, global.fakeImgReply || {});
	}

	if (/^(h(a?i|alo))$/i.test(m.text) && !m.quoted) {
		m.reply(`Hai *${registered ? name : conn.getName(m.sender, true)}, _${global.ucap()}_*!`.trim());
	}

	if (/^sepi/i.test(m.text)) {
		m.reply('Ramein lah ka', m.chat, global.fakeImgReply || {});
	}

	if (setting.antitag) {
		let ownerTarget = (setting.owner || getPrimaryOwnerNum()).toString().replace(/[^0-9]/g, '') + '@s.whatsapp.net';
		if (m.mentionedJid && m.mentionedJid.includes(ownerTarget) && !chats.isBanned) {
			m.reply(`Kenapa ngetag" ownerku _-`);
		}
	}

	const vnTriggers = [
		[/^ara.ara$/i, './src/vn/araara.opus', 'suara.opus'],
		[/^yamete/i, './src/vn/yamete.opus', 'suara.opus'],
		[/^baka/i, './src/vn/bakasong.mp3', 'bakasong.mp3'],
		[/chan/i, './src/vn/Onichan_1.oga', 'yaa.opus'],
		[/^dame$/i, './src/vn/dame.mp3', 'suara.opus'],
		[/^rawr$/i, './src/vn/rawr.opus', 'suara.opus'],
	];
	for (const [regex, vnPath, fname] of vnTriggers) {
		if (regex.test(m.text) && fs.existsSync(vnPath)) {
			this.sendFile(m.chat, vnPath, fname, null, m, true, { ephemeralExpiration: 86400 });
		}
	}

	if (!m.isGroup) {
		if (/[a-z]/i.test(m.text)) {
			if (m.fromMe) {
				chats.pc = Date.now();
				return;
			}
			if (!global.db.data.chats[m.sender]) global.db.data.chats[m.sender] = {};
			let chatSender = global.db.data.chats[m.sender];
			if (Date.now() - (chatSender.pc || 0) >= 43200000) {
				chatSender.pc = Date.now();
				chatSender.faham = true;
				let msgText = `Hai, ${global.ucap()}\n${banned ? '_*Kamu telah di banned/dilarang menggunakan bot!*_\n_Hubungi Owner untuk membuka banned_\n' : ''}\nSilahkan gunakan Bot dengan sebaik mungkin\nDilarang spam, telfon, ddos\nJika ada yang ditanyakan silahkan hubungi Owner\n\n${teks2}`;
				let mentions = conn.parseMention ? conn.parseMention(teks2) : [];
				conn.reply(m.chat, msgText, m, { contextInfo: { mentionedJid: mentions } });
			}
		}

		if (
			((this.user.jid == global.conn.user.jid && m.mtype === 'groupInviteMessage') || m.text.includes('https://chat') || m.text.startsWith('Buka tautan ini')) &&
			!m.isBaileys &&
			!m.isGroup &&
			!isOwner
		) {
			this.reply(
				m.chat,
				`╔═〘 Invite Bot ke Grup 〙
║ *Harga Sewa Bot* :
╟ Rp. 10.000 / bulan
╟ ( Qris-Dana-GO-Pay-Shoopepay )
╟ Khusus Via pulsa Rp. 15.000
║
╟ Hubungi Owner
╚════`.trim(),
				m,
				{ contextInfo: { mentionedJid: [getPrimaryOwnerNum() + '@s.whatsapp.net'] } }
			);
		}
	}

	if (setting.autoreact && !chats.isBanned) {
		if (m.text && m.text.length > 25) {
			this.sendMessage(m.chat, {
				react: {
					text: this.pickRandom(['🌷', '🏵️', '🌠', '🐱', '🦄', '🐬', '🐥', '🐠', '⛲', '🏝️']),
					key: m.key,
				},
			});
		}
	}

	if (setting.backup) {
		if (Date.now() - (setting.backupDB || 0) > 1000 * 60 * 60) {
			setting.backupDB = Date.now();
			const ownerJid = getPrimaryOwnerNum() + '@s.whatsapp.net';
			const dateStr = new Date().toLocaleDateString('id', { day: 'numeric', month: 'long', year: 'numeric' });
			try {
				const backup = await createDatabaseBackup(global.db?.sqlite);
				const fileBuffer = fs.readFileSync(backup.path);
				const sizeKb = (backup.size / 1024).toFixed(2);
				await conn.sendMessage(ownerJid, {
					document: fileBuffer,
					mimetype: 'application/vnd.sqlite3',
					fileName: backup.filename,
					caption: `📦 *Auto Backup Database SQLite*\n📅 Tanggal: ${dateStr}\n📁 Ukuran: ${sizeKb} KB\n\n_File database otomatis dikirim untuk menjaga keamanan data._`,
				});
				try {
					fs.unlinkSync(backup.path);
				} catch {}
			} catch (err) {
				console.error('[AutoBackup DB Error]', err);
				await conn.reply(ownerJid, `❌ Gagal melakukan backup database otomatis:\n${err.message}`, null);
			}
		}
	}

	if (setting.backupsc) {
		if (Date.now() - (setting.backupSc || 0) > 1000 * 60 * 60) {
			setting.backupSc = Date.now();
			const ownerJid = getPrimaryOwnerNum() + '@s.whatsapp.net';
			const dateStr = new Date().toLocaleDateString('id', { day: 'numeric', month: 'long', year: 'numeric' });
			try {
				await conn.reply(ownerJid, `⏳ *Auto Backup Script*\nMemulai kompresi script ke format zip...`, null);
				const backup = await createScriptBackup();
				const fileBuffer = fs.readFileSync(backup.path);
				const sizeMb = (backup.size / (1024 * 1024)).toFixed(2);
				await conn.sendMessage(ownerJid, {
					document: fileBuffer,
					mimetype: 'application/zip',
					fileName: backup.filename,
					caption: `📦 *Auto Backup Script Elaina-MD*\n📅 Tanggal: ${dateStr}\n📁 Ukuran: ${sizeMb} MB\n\n_Folder node_modules, .git, dan tmp telah diabaikan._`,
				});
				try {
					fs.unlinkSync(backup.path);
				} catch {}
			} catch (err) {
				console.error('[AutoBackup SC Error]', err);
				await conn.reply(ownerJid, `❌ Gagal melakukan backup script otomatis:\n${err.message}`, null);
			}
		}
	}
};

export default handler;
