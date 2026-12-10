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

function resolveUrl(rawUrl = '', baseUrl = getBaseUrl()) {
	if (!rawUrl) return '';
	try {
		return new URL(rawUrl, `${baseUrl}/`).href;
	} catch {
		return rawUrl;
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
	const targetUrl = resolveUrl(imageUrl, baseUrl);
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

function parseKoverList($, baseUrl) {
	return $('.kover')
		.map((_, element) => {
			const $element = $(element);
			const linkEl = $element.find('.episodeye a, h2 a').first();
			const title = linkEl.text().trim();
			const link = resolveUrl(linkEl.attr('href') || '', baseUrl);
			const thumbnail = resolveUrl($element.find('.thumbz img, img').first().attr('src') || '', baseUrl);
			const postedBy = $element.find('.fa-user').parent().text().replace(/Posted by/i, '').trim();
			const releaseTime = $element.find('.fa-clock-o').parent().text().replace(/Released on/i, '').trim();
			const genres = $element
				.find('.fa-tag')
				.parent()
				.find('a')
				.map((__, genre) => $(genre).text().trim())
				.get()
				.filter(Boolean);

			return { title, link, thumbnail, postedBy, releaseTime, genres };
		})
		.get()
		.filter((item) => item.title && item.link);
}

const kusonime = {
	latest: async function () {
		try {
			const baseUrl = getBaseUrl();
			const html = await fetchHtml(`${baseUrl}/`);
			const $ = cheerio.load(html);
			return { data: parseKoverList($, baseUrl) };
		} catch (error) {
			console.error('[KUSONIME] Error in latest:', error);
			return {
				data: [],
				error: `Gagal mengambil anime terbaru Kusonime: ${formatProxyHttpError({ error, context: getHostLabel(getBaseUrl()), envKey: 'KUSONIME_PROXY' })}`,
			};
		}
	},

	search: async function (query) {
		try {
			const baseUrl = getBaseUrl();
			const searchUrl = `${baseUrl}/?s=${encodeURIComponent(query)}&post_type=post`;
			const html = await fetchHtml(searchUrl);
			const $ = cheerio.load(html);
			return { data: parseKoverList($, baseUrl) };
		} catch (error) {
			console.error('[KUSONIME] Error in search:', error);
			return {
				data: [],
				error: `Gagal mencari anime di Kusonime: ${formatProxyHttpError({ error, context: getHostLabel(getBaseUrl()), envKey: 'KUSONIME_PROXY' })}`,
			};
		}
	},

	detail: async function (url) {
		try {
			const baseUrl = getBaseUrl();
			const html = await fetchHtml(url);
			const $ = cheerio.load(html);

			const info = {};
			$('.info p').each((_, element) => {
				const text = $(element).text().trim();
				if (text.includes(':')) {
					const idx = text.indexOf(':');
					const key = text.slice(0, idx).trim();
					const value = text.slice(idx + 1).trim();
					if (key && value) info[key] = value;
				}
			});

			const synopsis = $('.lexot p')
				.map((_, element) => {
					const $el = $(element);
					if ($el.closest('.info, .smokeddlrh, .smokeddl, .dlbodz').length > 0) return null;
					const text = $el.text().trim();
					if (
						!text ||
						/^(Released on|Credit|Sinopsis|Download|Link Download)/i.test(text) ||
						text.includes('kusonime.com') ||
						text.length < 30
					) {
						return null;
					}
					return text;
				})
				.get()
				.filter(Boolean);

			const downloads = [];
			const parseRows = ($scope) => {
				const rows = [];
				$scope.find('.smokeurlrh, .smokeurl').each((_, row) => {
					const $row = $(row);
					const quality = $row.find('strong').first().text().trim() || 'Download';
					const links = [];
					$row.find('a').each((__, link) => {
						const $link = $(link);
						const href = $link.attr('href');
						const name = $link.text().trim() || 'Link';
						if (href) links.push({ name, url: resolveUrl(href, baseUrl) });
					});
					if (links.length > 0) {
						rows.push({ quality, links });
					}
				});
				return rows;
			};

			const boxes = $('.smokeddlrh, .smokeddl');
			if (boxes.length > 0) {
				boxes.each((_, box) => {
					const $box = $(box);
					const heading = $box.find('.smokettlrh, .smokettl').first().text().trim();
					const rows = parseRows($box);
					if (rows.length > 0) {
						downloads.push({ heading, rows });
					}
				});
			}

			if (downloads.length === 0) {
				const fallbackRows = parseRows($.root());
				if (fallbackRows.length > 0) {
					downloads.push({ heading: '', rows: fallbackRows });
				}
			}

			const title =
				$('.jdlz').first().text().trim() ||
				$('h1').first().text().trim() ||
				$('title').text().split('|')[0].trim();

			return {
				data: {
					title,
					thumbnail: resolveUrl($('.post-thumb img, .lexot img').first().attr('src') || '', baseUrl),
					views: $('.viewoy').first().text().trim(),
					info,
					synopsis: synopsis.join('\n\n'),
					downloads,
					url,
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

function formatHelp(usedPrefix) {
	return (
		`Gunakan format:\n` +
		`- *${usedPrefix}kusonime latest* : Anime batch terbaru\n` +
		`- *${usedPrefix}kusonime search <judul>* : Cari anime di Kusonime\n` +
		`- *${usedPrefix}kusonime detail <url>* : Detail & link download anime`
	);
}

function formatAnimeList(header, items, usedPrefix) {
	const list = items
		.slice(0, 10)
		.map((item, i) => {
			return (
				`${i + 1}. *${item.title}*\n` +
				`Genre : ${item.genres.join(', ') || '-'}\n` +
				`Rilis : ${item.releaseTime || '-'}\n` +
				`Link : ${item.link}`
			);
		})
		.join('\n\n');

	return `${header}\n\n${list}\n\n_Ketik *${usedPrefix}kusonime detail <url>* untuk melihat detail & link download._`;
}

async function sendDetail(m, conn, url) {
	const { data, error } = await kusonime.detail(url);
	if (error || !data) return m.reply(error || 'Detail anime tidak ditemukan.');

	const infoText = Object.entries(data.info)
		.map(([k, v]) => `• *${k}:* ${v}`)
		.join('\n');

	const synopsisPreview =
		data.synopsis && data.synopsis.length > 500 ? `${data.synopsis.slice(0, 500)}...` : data.synopsis || '-';

	let dlText = '';
	for (const batch of data.downloads) {
		if (batch.heading) dlText += `\n📦 *${batch.heading}*\n`;
		for (const row of batch.rows) {
			dlText += `\n*Resolusi ${row.quality}:*\n`;
			for (const item of row.links) {
				dlText += `  • ${item.name}: ${item.url}\n`;
			}
		}
	}

	const caption =
		`🎬 *${data.title}*\n\n` +
		`${infoText || '-'}\n\n` +
		`📖 *Sinopsis:*\n${synopsisPreview}\n\n` +
		`📥 *Link Download:*${dlText || '\n- Tidak ditemukan link download'}`;

	if (data.thumbnail) {
		try {
			const imgBuffer = await fetchImageBuffer(data.thumbnail);
			await conn.sendMessage(m.chat, { image: imgBuffer, caption: caption.trim() }, { quoted: m });
			return;
		} catch (imgErr) {
			console.error('[KUSONIME] Gagal unduh thumbnail, kirim teks saja:', imgErr.message);
		}
	}

	return m.reply(caption.trim());
}

const handler = async (m, { conn, args, text, usedPrefix, command }) => {
	// Kompatibilitas alias lama: .kusonimedetail <url> / .kusonime-detail <url>
	if (/^kusonime-?detail$/i.test(command)) {
		const targetUrl = (args[0] || text || '').trim();
		if (!targetUrl) {
			return m.reply(`Masukkan URL Kusonime!\nContoh: *${usedPrefix}kusonime detail https://kusonime.com/...*`);
		}
		return await sendDetail(m, conn, targetUrl);
	}

	const subcmd = (args[0] || '').toLowerCase();

	if (!subcmd) {
		return m.reply(formatHelp(usedPrefix));
	}

	// Jika user langsung menempelkan URL Kusonime tanpa kata "detail"
	if (/^https?:\/\/[^/\s]*kusonime\.[^\s]+/i.test(args[0])) {
		return await sendDetail(m, conn, args[0].trim());
	}

	switch (subcmd) {
		case 'latest':
		case 'terbaru':
		case 'new': {
			const { data, error } = await kusonime.latest();
			if (error) return m.reply(error);
			if (!data || data.length === 0) return m.reply('Tidak ada data anime terbaru ditemukan di Kusonime.');
			return m.reply(formatAnimeList('*Anime Batch Terbaru (Kusonime):*', data, usedPrefix));
		}

		case 'search':
		case 'cari':
		case 's': {
			const query = args.slice(1).join(' ').trim();
			if (!query) {
				return m.reply(`Masukkan judul anime yang ingin dicari.\nContoh: *${usedPrefix}kusonime search naruto*`);
			}
			const { data, error } = await kusonime.search(query);
			if (error) return m.reply(error);
			if (!data || data.length === 0) return m.reply(`Tidak ditemukan hasil pencarian Kusonime untuk "${query}".`);
			return m.reply(formatAnimeList(`*Hasil Pencarian Kusonime: ${query}*`, data, usedPrefix));
		}

		case 'detail':
		case 'dl':
		case 'download':
		case 'info': {
			const targetUrl = (args[1] || '').trim();
			if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
				return m.reply(
					`Masukkan URL anime dari Kusonime.\nContoh: *${usedPrefix}kusonime detail https://kusonime.com/...*`
				);
			}
			return await sendDetail(m, conn, targetUrl);
		}

		default:
			return m.reply(`Sub-perintah "${args[0]}" tidak dikenal.\n\n${formatHelp(usedPrefix)}`);
	}
};

handler.help = ['kusonime latest', 'kusonime search <judul>', 'kusonime detail <url>'];
handler.tags = ['anime'];
handler.command = /^(kusonime|kusonime-detail|kusonimedetail)$/i;

export default handler;
