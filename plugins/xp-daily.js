import fs from 'fs';
import levelling from '../lib/levelling.js';

const free = 500;
const prem = 200000;

function loadRedeemData() {
	if (!fs.existsSync('src/code_redeem.json')) return null;
	try {
		return JSON.parse(fs.readFileSync('src/code_redeem.json', 'utf8'));
	} catch {
		return null;
	}
}

function pickRedeemCode(data, tier) {
	const pool = data?.group?.[tier];
	if (!Array.isArray(pool) || pool.length === 0) return false;
	return pool[Math.floor(Math.random() * pool.length)];
}

let handler = async (m, { conn, usedPrefix, isPrems, isMods, text, command }) => {
	let users = global.db.data.users[m.sender];
	if (!users) return;
	let { level = 0, exp = 0 } = users;
	let levelpast = levelling.findLevel(exp);
	let xp = Math.floor(((isPrems ? prem : free) * level) / 100 + free);
	let xpAfter = Math.floor(((isPrems ? prem : free) * levelpast) / 100 + free);
	let cooldown = isPrems || isMods ? 86400000 : 43200000;
	let time = (users.lastclaim || 0) + cooldown;
	let kode = /kode/i.test(text || '');

	if (kode) {
		if (m.isGroup) throw `_Hanya bisa klaim kode di chat Pribadi_`;
		let data = loadRedeemData();
		if (!data) throw `Data kode redeem belum tersedia.`;
		let timecode = (users.lastclaim_code || 0) + 86400000 * 2;
		if (Date.now() - (users.lastclaim_code || 0) < 86400000 * 2) {
			throw `_Kamu sudah mengklaim kode redeem group gratis_\ntunggu selama ${conn.msToDate(timecode - Date.now())} lagi\n\nKamu dapat klaim kode group gratis dalam 2 hari sekali`;
		}
		let usedList = Array.isArray(data.used) ? data.used : [];
		let code = pickRedeemCode(data, 'trial');
		let guard = 0;
		while (code && usedList.includes(code) && guard < 200) {
			code = pickRedeemCode(data, 'trial');
			guard++;
		}
		if (!code) throw `Stok kode aktivasi trial sedang habis. Hubungi owner.`;
		await m.reply(
			`*Jenis:* ${text}\n\n_Cara menggunakan:_\nSalin kode di bawah ini\nTempelkan di group yang ingin kamu aktifkan bot nya\n\n*Note : pastikan Bot sudah ditambahkan ke group kamu*\n\nJika kamu ingin mendapatkan kode aktivasi dengan masa aktif lebih banyak, silahkan ketik _*.premium*_ atau hubungi .owner`
		);
		await m.reply(`${usedPrefix}use ${code}`);
		users.lastclaim_code = Date.now();
		return;
	}

	if (Date.now() - (users.lastclaim || 0) < cooldown) {
		throw `Kamu sudah mengklaim klaim harian hari ini\ntunggu selama ${conn.msToDate(time - Date.now())} lagi`;
	}

	if (!users.autolevelup && !/now/i.test(command) && levelling.canLevelUp(level, exp, global.multiplier)) {
		return conn.reply(
			m.chat,
			`_Kamu memiliki XP yang cukup untuk menaikan level_ *${level} - ${levelpast}*\n\nNaikkan level! kamu akan dapat lebih banyak XP setiap claim harian (ketik ${usedPrefix}levelup)\n\nClaim sekarang : ${xp}\nClaim setelah naik level : ${xpAfter}\natau claim biasa (ketik ${usedPrefix}claimnow)`,
			m
		);
	}

	if (isPrems) users.limit = (users.limit || 0) + 10;
	users.exp = (users.exp || 0) + xp;
	users.lastclaim = Date.now();
	m.reply(`+${xp} XP${isPrems ? '\n+10 Limit' : ''}`);
};

handler.help = ['claim', 'claim kode', 'daily', 'dailynow'];
handler.tags = ['xp'];
handler.command = /^(daily|claim(daily)?)(now)?$/i;

export default handler;
