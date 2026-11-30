import axios from 'axios';
import { generateWAMessageFromContent, proto, prepareWAMessageMedia } from 'baileys';

async function googleImage(query) {
	const { data } = await axios.get(`https://www.google.com/search?q=${encodeURIComponent(query)}&tbm=isch`, {
		headers: {
			'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
			Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
		},
		timeout: 12000,
	});
	const matches = [...data.matchAll(/\["(https?:\/\/[^"]+\.(?:jpg|jpeg|png|webp))",\s*\d+,\s*\d+\]/gi)];
	return [...new Set(matches.map((m) => m[1]).filter((u) => !u.includes('gstatic.com')))];
}

let handler = async (m, { conn, text, usedPrefix, command }) => {
	if (!text) throw `Use example ${usedPrefix}${command} elaina`;
	const wm = global.wm || 'Elaina-MD';

	await m.reply(global.wait || 'Tunggu Sebentar!....');
	try {
		const res = await googleImage(text);
		if (!res.length) throw new Error('Gambar tidak ditemukan.');
		const link = res[Math.floor(Math.random() * res.length)];
		try {
			let msgs = generateWAMessageFromContent(
				m.chat,
				{
					viewOnceMessage: {
						message: {
							messageContextInfo: {
								deviceListMetadata: {},
								deviceListMetadataVersion: 2,
							},
							interactiveMessage: proto.Message.InteractiveMessage.create({
								body: proto.Message.InteractiveMessage.Body.create({
									text: `Nih Foto ${text}nya\nSource : Google`,
								}),
								footer: proto.Message.InteractiveMessage.Footer.create({
									text: wm,
								}),
								header: proto.Message.InteractiveMessage.Header.create({
									hasMediaAttachment: true,
									...(await prepareWAMessageMedia({ image: { url: link } }, { upload: conn.waUploadToServer })),
								}),
								nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
									buttons: [
										{
											name: 'quick_reply',
											buttonParamsJson: JSON.stringify({ display_text: `Next Image ${text}`, id: `.gimage ${text}` }),
										},
									],
								}),
							}),
						},
					},
				},
				{ quoted: m }
			);
			return await conn.relayMessage(m.chat, msgs.message, { messageId: msgs.key.id });
		} catch {
			return await conn.sendFile(m.chat, link, 'gimage.jpg', `Nih Foto ${text}nya\nSource : Google`, m);
		}
	} catch (e) {
		console.error(e);
		m.reply(`Gagal mencari gambar: ${e.message || e}`);
	}
};

handler.help = ['gimage <query>'];
handler.tags = ['image'];
handler.command = /^(gimage|image)$/i;

export default handler;
