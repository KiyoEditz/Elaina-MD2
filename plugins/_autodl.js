// [NOTE] TikTok, Instagram, dan YouTube sudah menggunakan downloader lokal (tiktokdl & yt-dlp).
import fs from 'fs';
import path from 'path';
import { tiktokdl } from 'tiktokdl';
import {
	downloadYtVideo,
	extractYoutubeUrl,
	sanitizeFilename,
	WA_INLINE_VIDEO_LIMIT,
} from '../lib/ytdl.js';
import { downloadIgMedia, extractInstagramUrl } from '../lib/igdl.js';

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

	// Instagram auto-downloader (yt-dlp, selalu resolusi tertinggi tanpa opsi audio)
	const igUrl = extractInstagramUrl(m.text);
	if (igUrl) {
		// Biarkan perintah eksplisit (.ig / .igdl / .instagram) ditangani oleh plugins/downloader-ig.js
		if (/^[^\w\s]?(igdl|ig|instagram)2?\b/i.test(m.text.trim())) {
			return;
		}
		let igResult = null;
		try {
			await m.reply(acc);
			igResult = await downloadIgMedia(igUrl);
			if (!igResult?.items?.length) return;

			for (const item of igResult.items) {
				if (item.type === 'image' && (item.filePath || item.imageUrl)) {
					const imgSource = item.filePath ? fs.readFileSync(item.filePath) : item.imageUrl;
					const safeImgName = `${sanitizeFilename(item.title)}_${item.quality}.jpg`;
					await conn.sendFile(
						m.chat,
						imgSource,
						safeImgName,
						`*${item.title}*\n_${item.resolution}${item.size > 0 ? ` • ${item.sizeText}` : ''}_`,
						m,
						null,
						{ asDocument: user.useDocument || false }
					);
					continue;
				}
				if (!item.filePath) continue;
				const ext = (path.extname(item.filePath) || '.mp4').toLowerCase();
				const safeName = `${sanitizeFilename(item.title)}_${item.quality}${ext}`;
				const asDoc =
					item.size > WA_INLINE_VIDEO_LIMIT ||
					ext !== '.mp4' ||
					((isPrems || isOwner) && Boolean(user.useDocument));

				await conn.sendFile(
					m.chat,
					fs.readFileSync(item.filePath),
					safeName,
					`*${item.title}*\n_${item.resolution} • ${item.sizeText}_`,
					m,
					null,
					{ asDocument: asDoc }
				);
			}
			return true;
		} catch (e) {
			console.error('[_autodl ig error]', e.message);
		} finally {
			if (igResult?.cleanup) igResult.cleanup();
		}
	}

	// YouTube auto-downloader (yt-dlp, selalu resolusi tertinggi tanpa opsi audio)
	const ytUrl = extractYoutubeUrl(m.text);
	if (ytUrl) {
		// Biarkan perintah eksplisit (.yt / .ytv / .ytmp4 / .yta / .ytmp3 / .youtube / .play) ditangani oleh plugin masing-masing
		if (/^[^\w\s]?(?:y(?:ou)?t(?:ube)?(?:v|a|mp4|mp3)?|play)\s+/i.test(m.text.trim())) {
			return;
		}
		let result = null;
		try {
			await m.reply(acc);
			result = await downloadYtVideo(ytUrl, 'highest');
			const ext = (path.extname(result.filePath) || '.mp4').toLowerCase();
			const mimetype = ext === '.mkv' ? 'video/x-matroska' : ext === '.webm' ? 'video/webm' : 'video/mp4';
			const safeName = `${sanitizeFilename(result.title)}_${result.quality}${ext}`;
			const asDoc =
				result.size > WA_INLINE_VIDEO_LIMIT ||
				ext !== '.mp4' ||
				((isPrems || isOwner) && Boolean(user.useDocument));
			const capt =
				`*${result.title}*\n_${result.resolution} • ${result.sizeText}_` +
				(result.size > WA_INLINE_VIDEO_LIMIT
					? `\n_File > 64 MB, dikirim sebagai dokumen agar resolusi tetap utuh._`
					: '');

			if (asDoc) {
				await conn.sendMessage(
					m.chat,
					{
						document: { url: result.filePath },
						mimetype,
						fileName: safeName,
						caption: capt,
					},
					{ quoted: m }
				);
			} else {
				await conn.sendMessage(
					m.chat,
					{
						video: { url: result.filePath },
						caption: capt,
						mimetype,
						fileName: safeName,
					},
					{ quoted: m }
				);
			}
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
