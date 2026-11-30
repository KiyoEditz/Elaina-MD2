import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const tmp = path.join(__dirname, '../tmp/');

let handler = async (m, { conn, usedPrefix, command }) => {
	let q = m.quoted ? m.quoted : m;
	let mime = (q.msg || q).mimetype || '';
	if (!/image\/(jpe?g|png)/.test(mime)) throw `_Kirim/reply gambar dengan caption/teks_\n\nContoh:\n${usedPrefix + command}`;
	await m.reply('_Sedang proses mengirim..._');
	let vid = await running(await q.download());
	await conn.sendFile(m.chat, vid, 'run.mp4', 'Nih dah jadi', m);
};

handler.help = ['run (reply media)'];
handler.tags = ['maker'];
handler.command = /^run$/i;
handler.limit = true;

export default handler;

function running(img, duration = 10, fps = 60) {
	return new Promise((resolve, reject) => {
		let layers = [
			`color=s=512x512:d=${duration}:r=${fps}[bg]`,
			'[0:v]scale=-2:512[img]',
			`[bg][img]overlay=x='(w+h)*((n/${fps})*-1/${duration})+h'`,
		];

		let n = Date.now() + 'run.jpg';
		let i = path.join(tmp, n);
		fs.writeFileSync(i, img);
		let o = path.join(tmp, n + '.mp4');
		let args = ['-y', '-i', i, '-t', duration.toString(), '-filter_complex', layers.join(';'), '-pix_fmt', 'yuv420p', '-crf', '18', o];
		spawn('ffmpeg', args)
			.on('error', reject)
			.on('close', () => {
				try {
					if (fs.existsSync(i)) fs.unlinkSync(i);
					const buf = fs.readFileSync(o);
					if (fs.existsSync(o)) fs.unlinkSync(o);
					resolve(buf);
				} catch (e) {
					reject(e);
				}
			});
	});
}
