// [NOTE] Bagian Instagram masih menggunakan API pihak ketiga (global.API('alya', ...)); TikTok & YouTube sudah memakai downloader lokal.
import fs from 'fs';
import { tiktokdl } from 'tiktokdl';
import {
	downloadYtVideo,
	extractYoutubeUrl,
	sanitizeFilename,
	WA_INLINE_VIDEO_LIMIT,
} from '../lib/ytdl.js';

const acc = 'Link accept';
const can_drop = 'Kamu bisa download link ini langsung tanpa harus menulis perintah!\nCukup langsung kirim link ke chat ini';

let handler = (m) => m;

handler.before = async function (m, { conn, isPrems, isOwner }) {
	const chat = global.db.data.chats[m.chat];
	const user = global.db.data.users[m.sender];
	if (!chat || !user || chat.isBanned || user.banned || m.isBaileys || !m.text) return;

	conn.autodl = conn.autodl || {};
	if (m.sender in conn.autodl) {
		delete conn.autodl[m.sender];
		return;
	}

	// TikTok auto-downloader
	if (/https?:\/\/(www\.|v(t|m)\.|t\.)?tiktok\.com/i.test(m.text)) {
		if (/^..?t(ik)?t(ok)?2? /i.test(m.text)) {
			return m.reply(can_drop);
		}
		try {
			const match = /https?:\/\/(www\.|v(t|m)\.|t\.)?tiktok\.com\/\S+/i.exec(m.text);
			if (!match) return;
			const link = match[0];
			await m.reply(acc);
			const tt = await tiktokdl(link);
			const { video, music } = tt || {};
			if (video) {
				await conn.sendFile(m.chat, video, Date.now() + '.mp4', '*TikTok Video Downloader*', m, null, {
					asDocument: user.useDocument || false,
				});
			}
			if (music) {
				await conn.sendFile(m.chat, music, Date.now() + '.mp3', '*TikTok Music Downloader*', m, null, {
					asDocument: user.useDocument || false,
				});
			}
			return true;
		} catch (e) {
			console.error('[_autodl tiktok error]', e.message);
		}
	}

	// Instagram auto-downloader
	if (/https?:\/\/(www\.)?instagram\.com\/(p|reel|tv)/i.test(m.text)) {
		if (/^..?(ig|instagram)2? /i.test(m.text)) {
			return m.reply(can_drop);
		}
		try {
			const match = /https?:\/\/(www\.)?instagram\.com\/(p|reel|tv)\/\S+/i.exec(m.text);
			if (!match) return;
			const link = match[0];
			await m.reply(acc);
			const ig = await fetch(global.API('alya', '/api/ig', { url: link }, 'apikey'), { signal: AbortSignal.timeout(15000) });
			const res = await ig.json();
			const vid = res?.data;
			if (!Array.isArray(vid) || !vid.length) return;

			await m.reply('_Sedang proses mengirim..._');
			for (const { type, url } of vid) {
				await conn.sendFile(m.chat, url, 'ig.' + (type === 'image' ? 'jpg' : 'mp4'), '', m, null, {
					asDocument: user.useDocument || false,
				});
			}
			return true;
		} catch (e) {
			console.error('[_autodl ig error]', e.message);
		}
	}

	// YouTube auto-downloader (yt-dlp resolusi tinggi + cookies dari config.js)
	const ytUrl = extractYoutubeUrl(m.text);
	if (ytUrl) {
		if (/^..?yt|^..?youtu/i.test(m.text)) {
			return m.reply(can_drop);
		}
		let result = null;
		try {
			await m.reply(acc);
			result = await downloadYtVideo(ytUrl, global.ytDefaultQuality || 1080);
			const safeName = `${sanitizeFilename(result.title)}_${result.quality}.mp4`;
			const asDoc =
				result.size > WA_INLINE_VIDEO_LIMIT ||
				((isPrems || isOwner) && Boolean(user.useDocument));

			await conn.sendFile(
				m.chat,
				fs.readFileSync(result.filePath),
				safeName,
				`*${result.title}*\n_${result.resolution} • ${result.sizeText}_`,
				m,
				null,
				{ asDocument: asDoc }
			);
			return true;
		} catch (e) {
			console.error('[_autodl yt error]', e.message);
		} finally {
			if (result?.cleanup) result.cleanup();
		}
	}

	delete conn.autodl[m.sender];
	return;
};

export default handler;
