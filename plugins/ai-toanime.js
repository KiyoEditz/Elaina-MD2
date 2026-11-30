// [NOTE] Plugin ini menggunakan API pihak ketiga (api.betabotz.eu.org, api.lolhuman.xyz).
// Jika endpoint error/offline/limit, perbarui ke scraper lokal atau ganti endpoint alternatif.
import uploadImage from '../lib/uploadImage.js';

let handler = async (m, { conn, usedPrefix, command }) => {
	let q = m.quoted ? m.quoted : m;
	let mime = (q.msg || q).mimetype || '';

	if (!mime) return m.reply(`Kirim atau reply gambar dengan caption *${usedPrefix + command}*`);
	if (!/image\/(jpe?g|png|webp)/.test(mime)) return m.reply(`Format ${mime} tidak didukung! Hanya JPG/PNG.`);

	await conn.sendMessage(m.chat, { react: { text: '🕒', key: m.key } });
	m.reply(global.wait || '_*Sedang mengubah foto menjadi anime...*_');

	try {
		let media = await q.download();
		let url = await uploadImage(media);

		let lolkey = global.lolkey || global.APIKeys?.['https://api.lolhuman.xyz'] || global.APIKeys?.['http://api.lolhuman.xyz'] || process.env.LOLHUMAN_API_KEY || '';
		let res = await fetch(`https://api.lolhuman.xyz/api/imagetoanime?apikey=${lolkey}&img=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(15000) });

		if (!res.ok) {
			// Fallback ke Betabotz
			let lannKey = global.lann || global.APIKeys?.['https://api.betabotz.eu.org'] || process.env.BETABOTZ_API_KEY || '';
			res = await fetch(`https://api.betabotz.eu.org/api/maker/jadianime?url=${encodeURIComponent(url)}&apikey=${lannKey}`, { signal: AbortSignal.timeout(15000) });
		}

		if (!res.ok) throw new Error(`HTTP ${res.status}: Gagal memproses gambar anime.`);

		let buffer = Buffer.from(await res.arrayBuffer());
		await conn.sendFile(m.chat, buffer, 'anime.jpg', '✨ *Hasil Foto Jadi Anime*', m);
		await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } });
	} catch (e) {
		console.error(e);
		await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } });
		m.reply(`Gagal mengubah ke anime: ${e.message || e}`);
	}
};

handler.help = ['toanime', 'jadianime'];
handler.tags = ['ai', 'anime'];
handler.command = /^(toanime|jadianime|imganime)$/i;
handler.limit = true;

export default handler;
