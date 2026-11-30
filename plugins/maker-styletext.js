import * as cheerio from 'cheerio';

let handler = async (m, { conn, text, usedPrefix }) => {
	let query = text || m.quoted?.text;
	if (!query) throw `Ketik ${usedPrefix}style <teks>`;
	const styles = await stylizeText(query);
	conn.reply(
		m.chat,
		Object.entries(styles)
			.map(([name, value]) => `*${name}*\n${value}`)
			.join('\n\n'),
		m
	);
};

handler.help = ['style <teks>'];
handler.tags = ['maker'];
handler.command = /^(style)$/i;

export default handler;

async function stylizeText(text) {
	let res = await fetch('http://qaz.wtf/u/convert.cgi?text=' + encodeURIComponent(text));
	let html = await res.text();
	let $ = cheerio.load(html);
	let obj = {};
	$('table tr').each((_, tr) => {
		let name = $(tr).find('.aname').text().trim();
		let content = $(tr).find('td').eq(1).text().replace(/^\n/, '').replace(/\n$/, '');
		if (name && content) {
			obj[name + (obj[name] ? ' Reversed' : '')] = content;
		}
	});
	return obj;
}
