import path from 'path';
import {
	downloadYtVideo,
	extractYoutubeUrl,
	normalizeQuality,
	sanitizeFilename,
	WA_INLINE_VIDEO_LIMIT,
} from '../lib/ytdl.js';

let handler = async (m, { conn, text, args, usedPrefix, command }) => {
	const defaultQ = global.ytDefaultQuality || 1080;
	const defaultLabel = defaultQ === 'highest' ? 'highest (tertinggi)' : `${defaultQ}p`;
	if (!text) {
		throw (
			`Masukkan URL YouTube!\n\n` +
			`Contoh:\n` +
			`• ${usedPrefix + command} https://youtu.be/4rDOsvzTicY\n` +
			`• ${usedPrefix + command} https://youtu.be/4rDOsvzTicY 1080\n` +
			`• ${usedPrefix + command} https://youtu.be/4rDOsvzTicY 4k\n` +
			`• ${usedPrefix + command} https://youtu.be/4rDOsvzTicY highest\n\n` +
			`Resolusi tersedia: 360p, 480p, 720p, 1080p, 1440p (2K), 2160p (4K), 4320p (8K), *highest* (resolusi tertinggi yang tersedia)\n` +
			`Default: *${defaultLabel}*`
		);
	}

	const ytUrl = extractYoutubeUrl(text);
	if (!ytUrl) {
		throw `URL YouTube tidak valid!\n\nContoh:\n${usedPrefix + command} https://youtu.be/4rDOsvzTicY highest`;
	}

	// Cari argumen kualitas selain URL (mendukung `.ytv <url> highest` maupun `.ytv highest <url>`)
	const qualityArg = (args || []).find(
		(a) =>
			!/^https?:\/\//i.test(a) &&
			/^(360|480|720|1080|1440|2160|4320|hd|fhd|fullhd|qhd|2k|4k|8k|uhd|highest|max|best|tertinggi|ori|original)p?$/i.test(a)
	);
	const targetQuality = normalizeQuality(qualityArg, defaultQ);
	const targetLabel = targetQuality === 'highest' ? 'highest (resolusi tertinggi)' : `${targetQuality}p`;

	await m.reply(`_Sedang mengunduh video YouTube (*${targetLabel}*), mohon tunggu..._`);

	let result = null;
	try {
		result = await downloadYtVideo(ytUrl, targetQuality);
		const senderJid = (conn?.getJid ? conn.getJid(m.sender) : m.sender) || m.sender;
		const user = global.db?.data?.users?.[senderJid] || global.db?.data?.users?.[m.sender] || {};
		const sendAsDoc = Boolean(user.useDocument) || result.size > WA_INLINE_VIDEO_LIMIT;
		const ext = (path.extname(result.filePath) || '.mp4').toLowerCase();
		const mimetype = ext === '.mkv' ? 'video/x-matroska' : ext === '.webm' ? 'video/webm' : 'video/mp4';
		const safeName = `${sanitizeFilename(result.title)}_${result.quality}${ext}`;

		const capt =
			`╭──── 〔 YOUTUBE VIDEO 〕 ─⬣\n` +
			` ⬡ *Title* : ${result.title}\n` +
			` ⬡ *Channel* : ${result.author}\n` +
			` ⬡ *Quality* : ${result.resolution}\n` +
			` ⬡ *Duration* : ${result.durationText}\n` +
			` ⬡ *Size* : ${result.sizeText}\n` +
			` ⬡ *Link* : ${result.url}\n` +
			`╰────────⬣` +
			(result.size > WA_INLINE_VIDEO_LIMIT ? `\n_File > 64 MB, dikirim sebagai dokumen agar resolusi tetap utuh._` : '');

		if (sendAsDoc || ext !== '.mp4') {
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
	} catch (e) {
		console.error('[downloader-ytv]', e);
		m.reply(`*Error:* ${e.message || e}`);
	} finally {
		if (result?.cleanup) result.cleanup();
	}
};

handler.help = ['ytmp4 <url> [resolusi]', 'ytv <url> [resolusi]'];
handler.command = /^y(ou)?t(ube)?(v|mp4)?$/i;
handler.tags = ['downloader'];
handler.limit = true;

export default handler;
