import path from 'path';
import {
	downloadBilibiliMedia,
	extractBilibiliUrl,
	formatCount,
	sanitizeFilename,
	WA_INLINE_VIDEO_LIMIT,
} from '../lib/bilibili.js';

const AUDIO_ARG_REGEX = /^(audio|mp3|m4a|sound|music)$/i;

function formatPublishDate(ts) {
	const num = Number(ts);
	if (!Number.isFinite(num) || num <= 0) return '';
	try {
		return new Date(num * 1000).toLocaleDateString('id-ID', {
			day: '2-digit',
			month: 'short',
			year: 'numeric',
			timeZone: 'Asia/Jakarta',
		});
	} catch {
		return '';
	}
}

function buildCaption(res) {
	const header = res.platform === 'bilibili.tv' ? 'BSTATION / BILIBILI TV' : 'BILIBILI DOWNLOADER';
	const lines = [
		`╭──── 〔 ${header} 〕 ─⬣`,
		` ⬡ *Title* : ${res.title}`,
	];
	if (res.totalPages > 1) {
		lines.push(` ⬡ *Part* : ${res.page}/${res.totalPages}${res.partTitle ? ` — ${res.partTitle}` : ''}`);
	}
	lines.push(` ⬡ *Author* : ${res.author}`);
	if (res.category) lines.push(` ⬡ *Category* : ${res.category}`);
	const pubDate = formatPublishDate(res.pubdate);
	if (pubDate) lines.push(` ⬡ *Published* : ${pubDate}`);
	lines.push(` ⬡ *Quality* : ${res.resolution}`);
	if (res.duration > 0) lines.push(` ⬡ *Duration* : ${res.durationText}`);
	lines.push(` ⬡ *Size* : ${res.sizeText}`);

	if (res.stats) {
		lines.push(
			` ⬡ *Stats* : 👁️ ${formatCount(res.stats.view)} | 👍 ${formatCount(res.stats.like)} | 🪙 ${formatCount(res.stats.coin)} | ⭐ ${formatCount(res.stats.favorite)}`
		);
		lines.push(
			` ⬡ *Engage* : 💬 ${formatCount(res.stats.reply)} | ↗️ ${formatCount(res.stats.share)} | 🗯️ ${formatCount(res.stats.danmaku)}`
		);
	}
	if (Array.isArray(res.tags) && res.tags.length) {
		lines.push(` ⬡ *Tags* : ${res.tags.slice(0, 5).map((t) => `#${t}`).join(' ')}`);
	}
	lines.push(` ⬡ *Link* : ${res.url}`);
	lines.push(`╰────────⬣`);

	if (res.type === 'video' && res.size > WA_INLINE_VIDEO_LIMIT) {
		lines.push(`_File > 64 MB, dikirim sebagai dokumen agar resolusi tetap utuh._`);
	}
	return lines.join('\n');
}

const handler = async (m, { conn, text, args, usedPrefix, command }) => {
	if (!text) {
		return m.reply(
			`Masukkan URL Bilibili / BStation!\n\n` +
				`Contoh:\n` +
				`• ${usedPrefix + command} https://b23.tv/THy5RWe\n` +
				`• ${usedPrefix + command} https://www.bilibili.com/video/BV19naF66Ebs\n` +
				`• ${usedPrefix + command} https://www.bilibili.tv/id/video/4790000000000000\n` +
				`• ${usedPrefix + command} https://b23.tv/THy5RWe audio _(ekstrak audio MP3 saja)_`
		);
	}

	const biliUrl = extractBilibiliUrl(text);
	if (!biliUrl) {
		return m.reply(
			`URL Bilibili tidak valid! Mendukung link *bilibili.com*, *b23.tv*, dan *bilibili.tv*.\n\n` +
				`Contoh:\n${usedPrefix + command} https://b23.tv/THy5RWe`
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
		result = await downloadBilibiliMedia(biliUrl, { audioOnly });
		if (!result?.filePath) {
			return m.reply('Gagal mengunduh media Bilibili.');
		}

		const senderJid = (conn?.getJid ? conn.getJid(m.sender) : m.sender) || m.sender;
		const user = global.db?.data?.users?.[senderJid] || global.db?.data?.users?.[m.sender] || {};
		const caption = buildCaption(result);

		if (result.type === 'audio') {
			const safeName = `${sanitizeFilename(result.title)}_audio.mp3`;
			if (result.cover) {
				await conn.sendMessage(
					m.chat,
					{ image: { url: result.cover }, caption },
					{ quoted: m }
				).catch(() => m.reply(caption));
			} else {
				await m.reply(caption);
			}

			if (user.useDocument) {
				await conn.sendMessage(
					m.chat,
					{
						document: { url: result.filePath },
						mimetype: result.mimetype || 'audio/mpeg',
						fileName: safeName,
					},
					{ quoted: m }
				);
			} else {
				await conn.sendMessage(
					m.chat,
					{
						audio: { url: result.filePath },
						mimetype: result.mimetype || 'audio/mpeg',
						ptt: false,
						seconds: result.seconds || result.duration || undefined,
						fileName: safeName,
					},
					{ quoted: m }
				);
			}
		} else {
			const ext = (path.extname(result.filePath) || '.mp4').toLowerCase();
			const safeName = `${sanitizeFilename(result.title)}_${result.quality}${ext}`;
			const sendAsDoc = Boolean(user.useDocument) || result.size > WA_INLINE_VIDEO_LIMIT || ext !== '.mp4';

			if (sendAsDoc) {
				await conn.sendMessage(
					m.chat,
					{
						document: { url: result.filePath },
						mimetype: result.mimetype || 'video/mp4',
						fileName: safeName,
						caption,
					},
					{ quoted: m }
				);
			} else {
				await conn.sendMessage(
					m.chat,
					{
						video: { url: result.filePath },
						mimetype: result.mimetype || 'video/mp4',
						fileName: safeName,
						caption,
					},
					{ quoted: m }
				);
			}
		}

		await conn.sendMessage(m.chat, {
			react: { text: '✅', key: m.key },
		});
	} catch (e) {
		console.error('[downloader-bilibili]', e);
		await conn.sendMessage(m.chat, {
			react: { text: '❌', key: m.key },
		});
		await m.reply(`Gagal mengunduh dari Bilibili.\nAlasan: ${e?.message || e}`);
	} finally {
		if (result?.cleanup) result.cleanup();
	}
};

handler.help = ['bilidl <url>', 'bilibilidl <url>', 'bstationdl <url>', 'bili <url>'];
handler.tags = ['downloader'];
handler.command = /^(bilidl|bilibilidl|bstationdl|bili|b23)$/i;
handler.limit = true;

export default handler;
