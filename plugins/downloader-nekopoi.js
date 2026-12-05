import NekoPoi from '../lib/nekopoi.js';

let handler = async (m, { conn, args, usedPrefix, command }) => {
	if (!args[0]) {
		return m.reply(`Masukkan judul yang ingin dicari!\n\nContoh:\n${usedPrefix + command} blue archive`);
	}

	try {
		await m.reply('_Sedang memproses, harap tunggu..._');

		const response = await NekoPoi.search(args.join(' '));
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

		if (images) {
			try {
				const imgBuffer = await NekoPoi.fetchBuffer(images);
				await conn.sendMessage(
					m.chat,
					{
						image: imgBuffer,
						caption: capt.trim(),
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
				text: capt.trim(),
			},
			{ quoted: m }
		);
	} catch (e) {
		console.error('[NEKOPOI] Error:', e);
		return m.reply(`Error: ${e?.message || e}`);
	}
};

handler.help = ['nekopoisearch <judul>', 'nekopoi <judul>'];
handler.command = /^(nekopoisearch|nekopois|nekopoi)$/i;
handler.tags = ['downloader'];
handler.premium = true;
handler.nsfw = true;

export default handler;
