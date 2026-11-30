import fs from 'fs';
import path from 'path';
import { exec } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let handler = async (m, { conn, args, usedPrefix, command }) => {
	let q = m.quoted ? m.quoted : m;
	let mime = (q.msg || q).mimetype || '';
	if (!/audio/i.test(mime)) throw `Reply vn/audio yang ingin diubah dengan caption *${usedPrefix + command}*`;
	let audio = await q.download();
	let set;
	if (/bass/.test(command)) set = '-af equalizer=f=94:width_type=o:width=2:g=30';
	if (/blown/.test(command)) set = '-af acrusher=.1:1:64:0:log';
	if (/deep/.test(command)) set = '-af atempo=4/4,asetrate=44500*2/3';
	if (/earrape/.test(command)) set = '-af volume=12';
	if (/fast/.test(command)) set = '-filter:a "atempo=1.63,asetrate=44100"';
	if (/fat/.test(command)) set = '-filter:a "atempo=1.6,asetrate=22100"';
	if (/nightcore/.test(command)) set = '-filter:a atempo=1.06,asetrate=44100*1.25';
	if (/reverse/.test(command)) set = '-filter_complex "areverse"';
	if (/robot/.test(command)) set = '-filter_complex "afftfilt=real=\'hypot(re,im)*sin(0)\':imag=\'hypot(re,im)*cos(0)\':win_size=512:overlap=0.75"';
	if (/slow/.test(command)) set = '-filter:a "atempo=0.7,asetrate=44100"';
	if (/smooth/.test(command)) set = '-filter:v "minterpolate=\'mi_mode=mci:mc_mode=aobmc:vsbmc=1:fps=120\'"';
	if (/tupai|squirrel|chipmunk/.test(command)) set = '-filter:a "atempo=0.5,asetrate=65100"';

	let ran = Date.now() + '.mp3';
	let media = path.join(__dirname, '../tmp', ran);
	let filename = media + '.out.mp3';
	await fs.promises.writeFile(media, audio);

	await new Promise((resolve, reject) => {
		exec(`ffmpeg -y -i "${media}" ${set} "${filename}"`, async (err) => {
			await fs.promises.unlink(media).catch(() => {});
			if (err) return reject(new Error('_*Error saat memproses audio!*_'));
			try {
				let buff = await fs.promises.readFile(filename);
				await conn.sendFile(m.chat, buff, ran, null, m, /vn/.test(args[0]), { quoted: m, mimetype: 'audio/mp4' });
				resolve();
			} catch (e) {
				reject(e);
			} finally {
				await fs.promises.unlink(filename).catch(() => {});
			}
		});
	});
};

handler.help = ['bass', 'blown', 'deep', 'earrape', 'fast', 'fat', 'nightcore', 'reverse', 'robot', 'slow', 'smooth', 'tupai'].map((v) => v + ' [vn]');
handler.tags = ['audio'];
handler.command = /^(bass|blown|deep|earrape|fas?t|nightcore|reverse|robot|slow|smooth|tupai|squirrel|chipmunk)$/i;

export default handler;
