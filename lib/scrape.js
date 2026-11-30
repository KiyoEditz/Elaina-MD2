import axios from 'axios';
import * as cheerio from 'cheerio';
import { fileTypeFromBuffer } from 'file-type';
import FormData from 'form-data';

export async function quotes(input) {
	return new Promise((resolve, reject) => {
		fetch('https://jagokata.com/kata-bijak/kata-' + encodeURIComponent(input.replace(/\s/g, '_')) + '.html?page=1')
			.then((res) => res.text())
			.then((res) => {
				const $ = cheerio.load(res);
				const data = [];
				$('div[id="main"]')
					.find('ul[id="citatenrijen"] > li')
					.each(function (_, element) {
						const x = $(this).find('div[class="citatenlijst-auteur"] > a').text().trim();
						const y = $(this).find('span[class="auteur-beschrijving"]').text().trim();
						const z = $(element).find('q[class="fbquote"]').text().trim();
						if (z) data.push({ author: x, bio: y, quote: z });
					});
				data.splice(2, 1);
				if (data.length === 0) return resolve({ creator: '@neoxr', status: false, data: [] });
				resolve({ creator: '@neoxr', status: true, data });
			})
			.catch(reject);
	});
}

export class Scraper {
	uploader = async (buffer) => {
		try {
			const type = (await fileTypeFromBuffer(buffer)) || { ext: 'bin' };
			const form = new FormData();
			form.append('file', buffer, 'tmp.' + type.ext);
			const { data: json } = await axios.post('https://tmpfiles.org/api/v1/upload', form, {
				headers: {
					accept: '*/*',
					origin: 'https://tmpfiles.org',
					referer: 'https://tmpfiles.org/',
					'user-agent': 'Mozilla/5.0 (Linux; Android 6.0.1; SM-J500G) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/92.0.4515.131 Mobile Safari/537.36',
					...form.getHeaders(),
				},
			});
			if (json.status != 'success') {
				return { status: false, msg: 'Failed to upload' };
			}
			return {
				status: true,
				data: {
					url: json.data.url.replace('https://tmpfiles.org/', 'https://tmpfiles.org/dl/'),
				},
			};
		} catch (e) {
			console.error(e);
			return { status: false, msg: e.message };
		}
	};

	uploaderV2 = async (input) => {
		try {
			const image = Buffer.isBuffer(input)
				? input
				: typeof input === 'string' && input.startsWith('http')
					? (await axios.get(input, { responseType: 'arraybuffer' })).data
					: input;
			const form = new FormData();
			form.append('source', Buffer.from(image), 'image.jpg');
			form.append('type', 'file');
			form.append('action', 'upload');
			form.append('timestamp', Date.now());
			form.append('auth_token', global.freeimageToken || process.env.FREEIMAGE_TOKEN || '');
			form.append('nsfw', 0);
			const { data: json } = await axios.post('https://freeimage.host/json', form, {
				headers: {
					Accept: '*/*',
					Origin: 'https://freeimage.host',
					Referer: 'https://freeimage.host/',
					'User-Agent': 'Mozilla/5.0 (Linux; Android 6.0.1; SM-J500G) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/92.0.4515.131 Mobile Safari/537.36',
					...form.getHeaders(),
				},
			});
			if (json.status_code != 200) {
				return { status: false, msg: 'Failed to Upload!' };
			}
			return {
				status: true,
				original: json,
				data: { url: json.image.url },
			};
		} catch (e) {
			console.error(e);
			return { status: false, msg: e.message };
		}
	};

	telegraph = async (buffer) => {
		try {
			const type = (await fileTypeFromBuffer(buffer)) || { ext: 'jpg', mime: 'image/jpeg' };
			const form = new globalThis.FormData();
			form.append('file', new Blob([buffer], { type: type.mime || 'image/jpeg' }), 'tmp.' + type.ext);
			const res = await fetch('https://telegra.ph/upload', {
				method: 'POST',
				body: form,
				signal: AbortSignal.timeout(20000),
			});
			const img = await res.json();
			if (img.error) throw new Error(img.error);
			return {
				status: true,
				data: {
					url: 'https://telegra.ph' + img[0].src,
				},
			};
		} catch (e) {
			console.error(e);
			return { status: false, msg: e.message };
		}
	};
}

export default Scraper;
