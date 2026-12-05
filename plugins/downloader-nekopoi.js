import NekoPoi from '../lib/nekopoi.js';

async function sendWithOptionalImage(conn, m, imageUrl, caption) {
	if (imageUrl) {
		try {
			const imgBuffer = await NekoPoi.fetchBuffer(imageUrl);
			await conn.sendMessage(
				m.chat,
				{
					image: imgBuffer,
					caption: caption.trim(),
				},
				{ quoted: m }
			);
			return;
		} catch (imgErr) {
			console.error('[NEKOPOI] Gagal unduh thumbnail, kirim teks saja:', imgErr.message);
		}
	}

	await conn.sendMessage(
		m.chat,
		{
			text: caption.trim(),
		},
		{ quoted: m }
	);
}

let handler = async (m, { conn, args, usedPrefix, command }) => {
	if (!args[0]) {
		return m.reply(
			`Masukkan judul yang ingin dicari atau URL Nekopoi!\n\nContoh:\n${usedPrefix + command} blue archive\n${usedPrefix + command} https://nekopoi.care/...`
		);
	}

	try {
		await m.reply('_Sedang memproses, harap tunggu..._');

		const query = args.join(' ').trim();

		// Jika input berupa URL Nekopoi langsung, ambil detail series atau link episode
		if (/^https?:\/\/[^/\s]*nekopoi\.[^\s]+/i.test(args[0])) {
			const targetUrl = args[0].trim();

			if (/\/hentai\//i.test(targetUrl)) {
				const detail = await NekoPoi.detail(targetUrl);
				const meta = detail.metadata || {};
				let capt = `╭──── 〔NEKOPOI DETAIL〕 ─⬣\n`;
				capt += ` ⬡ *Title* : ${meta.title || '-'}\n`;
				if (meta.genre || meta.genres) capt += ` ⬡ *Genre* : ${meta.genre || meta.genres}\n`;
				if (meta.status) capt += ` ⬡ *Status* : ${meta.status}\n`;
				if (meta.durasi || meta.duration) capt += ` ⬡ *Durasi* : ${meta.durasi || meta.duration}\n`;
				if (meta.sinopsis) {
					const sinopsis = meta.sinopsis.length > 400 ? `${meta.sinopsis.slice(0, 400)}...` : meta.sinopsis;
					capt += ` ⬡ *Sinopsis* : ${sinopsis}\n`;
				}
				capt += `╰────────⬣\n`;
				capt += ` ⬡ *Url* : ${targetUrl}\n`;

				if (detail.episode?.length) {
					capt += `\n*Daftar Episode:*\n`;
					detail.episode.slice(0, 15).forEach((ep, i) => {
						capt += `${i + 1}. ${ep.title}\n   ${ep.url}\n`;
					});
				}

				return await sendWithOptionalImage(conn, m, meta.thumbnail, capt);
			}

			const ep = await NekoPoi.episode(targetUrl);
			const meta = ep.metadata || {};
			let capt = `╭──── 〔NEKOPOI EPISODE〕 ─⬣\n`;
			capt += ` ⬡ *Title* : ${meta.title || '-'}\n`;
			if (meta.stream) capt += ` ⬡ *Stream* : ${meta.stream}\n`;
			capt += `╰────────⬣\n`;
			capt += ` ⬡ *Url* : ${targetUrl}\n`;

			if (ep.download?.length) {
				capt += `\n*Download Links:*\n`;
				for (const row of ep.download) {
					const links = (row.source || []).map((s) => `${s.name}: ${s.url}`).join('\n   ');
					capt += `• *${row.title}*\n   ${links || '-'}\n`;
				}
			}

			return await sendWithOptionalImage(conn, m, meta.images, capt);
		}

		const response = await NekoPoi.search(query);
		if (!response || !response.length) {
			return m.reply('Tidak ditemukan hasil pencarian.');
		}

		const { type, title, images, url, desc } = response[0];
		let capt = `╭──── 〔NEKOPOI〕 ─⬣\n`;
		capt += ` ⬡ *Title* : ${title}\n`;
		capt += ` ⬡ *Type* : ${type}\n`;
		if (desc) capt += ` ⬡ *Desc* : ${desc}\n`;
		capt += `╰────────⬣\n`;
		capt += ` ⬡ *Url* : ${url}\n`;

		if (response.length > 1) {
			capt += `\n*Hasil lainnya:*\n`;
			response.slice(1, 5).forEach((item, i) => {
				capt += `${i + 2}. ${item.title}\n   ${item.url}\n`;
			});
		}

		await sendWithOptionalImage(conn, m, images, capt);
	} catch (e) {
		console.error('[NEKOPOI] Error:', e);
		return m.reply(`Error: ${e?.message || e}`);
	}
};

handler.help = ['nekopoisearch <judul>', 'nekopoi <judul|url>'];
handler.command = /^(nekopoisearch|nekopois|nekopoi)$/i;
handler.tags = ['downloader'];
handler.premium = true;
handler.nsfw = true;

export default handler;
