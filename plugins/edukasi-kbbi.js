import axios from 'axios';
import * as cheerio from 'cheerio';

async function searchKbbi(word) {
	const res = await axios.get(`https://kbbi.kemdikbud.go.id/entri/${encodeURIComponent(word)}`, {
		headers: { 'User-Agent': 'Mozilla/5.0' },
		timeout: 10000,
	});
	const $ = cheerio.load(res.data);
	const results = [];
	$('h2').each((_, el) => {
		const title = $(el).text().trim();
		const list = $(el).nextAll('ol, ul').first();
		const means = [];
		list.find('li').each((__, li) => {
			const txt = $(li).text().replace(/\s+/g, ' ').trim();
			if (txt) means.push(txt);
		});
		if (title && means.length) results.push({ title, means });
	});
	return results;
}

let handler = async (m, { text }) => {
	if (!text) throw `_Masukkan keyword!_`;
	const res = await searchKbbi(text.trim());
	if (!res.length) throw `Kata *"${text}"* tidak ditemukan di KBBI.`;
	m.reply(
		`${res
			.map(
				(v) => `*📌 ${v.title}*\n${v.means.map((mean) => '- ' + mean).join('\n')}`
			)
			.join('\n\n')
			.trim()}\n\nNote:\np = Partikel | n = Nomina | v = Verba | a = Adjektiva`
	);
};

handler.help = ['kbbi <teks>'];
handler.tags = ['belajar'];
handler.command = /^kbbi$/i;

export default handler;
