const defaultLang = 'id';
const GOOGLE_TTS_URL = 'https://translate.google.com/translate_tts';
const MAX_CHARS = 100;
const SUPPORTED_LANGS = new Set([
	'af', 'sq', 'ar', 'hy', 'ca', 'zh', 'zh-cn', 'zh-tw', 'zh-yue', 'hr', 'cs',
	'da', 'nl', 'en', 'en-au', 'en-uk', 'en-us', 'eo', 'fi', 'fr', 'de', 'el',
	'ht', 'hi', 'hu', 'is', 'id', 'it', 'ja', 'ko', 'la', 'lv', 'mk', 'no',
	'pl', 'pt', 'pt-br', 'ro', 'ru', 'sr', 'sk', 'es', 'es-es', 'es-us', 'sw',
	'sv', 'ta', 'th', 'tr', 'vi', 'cy',
]);

let handler = async (m, { conn, args }) => {
	let lang = args[0];
	let text = args.slice(1).join(' ');
	if ((args[0] || '').length !== 2) {
		lang = defaultLang;
		text = args.join(' ');
	}
	if (!text && m.quoted && m.quoted.text) text = m.quoted.text;
	let res;
	try {
		res = await tts(text, lang);
	} catch (e) {
		m.reply(e + '');
		res = await tts(text);
	} finally {
		if (res) conn.sendFile(m.chat, res, 'tts.opus', null, m, true);
	}
};
handler.help = ['tts id <teks>'];
handler.tags = ['maker'];
handler.command = /^g?tts$/i;
export default handler;

function tokenize(text) {
	if (!text || !text.trim()) throw new Error('No text to speak');
	const parts = text.split(/[¡!()[\]¿?.,;:—«»\n ]+/).filter((p) => p.length > 0);
	if (!parts.length) throw new Error('No text to speak');

	const output = [];
	let current = '';
	for (const p of parts) {
		if (current.length + (current ? 1 : 0) + p.length < MAX_CHARS) {
			current = current ? `${current} ${p}` : p;
		} else {
			if (current) output.push(current);
			if (p.length >= MAX_CHARS) {
				for (let j = 0; j < p.length; j += MAX_CHARS) {
					output.push(p.slice(j, j + MAX_CHARS));
				}
				current = '';
			} else {
				current = p;
			}
		}
	}
	if (current) output.push(current);
	return output;
}

async function tts(text, lang = 'id') {
	console.log(lang, text);
	const language = (lang || 'en').toLowerCase();
	if (!SUPPORTED_LANGS.has(language)) {
		throw new Error('Language not supported: ' + language);
	}

	const textParts = tokenize(text);
	const total = textParts.length;
	const chunks = [];

	for (let index = 0; index < total; index++) {
		const part = textParts[index];
		const params = new URLSearchParams({
			ie: 'UTF-8',
			tl: language,
			q: part,
			total: String(total),
			idx: String(index),
			client: 'tw-ob',
			textlen: String(part.length),
		});
		const response = await fetch(`${GOOGLE_TTS_URL}?${params.toString()}`, {
			method: 'GET',
			headers: {
				'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
			},
			signal: AbortSignal.timeout(15000),
		});
		if (!response.ok) {
			throw new Error(`TTS request failed with status ${response.status}`);
		}
		chunks.push(Buffer.from(await response.arrayBuffer()));
	}

	return Buffer.concat(chunks);
}
