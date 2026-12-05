import fs from 'fs';
import {
	downloadYtVideo,
	extractYoutubeUrl,
	normalizeQuality,
	sanitizeFilename,
	WA_INLINE_VIDEO_LIMIT,
} from '../lib/ytdl.js';

let handler = async (m, { conn, text, args, usedPrefix, command }) => {
	const defaultQ = global.ytDefaultQuality || 1080;
	if (!text) {
		throw (
			`Masukkan URL YouTube!\n\n` +
			`Contoh:\n` +
			`• ${usedPrefix + command} https://youtu.be/4rDOsvzTicY\n` +
			`• ${usedPrefix + command} https://youtu.be/4rDOsvzTicY 1080\n` +
			`• ${usedPrefix + command} https://youtu.be/4rDOsvzTicY 4k\n\n` +
			`Resolusi tersedia: 360p, 480p, 720p, 1080p, 1440p (2K), 2160p (4K)\n` +
			`Default: *${defaultQ}p*`
		);
	}

	const ytUrl = extractYoutubeUrl(text);
	if (!ytUrl) {
		throw `URL YouTube tidak valid!\n\nContoh:\n${usedPrefix + command} https://youtu.be/4rDOsvzTicY 1080`;
	}

	// Cari argumen kualitas selain URL (mendukung `.ytv <url> 1080` maupun `.ytv 1080 <url>`)
	const qualityArg = (args || []).find((a) => !/^https?:\/\//i.test(a) && /^(360|480|720|1080|1440|2160|hd|fhd|fullhd|qhd|2k|4k|uhd)p?$/i.test(a));
	const targetQuality = normalizeQuality(qualityArg, defaultQ);

	await m.reply(global.wait || `_Sedang mengunduh video YouTube (${targetQuality}p), mohon tunggu..._`);

	let result = null;
	try {
		result = await downloadYtVideo(ytUrl, targetQuality);
		const user = global.db?.data?.users?.[m.sender] || {};
		const sendAsDoc = Boolean(user.useDocument) || result.size > WA_INLINE_VIDEO_LIMIT;
		const safeName = `${sanitizeFilename(result.title)}_${result.quality}.mp4`;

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

		if (sendAsDoc) {
			await conn.sendMessage(
				m.chat,
				{
					document: fs.readFileSync(result.filePath),
					mimetype: 'video/mp4',
					fileName: safeName,
					caption: capt,
				},
				{ quoted: m }
			);
		} else {
			await conn.sendMessage(
				m.chat,
				{
					video: fs.readFileSync(result.filePath),
					caption: capt,
					mimetype: 'video/mp4',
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
