import * as cheerio from 'cheerio';
import {
	fetchTextWithProxy,
	fetchBufferWithProxy,
	formatProxyHttpError,
	isInternetPositifHtml,
	isCloudflareChallenge,
	ProxyFetchError,
} from '../lib/proxyFetch.js';

function getBaseUrl() {
	return (globalThis.kusonimeBaseUrl || process.env.KUSONIME_BASE_URL || 'https://kusonime.com').replace(/\/+$/, '');
}

function getDefaultHeaders(baseUrl = getBaseUrl()) {
	return {
		'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
		Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
		'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
		Referer: `${baseUrl}/`,
		'Upgrade-Insecure-Requests': '1',
		'Sec-Fetch-Dest': 'document',
		'Sec-Fetch-Mode': 'navigate',
		'Sec-Fetch-Site': 'same-origin',
	};
}

function getHostLabel(url) {
	try {
		return new URL(url).hostname;
	} catch {
		return 'kusonime.com';
	}
}

async function fetchHtml(url) {
	const baseUrl = getBaseUrl();
	const context = getHostLabel(url);
	const { status, ok, statusText, text, usedProxy, maskedProxy } = await fetchTextWithProxy(url, {
		scope: 'kusonime',
		headers: getDefaultHeaders(baseUrl),
		timeout: 20000,
	});

	if (isInternetPositifHtml(text)) {
		throw new ProxyFetchError(
			formatProxyHttpError({
				status,
				body: text,
				context,
				envKey: 'KUSONIME_PROXY',
				usedProxy,
				maskedProxy,
			}),
			{ status, body: text, usedProxy, maskedProxy }
		);
	}

	if (!ok || isCloudflareChallenge(text)) {
		throw new ProxyFetchError(
			formatProxyHttpError({
				status: ok ? 403 : status,
				statusText,
				body: text,
				context,
				envKey: 'KUSONIME_PROXY',
				usedProxy,
				maskedProxy,
			}),
			{ status: ok ? 403 : status, statusText, body: text, usedProxy, maskedProxy }
		);
	}

	return text;
}

async function fetchImageBuffer(imageUrl) {
	const baseUrl = getBaseUrl();
	const targetUrl = new URL(imageUrl, `${baseUrl}/`).href;
	const { buffer } = await fetchBufferWithProxy(targetUrl, {
		scope: 'kusonime',
		context: getHostLabel(targetUrl),
		envKey: 'KUSONIME_PROXY',
		headers: {
			'User-Agent': getDefaultHeaders(baseUrl)['User-Agent'],
			Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
			Referer: `${baseUrl}/`,
		},
		timeout: 15000,
	});
	return buffer;
}

const kusonime = {
	search: async function (query) {
		try {
			const baseUrl = getBaseUrl();
			const searchUrl = `${baseUrl}/?s=${encodeURIComponent(query)}&post_type=post`;
			const data = await fetchHtml(searchUrl);
			const $ = cheerio.load(data);

			const result = $('.kover')
				.map((_, element) => {
					const $element = $(element);
					return {
						title: $element.find('.episodeye a').text().trim(),
						link: $element.find('.episodeye a').attr('href'),
						thumbnail: $element.find('.thumbz img').attr('src'),
						postedBy: $element.find('.fa-user').parent().text().replace('Posted by', '').trim(),
						releaseTime: $element.find('.fa-clock-o').parent().text().replace('Released on', '').trim(),
						genres: $element
							.find('.fa-tag')
							.parent()
							.find('a')
							.map((_, genre) => $(genre).text().trim())
							.get(),
					};
				})
				.get()
				.filter((item) => item.title && item.link);
			return { data: result };
		} catch (error) {
			console.error('[KUSONIME] Error in search:', error);
			return {
				data: [],
				error: `Gagal mengambil data pencarian Kusonime: ${formatProxyHttpError({ error, context: getHostLabel(getBaseUrl()), envKey: 'KUSONIME_PROXY' })}`,
			};
		}
	},

	detail: async function (url) {
		try {
			const data = await fetchHtml(url);
			const $ = cheerio.load(data);
			const info = {};
			$('.info p').each((_, element) => {
				const text = $(element).text().trim();
				if (text.includes(':')) {
					const idx = text.indexOf(':');
					const key = text.slice(0, idx).trim();
					const value = text.slice(idx + 1).trim();
					if (key) info[key] = value;
				}
			});
			const synopsis = $('.lexot p')
				.map((_, element) => {
					const text = $(element).text().trim();
					return !text.includes('Released on') && !text.includes('Credit') && text.length > 0 && !text.includes(':')
						? text
						: null;
				})
				.get()
				.filter(Boolean);
			const dlink = {};
			$('.smokeurlrh').each((_, element) => {
				const $element = $(element);
				const quality = $element.find('strong').text().trim();
				const links = {};
				$element.find('a').each((_, link) => {
					const $link = $(link);
					const href = $link.attr('href');
					if (href) links[$link.text().trim()] = href;
				});
				if (quality && Object.keys(links).length > 0) {
					dlink[quality] = links;
				}
			});
			return {
				data: {
					title: $('.jdlz').text().trim(),
					thumbnail: $('.post-thumb img').attr('src') || '',
					views: $('.viewoy').text().trim(),
					info,
					synopsis: synopsis.join('\n\n'),
					download: dlink,
				},
			};
		} catch (error) {
			console.error('[KUSONIME] Error in detail:', error);
			return {
				data: null,
				error: `Gagal mengambil detail Kusonime: ${formatProxyHttpError({ error, context: getHostLabel(url), envKey: 'KUSONIME_PROXY' })}`,
			};
		}
	},
};

const handler = async (m, { text, usedPrefix, command, conn }) => {
	if (command === 'kusonime-detail' || command === 'kusonimedetail') {
		if (!text) return m.reply(`Masukkan URL Kusonime!\n\nContoh:\n*${usedPrefix + command} https://kusonime.com/naruto-batch/*`);
		const { data, error } = await kusonime.detail(text.trim());
		if (error || !data) return m.reply(error || 'Detail anime tidak ditemukan.');

		let dlText = '';
		for (const [resolusi, links] of Object.entries(data.download)) {
			dlText += `\n*Resolusi ${resolusi}:*\n`;
			for (const [server, link] of Object.entries(links)) {
				dlText += `  • ${server}: ${link}\n`;
			}
		}

		const infoText = Object.entries(data.info)
			.map(([k, v]) => `• *${k}*: ${v}`)
			.join('\n');
		const caption = `🎬 *${data.title}*\n\n${infoText}\n\n📖 *Sinopsis:*\n${data.synopsis || '-'}\n\n📥 *Link Download:*${dlText || '\n- Tidak ditemukan link download'}`;

		if (data.thumbnail) {
			try {
				const imgBuffer = await fetchImageBuffer(data.thumbnail);
				await conn.sendMessage(m.chat, { image: imgBuffer, caption }, { quoted: m });
				return;
			} catch (imgErr) {
				console.error('[KUSONIME] Gagal unduh thumbnail, kirim teks saja:', imgErr.message);
			}
		}
		return m.reply(caption);
	}

	if (!text) return m.reply(`Masukkan judul anime yang ingin dicari di Kusonime!\n\nContoh:\n*${usedPrefix + command} naruto*`);
	const { data, error } = await kusonime.search(text.trim());
	if (error) return m.reply(error);
	if (!data || data.length === 0) return m.reply('Anime tidak ditemukan di Kusonime.');

	let list = data
		.slice(0, 10)
		.map((item, index) => {
			return (
				`*${index + 1}. ${item.title}*\n` +
				`• Genre: ${item.genres.join(', ') || '-'}\n` +
				`• Rilis: ${item.releaseTime || '-'}\n` +
				`• Link: ${item.link}`
			);
		})
		.join('\n\n');

	let caption = `╭──── 〔 *KUSONIME SEARCH* 〕 ─⬣
│ 🔎 *Query*: ${text}
│ 📊 *Hasil*: ${data.length} anime ditemukan
╰────────────────────────⬣\n\n${list}\n\n_Ketik *${usedPrefix}kusonimedetail <url>* untuk melihat link download!_`;

	return m.reply(caption);
};

handler.help = ['kusonime <judul>', 'kusonimedetail <url>'];
handler.tags = ['anime', 'tools'];
handler.command = /^(kusonime|kusonime-detail|kusonimedetail)$/i;

export default handler;
