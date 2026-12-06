import axios from 'axios';
import * as cheerio from 'cheerio';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function normalizeUrl(raw) {
	if (!raw || typeof raw !== 'string') return '';
	if (raw.startsWith('/')) return `https://www.tikwm.com${raw}`;
	return raw.replace(/([^:]\/)\/+/g, '$1');
}

async function fetchTikTokImages(url) {
	// 1. Utama: TikWM API (mendukung TikTok photo slide tanpa perlu token DLPanda)
	let isVideoOnly = false;
	try {
		const { data } = await axios.post(
			'https://www.tikwm.com/api/',
			new URLSearchParams({ url, hd: '1' }),
			{
				headers: {
					'User-Agent': UA,
					'Content-Type': 'application/x-www-form-urlencoded',
					Accept: 'application/json',
				},
				timeout: 20000,
			}
		);

		if (data?.code === 0 && data?.data) {
			const d = data.data;
			const images = Array.isArray(d.images) ? d.images.map(normalizeUrl).filter(Boolean) : [];
			if (images.length > 0) {
				return {
					images,
					title: d.title || '',
					author: d.author?.nickname || d.author?.unique_id || '',
					music: normalizeUrl(d.music || d.music_info?.play || ''),
				};
			}
			if (d.play || d.hdplay) {
				isVideoOnly = true;
			}
		}
	} catch (err) {
		console.warn('[TIKTOKIMG] TikWM API gagal:', err.message);
	}

	if (isVideoOnly) {
		throw new Error('URL tersebut berupa video TikTok (bukan slide foto). Gunakan perintah .tiktok <url> untuk mengunduh video.');
	}

	// 2. Cadangan: DLPanda (jika DLPANDA_TOKEN diisi)
	const dlpandaToken = global.dlpanda || process.env.DLPANDA_TOKEN || '';
	if (dlpandaToken) {
		const dlUrl = `https://dlpanda.com/id?url=${encodeURIComponent(url)}&token=${encodeURIComponent(dlpandaToken)}`;
		const response = await axios.get(dlUrl, {
			headers: { 'User-Agent': UA },
			timeout: 15000,
		});
		const $ = cheerio.load(response.data);
		const imgSrc = [];
		$('div.col-md-12 > img').each((_, element) => {
			const src = $(element).attr('src');
			if (src) imgSrc.push(src);
		});
		if (imgSrc.length > 0) {
			return { images: imgSrc, title: '', author: '', music: '' };
		}
	}

	return { images: [], title: '', author: '', music: '' };
}

let handler = async (m, { conn, text, command, usedPrefix }) => {
	if (!text) throw `Mana link TikTok-nya Kak?\nContoh: ${usedPrefix + command} https://vt.tiktok.com/xxxx/`;

	const inputUrl = text.trim().split(/\s+/)[0];
	if (!/tiktok\.com|vt\.tiktok|vm\.tiktok/i.test(inputUrl)) {
		throw 'Berikan URL TikTok yang valid!';
	}

	try {
		await m.reply('_Sedang memproses gambar TikTok..._');
		const { images, title, author, music } = await fetchTikTokImages(inputUrl);

		if (!images || images.length === 0) {
			throw 'Gambar/slide TikTok tidak ditemukan dari link tersebut. Pastikan postingan berupa foto/slide publik.';
		}

		for (let i = 0; i < images.length; i++) {
			const caption =
				i === 0
					? `*TikTok Slide* (${images.length} gambar)` +
						`${author ? `\n*Author:* ${author}` : ''}` +
						`${title ? `\n*Judul:* ${title}` : ''}`
					: '';
			await conn.sendFile(m.chat, images[i], `tiktok_slide_${i + 1}.jpg`, caption, m);
		}

		if (music) {
			try {
				await conn.sendMessage(
					m.chat,
					{
						audio: { url: music },
						mimetype: 'audio/mpeg',
						fileName: 'tiktok_slide.mp3',
					},
					{ quoted: m }
				);
			} catch (audioErr) {
				console.warn('[TIKTOKIMG] Gagal kirim audio slide:', audioErr.message);
			}
		}
	} catch (e) {
		console.error('[TIKTOKIMG] Error:', e);
		throw typeof e === 'string' ? e : `Error: ${e.message || e}`;
	}
};

handler.help = ['ttimg <url>', 'tiktokimg <url>'];
handler.tags = ['downloader'];
handler.command = /^(ttimg|tiktokimg)$/i;

export default handler;
