import axios from 'axios';

const UA = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

async function getTwitterVideos(username, tweetId) {
	// 1. Utama: FxTwitter API (sudah teruji berhasil)
	try {
		const { data } = await axios.get(`https://api.fxtwitter.com/${username}/status/${tweetId}`, {
			headers: { 'User-Agent': UA },
			timeout: 15000,
		});

		const videos = data?.tweet?.media?.videos || [];
		if (videos.length > 0) {
			return videos.map((v) => ({
				quality: v.width && v.height ? `${v.width}x${v.height}` : 'HD MP4',
				downloadUrl: v.url,
			}));
		}
	} catch (err) {
		if (err.response?.status === 404) return [];
	}

	// 2. Cadangan: VxTwitter API jika FxTwitter sedang gangguan
	try {
		const { data } = await axios.get(`https://api.vxtwitter.com/${username}/status/${tweetId}`, {
			headers: { 'User-Agent': UA },
			timeout: 15000,
		});

		return (data?.media_extended || [])
			.filter((item) => item.type === 'video' || item.type === 'gif')
			.map((v) => ({
				quality: v.size?.width && v.size?.height ? `${v.size.width}x${v.size.height}` : 'HD MP4',
				downloadUrl: v.url,
			}));
	} catch {
		return [];
	}
}

const handler = async (m, { conn, args, usedPrefix, command }) => {
	if (!args[0]) {
		return m.reply(`Masukkan URL X (Twitter)\n\n*Contoh:* ${usedPrefix + command} https://x.com/user/status/123456789`);
	}

	const match = args[0].match(/^https?:\/\/(?:www\.|mobile\.)?(?:twitter\.com|x\.com)\/([a-zA-Z0-9_]+)\/status\/(\d+)/i);
	if (!match) {
		return m.reply('Berikan URL dari X (Twitter) yang valid.');
	}

	const [, username, tweetId] = match;
	await m.reply('*Tunggu sebentar, sedang memproses...*');

	try {
		const videoLinks = await getTwitterVideos(username, tweetId);

		if (videoLinks.length === 0) {
			return m.reply('Gagal mengambil video. Pastikan URL benar dan video bersifat publik.');
		}

		for (let i = 0; i < videoLinks.length; i++) {
			const item = videoLinks[i];
			const indexTag = videoLinks.length > 1 ? ` (${i + 1}/${videoLinks.length})` : '';
			const caption =
				`*Download Twitter/X*${indexTag}\n\n` +
				`*Quality:* ${item.quality}\n` +
				`*Source:* ${args[0]}`;

			await conn.sendMessage(
				m.chat,
				{
					video: { url: item.downloadUrl },
					mimetype: 'video/mp4',
					caption: caption.trim(),
				},
				{ quoted: m }
			);
		}
	} catch (error) {
		console.error(error);
		m.reply('Terjadi kesalahan saat memproses video Twitter.');
	}
};

handler.help = ['twitter <url>', 'x <url>'];
handler.tags = ['downloader'];
handler.command = /^(x|twitter|twdown)$/i;

export default handler;
