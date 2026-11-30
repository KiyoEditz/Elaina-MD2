import * as cheerio from 'cheerio';
import { toVideo } from './converter.js';

async function webp2mp4(source) {
	try {
		const form = new FormData();
		const isUrl = typeof source === 'string' && /https?:\/\//.test(source);
		form.append('new-image-url', isUrl ? source : '');
		if (!isUrl) {
			form.append('new-image', new Blob([source], { type: 'image/webp' }), 'image.webp');
		}
		const res = await fetch('https://s6.ezgif.com/webp-to-mp4', {
			method: 'POST',
			body: form,
			signal: AbortSignal.timeout(25000),
		});
		const html = await res.text();
		const $ = cheerio.load(html);
		const fileVal = $('input[name="file"]').val();
		if (!fileVal) throw new Error('ezgif token not found');
		const form2 = new FormData();
		form2.append('file', fileVal);
		const res2 = await fetch('https://ezgif.com/webp-to-mp4/' + fileVal, {
			method: 'POST',
			body: form2,
			signal: AbortSignal.timeout(25000),
		});
		const html2 = await res2.text();
		const $$ = cheerio.load(html2);
		const videoSrc = $$('div#output > p.outfile > video > source').attr('src');
		if (videoSrc) {
			return new URL(videoSrc, res2.url).toString();
		}
		throw new Error('Video source not found in ezgif output');
	} catch (err) {
		if (Buffer.isBuffer(source)) {
			const conv = await toVideo(source, 'webp');
			return conv.data;
		}
		throw err;
	}
}

async function webp2png(source) {
	const form = new FormData();
	const isUrl = typeof source === 'string' && /https?:\/\//.test(source);
	form.append('new-image-url', isUrl ? source : '');
	if (!isUrl) {
		form.append('new-image', new Blob([source], { type: 'image/webp' }), 'image.webp');
	}
	const res = await fetch('https://s6.ezgif.com/webp-to-png', {
		method: 'POST',
		body: form,
		signal: AbortSignal.timeout(25000),
	});
	const html = await res.text();
	const $ = cheerio.load(html);
	const fileVal = $('input[name="file"]').val();
	if (!fileVal) throw new Error('ezgif token not found');
	const form2 = new FormData();
	form2.append('file', fileVal);
	const res2 = await fetch('https://ezgif.com/webp-to-png/' + fileVal, {
		method: 'POST',
		body: form2,
		signal: AbortSignal.timeout(25000),
	});
	const html2 = await res2.text();
	const $$ = cheerio.load(html2);
	const imgSrc = $$('div#output > p.outfile > img').attr('src');
	if (!imgSrc) throw new Error('Image source not found in ezgif output');
	return new URL(imgSrc, res2.url).toString();
}

export { webp2mp4, webp2png };
export default { webp2mp4, webp2png };
