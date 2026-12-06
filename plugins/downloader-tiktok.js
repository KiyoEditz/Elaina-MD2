import axios from 'axios';
import { tiktokdl } from 'tiktokdl';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function normalizeTikwmUrl(raw) {
	if (!raw || typeof raw !== 'string') return '';
	if (raw.startsWith('/')) return `https://www.tikwm.com${raw}`;
	return raw.replace(/([^:]\/)\/+/g, '$1');
}

async function fetchTikTokMedia(url) {
	// 1. Utama: TikWM API langsung (mendukung HD MP4, photo slide/images, musik, dan judul)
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
			const images = Array.isArray(d.images) ? d.images.map(normalizeTikwmUrl).filter(Boolean) : [];
			const video = normalizeTikwmUrl(d.hdplay || d.play || '');
			const music = normalizeTikwmUrl(d.music || d.music_info?.play || '');
			return {
				title: d.title || '',
				author: d.author?.nickname || d.author?.unique_id || '',
				video,
				music,
				images,
			};
		}
	} catch (err) {
		console.warn('[TIKTOK] TikWM API gagal, fallback ke tiktokdl:', err.message);
	}

	// 2. Cadangan: package tiktokdl
	const res = await tiktokdl(url);
	if (!res || (!res.video && !(res.images && res.images.length))) {
		throw new Error('Gagal mengambil media dari URL TikTok tersebut.');
	}
	return {
		title: res.title || '',
		author: '',
		video: normalizeTikwmUrl(res.video || ''),
		music: normalizeTikwmUrl(res.music || ''),
		images: Array.isArray(res.images) ? res.images.map(normalizeTikwmUrl).filter(Boolean) : [],
	};
}

let handler = async (m, { conn, args, usedPrefix, command }) => {
	if (!args[0]) {
		throw `Masukkan URL!\n\nContoh:\n${usedPrefix + command} https://vt.tiktok.com/ZSFNnpxvP/`;
	}

	const inputUrl = args[0].trim();
	if (!/tiktok\.com|vt\.tiktok|vm\.tiktok/i.test(inputUrl)) {
		throw 'Berikan URL dari TikTok yang valid!';
	}

	await conn.reply(m.chat, global.wait || '_*Sedang diproses, mohon tunggu...*_', m);

	try {
		const { video, music, images, title, author } = await fetchTikTokMedia(inputUrl);
		const senderJid = (conn?.getJid ? conn.getJid(m.sender) : m.sender) || m.sender;
		const useDocument = global.db?.data?.users?.[senderJid]?.useDocument || false;

		// Jika konten berupa slide gambar / foto
		if (images && images.length > 0) {
			for (let i = 0; i < images.length; i++) {
				const caption =
					i === 0
						? `*TikTok Slide Downloader* (${images.length} foto)` +
							`${author ? `\n*Author:* ${author}` : ''}` +
							`${title ? `\n*Judul:* ${title}` : ''}`
						: '';
				const imgUrl = images[i];
				if (useDocument) {
					await conn.sendMessage(
						m.chat,
						{
							document: { url: imgUrl },
							mimetype: 'image/jpeg',
							fileName: `tiktok_${i + 1}.jpg`,
							caption,
						},
						{ quoted: m }
					);
				} else {
					await conn.sendMessage(
						m.chat,
						{
							image: { url: imgUrl },
							caption,
						},
						{ quoted: m }
					);
				}
			}
		} else if (video) {
			// Jika konten berupa video
			const caption =
				`*TikTok Video Downloader*` +
				`${author ? `\n\n*Author:* ${author}` : ''}` +
				`${title ? `\n*Judul:* ${title}` : ''}`;
			if (useDocument) {
				await conn.sendMessage(
					m.chat,
					{
						document: { url: video },
						mimetype: 'video/mp4',
						fileName: 'tiktok.mp4',
						caption,
					},
					{ quoted: m }
				);
			} else {
				await conn.sendMessage(
					m.chat,
					{
						video: { url: video },
						caption,
						mimetype: 'video/mp4',
					},
					{ quoted: m }
				);
			}
		} else {
			throw 'Tidak dapat menemukan media dari URL tersebut.';
		}

		// Mengirim audio / musik jika tersedia
		if (music) {
			try {
				if (useDocument) {
					await conn.sendMessage(
						m.chat,
						{
							document: { url: music },
							mimetype: 'audio/mpeg',
							fileName: 'lagu.mp3',
						},
						{ quoted: m }
					);
				} else {
					await conn.sendMessage(
						m.chat,
						{
							audio: { url: music },
							mimetype: 'audio/mpeg',
							fileName: 'lagu.mp3',
						},
						{ quoted: m }
					);
				}
			} catch (audioErr) {
				console.warn('[TIKTOK] Gagal kirim audio tambahan:', audioErr.message);
			}
		}
	} catch (e) {
		console.error('[TIKTOK] Error:', e);
		throw typeof e === 'string'
			? e
			: `Error: ${e?.message || global.eror || 'Terjadi kesalahan saat memproses unduhan TikTok'}`;
	}
};

handler.help = ['tiktok <url>', 'tt <url>'];
handler.command = /^(tiktok|tt)$/i;
handler.tags = ['downloader'];
handler.limit = true;
handler.group = false;
handler.premium = false;

export default handler;
