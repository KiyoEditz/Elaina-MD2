import yts from 'yt-search';
import { downloadYtAudio, sanitizeFilename } from '../lib/ytdl.js';

function formatViews(views) {
	if (views >= 1000000) return (views / 1000000).toFixed(1) + 'M';
	if (views >= 1000) return (views / 1000).toFixed(1) + 'K';
	return String(views || 0);
}

let handler = async (m, { conn, text, usedPrefix, command }) => {
	if (!text) return m.reply(`*Contoh:* ${usedPrefix}${command} Metamorphosis Slowed`);

	await conn.sendMessage(m.chat, { react: { text: '🕒', key: m.key } });

	let result = null;
	try {
		const results = await yts(text);
		const video = results?.videos?.[0];
		if (!video) throw new Error('Lagu tidak ditemukan di YouTube.');

		const { title, videoId, url, timestamp, ago, views, thumbnail } = video;
		const footer = global.set?.footer || global.wm || '';
		const infoText = [
			'╭─ •  *🎵 P L A Y*',
			`│ ◦ *Title:* ${title}`,
			`│ ◦ *Duration:* ${timestamp}`,
			`│ ◦ *Upload:* ${ago}`,
			`│ ◦ *Views:* ${formatViews(views)}`,
			`│ ◦ *ID:* ${videoId}`,
			`│ ◦ *URL:* ${url}`,
			'╰──── •',
			...(footer ? [footer] : []),
		].join('\n');

		try {
			await conn.sendMessage(
				m.chat,
				{
					image: { url: thumbnail },
					caption: infoText,
					mentions: [m.sender],
				},
				{ quoted: m }
			);
		} catch (imgErr) {
			console.error('[downloader-play] gagal kirim thumbnail, fallback ke teks:', imgErr);
			await conn.sendMessage(
				m.chat,
				{
					text: infoText,
					mentions: [m.sender],
				},
				{ quoted: m }
			);
		}

		result = await downloadYtAudio(url);
		const safeTitle = sanitizeFilename(result.title || title);
		const senderJid = (conn?.getJid ? conn.getJid(m.sender) : m.sender) || m.sender;
		const user = global.db?.data?.users?.[senderJid] || global.db?.data?.users?.[m.sender] || {};

		if (user.useDocument) {
			await conn.sendMessage(
				m.chat,
				{
					document: { url: result.filePath },
					mimetype: 'audio/mpeg',
					fileName: `${safeTitle}.mp3`,
				},
				{ quoted: m }
			);
		} else {
			await conn.sendMessage(
				m.chat,
				{
					audio: { url: result.filePath },
					mimetype: 'audio/mpeg',
					fileName: `${safeTitle}.mp3`,
				},
				{ quoted: m }
			);
		}

		await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } });
	} catch (e) {
		console.error('[downloader-play]', e);
		await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } });
		m.reply(`Terjadi kesalahan saat mencari/mengunduh lagu: ${e.message || e}`);
	} finally {
		if (result?.cleanup) result.cleanup();
	}
};

handler.command = handler.help = ['play', 'song'];
handler.tags = ['downloader', 'media'];
handler.premium = false;
handler.limit = false;

export default handler;
