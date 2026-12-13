let handler = async (m, { conn }) => {
	let total = Object.values(global.plugins).filter((v) => v.help && v.tags).length;
	const caption = [
		'╭─ •  *✦ TOTAL CINTAKU PADAMU ✦*',
		`│ ◦ Total Fitur Bot Saat ini: *${total}*`,
		'╰──── •',
	].join('\n');

	try {
		await conn.sendMessage(
			m.chat,
			{
				image: { url: './media/thumbnail.jpg' },
				caption,
			},
			{ quoted: m }
		);
	} catch (imgErr) {
		console.error('[totalfitur] gagal kirim gambar, fallback ke teks:', imgErr);
		await conn.sendMessage(m.chat, { text: caption }, { quoted: m });
	}
};

handler.help = ['totalfitur'];
handler.tags = ['info'];
handler.command = ['totalfitur'];
export default handler;
