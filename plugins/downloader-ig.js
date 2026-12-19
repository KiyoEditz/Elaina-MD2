import path from 'path';
import {
	downloadIgMedia,
	extractInstagramUrl,
	sanitizeFilename,
	WA_INLINE_VIDEO_LIMIT,
} from '../lib/igdl.js';

const AUDIO_ARG_REGEX = /^(audio|mp3|m4a|sound|music)$/i;

const handler = async (m, { conn, text, args, usedPrefix, command }) => {
	if (!text) {
		return m.reply(
			`Masukkan URL Instagram!\n\n` +
				`Contoh:\n` +
				`• ${usedPrefix + command} https://www.instagram.com/reel/xxx\n` +
				`• ${usedPrefix + command} https://www.instagram.com/p/xxx\n` +
				`• ${usedPrefix + command} https://www.instagram.com/reel/xxx audio _(ekstrak audio MP3 saja)_`
		);
	}

	const igUrl = extractInstagramUrl(text);
	if (!igUrl) {
		return m.reply(
			`URL Instagram tidak valid!\n\nContoh:\n${usedPrefix + command} https://www.instagram.com/reel/xxx`
		);
	}

	const audioOnly = (args || []).some(
		(a) => !/^https?:\/\//i.test(a) && AUDIO_ARG_REGEX.test(a.trim())
	);

	await conn.sendMessage(m.chat, {
		react: { text: '⏳', key: m.key },
	});

	let result = null;
	try {
		result = await downloadIgMedia(igUrl, { audioOnly });
		if (!result?.items?.length) {
			return m.reply('Gagal mengambil media. Pastikan akun tidak diprivat dan URL valid.');
		}

		const senderJid = (conn?.getJid ? conn.getJid(m.sender) : m.sender) || m.sender;
		const user = global.db?.data?.users?.[senderJid] || global.db?.data?.users?.[m.sender] || {};
		const total = result.items.length;

		for (let i = 0; i < total; i++) {
			const item = result.items[i];
			const idxTag = total > 1 ? ` (${i + 1}/${total})` : '';

			if (item.type === 'image' && (item.filePath || item.imageUrl)) {
				const capt =
					`╭──── 〔 INSTAGRAM PHOTO${idxTag} 〕 ─⬣\n` +
					` ⬡ *Author* : ${item.author}\n` +
					` ⬡ *Title* : ${item.title}\n` +
					` ⬡ *Quality* : ${item.resolution}\n` +
					(item.size > 0 ? ` ⬡ *Size* : ${item.sizeText}\n` : '') +
					` ⬡ *Link* : ${result.url}\n` +
					`╰────────⬣`;
				const mediaSource = { url: item.filePath || item.imageUrl };
				if (user.useDocument && item.filePath) {
					await conn.sendMessage(
						m.chat,
						{
							document: mediaSource,
							mimetype: 'image/jpeg',
							fileName: `${sanitizeFilename(item.title)}_${item.quality}.jpg`,
							caption: capt,
						},
						{ quoted: m }
					);
				} else {
					await conn.sendMessage(
						m.chat,
						{
							image: mediaSource,
							caption: capt,
						},
						{ quoted: m }
					);
				}
				continue;
			}

			if (item.type === 'audio' && item.filePath) {
				const ext = (path.extname(item.filePath) || '.mp3').toLowerCase();
				const safeName = `${sanitizeFilename(item.title)}_audio${ext}`;
				await conn.sendMessage(
					m.chat,
					{
						audio: { url: item.filePath },
						mimetype: ext === '.m4a' ? 'audio/mp4' : 'audio/mpeg',
						ptt: false,
						...(item.duration > 0 ? { seconds: Math.max(1, Math.round(item.duration)) } : {}),
						fileName: safeName,
					},
					{ quoted: m }
				);
				continue;
			}

			const ext = (path.extname(item.filePath) || '.mp4').toLowerCase();
			const mimetype = ext === '.mkv' ? 'video/x-matroska' : ext === '.webm' ? 'video/webm' : 'video/mp4';
			const safeName = `${sanitizeFilename(item.title)}_${item.quality}${ext}`;
			const sendAsDoc = Boolean(user.useDocument) || item.size > WA_INLINE_VIDEO_LIMIT || ext !== '.mp4';

			const capt =
				`╭──── 〔 INSTAGRAM VIDEO${idxTag} 〕 ─⬣\n` +
				` ⬡ *Author* : ${item.author}\n` +
				` ⬡ *Title* : ${item.title}\n` +
				` ⬡ *Quality* : ${item.resolution}\n` +
				(item.duration > 0 ? ` ⬡ *Duration* : ${item.durationText}\n` : '') +
				` ⬡ *Size* : ${item.sizeText}\n` +
				` ⬡ *Link* : ${result.url}\n` +
				`╰────────⬣` +
				(item.size > WA_INLINE_VIDEO_LIMIT
					? `\n_File > 64 MB, dikirim sebagai dokumen agar resolusi tetap utuh._`
					: '');

			if (sendAsDoc) {
				await conn.sendMessage(
					m.chat,
					{
						document: { url: item.filePath },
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
						video: { url: item.filePath },
						caption: capt,
						mimetype,
						fileName: safeName,
					},
					{ quoted: m }
				);
			}
		}

		if (result.truncated) {
			await m.reply(`_Catatan: Postingan ini memiliki ${result.totalEntries} media, ditampilkan ${total} media pertama._`);
		}

		await conn.sendMessage(m.chat, {
			react: { text: '✔️', key: m.key },
		});
	} catch (e) {
		console.error('[downloader-ig]', e);
		await conn.sendMessage(m.chat, {
			react: { text: '❌', key: m.key },
		});
		m.reply(`Gagal mengunduh media Instagram!\n\n${e.message || e}`);
	} finally {
		if (result?.cleanup) result.cleanup();
	}
};

handler.command = ['igdl', 'ig', 'instagram'];
handler.tags = ['downloader'];
handler.help = ['ig <url> [audio]', 'igdl <url> [audio]'];
handler.premium = false;
handler.limit = false;

export default handler;
