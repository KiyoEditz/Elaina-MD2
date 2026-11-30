import axios from 'axios';

let handler = async (m, { conn, text, usedPrefix, command }) => {
	if (!text) throw `Contoh penggunaan ${usedPrefix}${command} Minecraft`;
	try {
		let data = null;
		for (const lang of ['id', 'en']) {
			try {
				const res = await axios.get(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(text.trim())}`, {
					headers: { 'User-Agent': 'Elaina-MD-Bot/2.0' },
					timeout: 10000,
				});
				if (res.data?.extract) {
					data = res.data;
					break;
				}
			} catch {}
		}
		if (!data) throw new Error(`Artikel "${text}" tidak ditemukan di Wikipedia.`);

		const caption = `*${data.title}*\n\n${data.extract}\n\n🔗 ${data.content_urls?.desktop?.page || ''}`.trim();
		if (data.thumbnail?.source) {
			await conn.sendFile(m.chat, data.thumbnail.source, 'wiki.jpg', caption, m);
		} else {
			await m.reply(caption);
		}
	} catch (e) {
		throw `Gagal mengambil artikel Wikipedia: ${e.message || e}`;
	}
};

handler.help = ['wikipedia <apa>'];
handler.tags = ['internet'];
handler.command = /^(wiki|wikipedia)$/i;

export default handler;
