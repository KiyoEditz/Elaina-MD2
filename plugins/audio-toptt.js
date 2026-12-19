import { convertToWhatsAppOpus } from '../lib/converter.js';

let handler = async (m, { conn, usedPrefix, command }) => {
	let q = m.quoted ? m.quoted : m;
	let mime = (m.quoted ? m.quoted : m.msg).mimetype || '';
	if (!/video|audio/.test(mime)) {
		throw `Reply audio/video yang ingin diubah ke voice note dengan caption *${usedPrefix + command}*`;
	}
	let media = await q.download();
	if (!media) throw 'Gagal mengunduh media audio/video.';
	const vn = await convertToWhatsAppOpus(media);
	await conn.sendMessage(
		m.chat,
		{
			audio: vn.buffer,
			mimetype: vn.mimetype,
			ptt: true,
			seconds: vn.seconds,
			waveform: vn.waveform,
		},
		{ quoted: m, ephemeralExpiration: 86400 }
	);
};

handler.help = ['tovn'];
handler.tags = ['audio'];
handler.command = /^to(vn|ptt)$/i;

export default handler;
