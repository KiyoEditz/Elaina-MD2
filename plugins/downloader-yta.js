import { downloadYtAudio, extractYoutubeUrl, sanitizeFilename } from '../lib/ytdl.js';

let handler = async (m, { conn, text, usedPrefix, command }) => {
	if (!text) {
		throw `Masukkan URL YouTube!\n\nContoh:\n${usedPrefix + command} https://youtu.be/4rDOsvzTicY`;
	}

	const ytUrl = extractYoutubeUrl(text);
	if (!ytUrl) {
		throw `URL YouTube tidak valid!\n\nContoh:\n${usedPrefix + command} https://youtu.be/4rDOsvzTicY`;
	}

	await m.reply(global.wait || '_Sedang mengunduh audio YouTube, mohon tunggu..._');

	let result = null;
	try {
		result = await downloadYtAudio(ytUrl);
		const senderJid = (conn?.getJid ? conn.getJid(m.sender) : m.sender) || m.sender;
		const user = global.db?.data?.users?.[senderJid] || global.db?.data?.users?.[m.sender] || {};
		const safeName = `${sanitizeFilename(result.title)}.mp3`;

		const caption =
			`╭──── 〔 YOUTUBE AUDIO 〕 ─⬣\n` +
			` ⬡ *Title* : ${result.title}\n` +
			` ⬡ *Channel* : ${result.author}\n` +
			` ⬡ *Duration* : ${result.durationText}\n` +
			` ⬡ *Size* : ${result.sizeText}\n` +
			` ⬡ *Link* : ${result.url}\n` +
			`╰────────⬣`;

		if (result.thumbnail) {
			await conn
				.sendMessage(
					m.chat,
					{
						image: { url: result.thumbnail },
						caption,
					},
					{ quoted: m }
				)
				.catch(() => {});
		}

		if (user.useDocument) {
			await conn.sendMessage(
				m.chat,
				{
					document: { url: result.filePath },
					mimetype: 'audio/mpeg',
					fileName: safeName,
				},
				{ quoted: m }
			);
		} else {
			await conn.sendMessage(
				m.chat,
				{
					audio: { url: result.filePath },
					mimetype: 'audio/mpeg',
					fileName: safeName,
				},
				{ quoted: m }
			);
		}
	} catch (e) {
		console.error('[downloader-yta]', e);
		m.reply(`*Error:* ${e.message || e}`);
	} finally {
		if (result?.cleanup) result.cleanup();
	}
};

handler.help = ['ytmp3 <url>', 'yta <url>'];
handler.command = /^yt(a|mp3)$/i;
handler.tags = ['downloader'];
handler.limit = true;

export default handler;
