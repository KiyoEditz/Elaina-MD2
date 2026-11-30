import * as cheerio from 'cheerio';

function post(url, formdata) {
	return fetch(url, {
		method: 'POST',
		headers: {
			accept: '*/*',
			'accept-language': 'en-US,en;q=0.9',
			'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
		},
		body: new URLSearchParams(Object.entries(formdata)),
	});
}

export const ytIdRegex = /(?:http(?:s|):\/\/|)(?:(?:www\.|)?youtube(?:-nocookie|)\.com\/(?:shorts\/)?(?:watch\?.*(?:|&)v=|embed\/|v\/)?|youtu\.be\/)([-_0-9A-Za-z]{11})/;

export const servers = ['id4', 'id11', 'de14', 'en60', 'en61', 'en68', 'en88', 'es27', 'fr15', 'hi13', 'it13', 'jp8', 'kr7', 'mm7', 'my9', 'pt15', 'ru8', 'th8', 'tr8', 'vi12', 'zh-cn5', 'zh-tw5', 'sa12', 'bn9'];

export async function yt(url, quality, type, bitrate, server = 'en68') {
	if (!ytIdRegex.test(url)) throw new Error('Invalid URL');
	const ytId = ytIdRegex.exec(url);
	const cleanUrl = 'https://youtu.be/' + ytId[1];
	const res = await post(`https://www.y2mate.com/mates/${server}/analyze/ajax`, {
		url: cleanUrl,
		q_auto: 0,
		ajax: 1,
	});
	const json = await res.json();
	const $ = cheerio.load(json.result || '');
	const tables = $('table');
	const table = tables.eq({ mp4: 0, mp3: 1 }[type] || 0);
	const list = {};
	if (type === 'mp4') {
		table.find('td > a[href="#"]').each((_, el) => {
			const html = $(el).html() || '';
			if (!/\.3gp/.test(html)) {
				const qMatch = html.match(/.*?(?=\()/);
				if (qMatch) {
					const qKey = qMatch[0].trim();
					const sizeVal = $(el).parent().next().html() || '';
					list[qKey] = sizeVal;
				}
			}
		});
	} else if (type === 'mp3') {
		const firstLink = table.find('td > a[href="#"]').first();
		list['128kbps'] = firstLink.parent().next().html() || '';
	}

	const filesize = list[quality] || '';
	const idMatch = /var k__id = "(.*?)"/.exec(json.result || '') || ['', ''];
	const thumb = $('img').first().attr('src') || '';
	const title = $('b').first().text() || '';

	const res2 = await post(`https://www.y2mate.com/mates/${server}/convert`, {
		type: 'youtube',
		_id: idMatch[1],
		v_id: ytId[1],
		ajax: '1',
		token: '',
		ftype: type,
		fquality: bitrate,
	});
	const json2 = await res2.json();
	const dlMatch = /<a.+?href="(.+?)"/.exec(json2.result || '');
	if (!dlMatch) throw new Error('Gagal mendapatkan link download dari y2mate');
	const KB = parseFloat(filesize) * (/MB$/i.test(filesize) ? 1000 : 1);

	return {
		dl_link: dlMatch[1],
		thumb,
		title,
		filesizeF: filesize,
		filesize: KB,
	};
}

export function yta(url, server = 'en68') {
	return yt(url, '128kbps', 'mp3', '128', server);
}

export function ytv(url, server = 'en68') {
	return yt(url, '360p', 'mp4', '360', server);
}

export default {
	yt,
	ytIdRegex,
	yta,
	ytv,
	servers,
};
