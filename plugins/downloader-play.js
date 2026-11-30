// [NOTE] Plugin ini menggunakan API pihak ketiga (api.betabotz.eu.org, api.siputzx.my.id, ab-ytdlv2.abrahamdw882.workers.dev).
// Jika endpoint error/offline/limit, perbarui ke scraper lokal atau ganti endpoint alternatif.
import axios from 'axios';
import yts from 'yt-search';

function formatViews(views) {
	if (views >= 1000000) return (views / 1000000).toFixed(1) + 'M';
	if (views >= 1000) return (views / 1000).toFixed(1) + 'K';
	return String(views || 0);
}

let handler = async (m, { conn, text, usedPrefix, command }) => {
	if (!text) return m.reply(`*Contoh:* ${usedPrefix}${command} Metamorphosis Slowed`);

	await conn.sendMessage(m.chat, { react: { text: '🕒', key: m.key } });

	try {
		const results = await yts(text);
		const video = results?.videos?.[0];
		if (!video) throw new Error('Lagu tidak ditemukan di YouTube.');

		const { title, videoId, url, timestamp, ago, views, description, thumbnail } = video;
		const infoText = `╭─ •  *P L A Y*\n│ ◦ *Title*: ${title}\n│ ◦ *Duration*: ${timestamp}\n│ ◦ *Upload*: ${ago}\n│ ◦ *Views*: ${formatViews(views)}\n│ ◦ *ID*: ${videoId}\n╰──── •\n${global.set?.footer || global.wm || ''}`;

		await conn.sendMessage(
			m.chat,
			{
				text: infoText,
				contextInfo: {
					mentionedJid: [m.sender],
					externalAdReply: {
						title: 'P L A Y',
						body: description || title,
						mediaType: 1,
						previewType: 0,
						renderLargerThumbnail: true,
						thumbnailUrl: thumbnail,
						sourceUrl: url,
					},
				},
			},
			{ quoted: m }
		);

		let mp3Url = null;
		const lannKey = global.lannYta || global.lann || process.env.BETABOTZ_API_KEY || '';
		const endpoints = [
			async () => {
				const res = await axios.get(`https://api.betabotz.eu.org/api/download/ytmp3?url=${encodeURIComponent(url)}&apikey=${lannKey}`, { timeout: 15000 });
				return res.data?.result?.mp3;
			},
			async () => {
				const res = await axios.get(`https://ab-ytdlv2.abrahamdw882.workers.dev/?url=${encodeURIComponent(url)}&format=mp3`, { timeout: 15000 });
				return res.data?.data?.downloadUrl;
			},
			async () => {
				const res = await axios.get(`https://api.siputzx.my.id/api/d/youtube?url=${encodeURIComponent(url)}`, { timeout: 15000 });
				return res.data?.data?.mp3 || res.data?.data?.dl;
			},
		];

		for (const getter of endpoints) {
			try {
				mp3Url = await getter();
				if (mp3Url) break;
			} catch {}
		}

		if (!mp3Url) throw new Error('Semua server audio YouTube sedang tidak merespon.');

		const safeTitle = title.replace(/[\\/:*?"<>|]/g, '_');
		await conn.sendMessage(
			m.chat,
			{
				audio: { url: mp3Url },
				mimetype: 'audio/mpeg',
				fileName: `${safeTitle}.mp3`,
			},
			{ quoted: m }
		);
		await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } });
	} catch (e) {
		console.error(e);
		await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } });
		m.reply(`Terjadi kesalahan saat mencari/mengunduh lagu: ${e.message || e}`);
	}
};

handler.command = handler.help = ['play', 'song'];
handler.tags = ['downloader', 'media'];
handler.premium = false;
handler.limit = false;

export default handler;
