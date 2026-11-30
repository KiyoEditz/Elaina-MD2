import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const src = path.join(__dirname, '../src/');
const tmp = path.join(__dirname, '../tmp/');
const _font = path.join(src, 'font');
const aesthetic = path.join(src, 'Aesthetic');

let handler = async (m, { conn, text, usedPrefix }) => {
	let [a = '', b = '', c = ''] = (text || '').split('|');
	if (!(a || b || c)) throw `_Masukkan teks_\n\nContoh:\n${usedPrefix}customtahta Aku | sayang | dia`;
	await m.reply('_Sedang proses mengirim..._');
	let img = await ht(a.trim(), b.trim(), c.trim());
	await conn.sendFile(m.chat, img, 'Harta Tahta.png', 'Harta tahta mu jadi', m);
};

handler.help = ['customtahta <t1 | t2 | t3>'];
handler.tags = ['maker'];
handler.command = /^(customtahta)$/i;
handler.limit = true;

export default handler;

function ht(text = '', text2 = '', text3 = '') {
	return new Promise((resolve, reject) => {
		const imgs = fs.readdirSync(aesthetic).filter((f) => !f.startsWith('.'));
		let img = path.join(aesthetic, pickRandom(imgs));
		let font = path.join(_font, 'Roboto-Black.ttf');
		let w = 1024;
		let h = w;
		let s = w + 'x' + h;
		let xF = `(${noise('X', 2, w, 1)}+${noise('Y', 1, h, 1)})/2+128`;
		let yF = `((${pickRandom(['', '-'])}${(45 * w) / 2048}*${pickRandom(['sin', 'cos'])}(X/${w}*4*PI))+${noise('X', 5, w, 0.8)}+${noise('Y', 2, h, 1)})/1.7+128`;
		let fsize = (320 / 2048) * w;
		let lh = 1.5;
		let layers = [
			`[v:0]scale=${s}[im]`,
			textArgs(text.toUpperCase(), 'black', 'white', fsize, font, '(w-text_w)/2', `(h-text_h)/2-(text_h*${lh})`, w, h) + '[top]',
			textArgs(text2.toUpperCase(), 'black', 'white', fsize, font, '(w-text_w)/2', '(h-text_h)/2', w, h) + '[mid]',
			textArgs(text3.toUpperCase(), 'black', 'white', fsize, font, '(w-text_w)/2', `(h-text_h)/2+(text_h*${lh})`, w, h) + '[bot]',
			'[top][mid]blend=all_mode=addition[con]',
			'[con][bot]blend=all_mode=addition[txt]',
			`nullsrc=s=${s},geq='r=${xF}:g=${xF}:b=${xF}'[dx]`,
			`nullsrc=s=${s},geq='r=${yF}:g=${yF}:b=${yF}'[dy]`,
			'[txt][dx][dy]displace[wa]',
			'[im][wa]blend=all_mode=multiply:all_opacity=1',
		];

		let o = path.join(tmp, Date.now() + '_harta_tahta.png');
		let args = ['-y', '-i', img, '-filter_complex', layers.join(';'), '-frames:v', '1', o];
		spawn('ffmpeg', args)
			.on('error', reject)
			.on('close', () => {
				try {
					const buf = fs.readFileSync(o);
					fs.unlinkSync(o);
					resolve(buf);
				} catch (e) {
					reject(e);
				}
			});
	});
}

function noise(_var, depth = 4, s = 1024, freq) {
	let forms = [];
	for (let i = 0; i < depth; i++) {
		forms.push(formula(_var, ((freq * rand(40, 80) * (s / 2048)) / s) * ((i + 1) / 5), rand(-Math.PI, Math.PI), ((i + 1) / depth) * 8, 0));
	}
	return forms.join('+');
}

function formula(_var, freq, offset, amp, add) {
	return `(${add.toFixed(3)}+${amp.toFixed(4)}*sin(${offset.toFixed(6)}+2*PI*${_var}*${freq.toFixed(6)}))`;
}

function textArgs(text, background, color, size, fontfile, x = '200', y = '200', w = 1024, h = 1024) {
	const safeFont = fontfile.replace(/\\/g, '/').replace(/:/g, '\\:');
	const safeText = text.replace(/[\\':]/g, '\\$&');
	return `color=${background}:s=${w}x${h},drawtext=text='${safeText}':fontfile='${safeFont}':x=${x}:y=${y}:fontsize=${size}:fontcolor=${color}`;
}

function pickRandom(list) {
	return list[Math.floor(Math.random() * list.length)];
}

function rand(min, max, q = 0.001) {
	return Math.floor((Math.random() * (max - min)) / q) * q;
}
