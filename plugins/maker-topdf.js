import PDFDocument from 'pdfkit';
import { webp2png } from '../lib/webp2mp4.js';
let handler = async (m, { conn }) => {
	let q = m.quoted ? m.quoted : m;
	let mime = (q.msg || q).mimetype || '';
	if (!/image\/(jpe?g|png|webp)/.test(mime)) throw 'Reply atau kirim gambar!';
	await m.reply('_Sedang proses mengonversi gambar ke PDF..._');

	let img = await q.download();
	if (/webp/.test(mime)) {
		const pngUrl = await webp2png(img);
		img = Buffer.from(await (await fetch(pngUrl)).arrayBuffer());
	}

	const pdfBuffer = await new Promise((resolve, reject) => {
		const doc = new PDFDocument({ margin: 0, size: 'A4' });
		const chunks = [];
		doc.on('data', (c) => chunks.push(c));
		doc.on('end', () => resolve(Buffer.concat(chunks)));
		doc.on('error', reject);
		doc.image(img, 0, 0, { fit: [595.28, 841.89], align: 'center', valign: 'center' });
		doc.end();
	});

	await conn.sendMessage(
		m.chat,
		{
			document: pdfBuffer,
			fileName: `${Date.now()}.pdf`,
			mimetype: 'application/pdf',
		},
		{ quoted: m }
	);
};

handler.help = ['imagetopdf', 'topdf'].map((v) => v + ' (caption|reply gambar)');
handler.tags = ['maker'];
handler.command = /^(ima?ge?)?topdf$/i;
handler.limit = true;

export default handler;
