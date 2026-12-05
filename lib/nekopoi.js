import * as cheerio from 'cheerio';
import {
	fetchTextWithProxy,
	fetchBufferWithProxy,
	formatProxyHttpError,
	isInternetPositifHtml,
	isCloudflareChallenge,
	ProxyFetchError,
} from './proxyFetch.js';

function getBaseUrl() {
	return (globalThis.nekopoiBaseUrl || process.env.NEKOPOI_BASE_URL || 'https://nekopoi.care').replace(/\/+$/, '');
}

function getDefaultHeaders(baseUrl = getBaseUrl()) {
	return {
		'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
		Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
		'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
		Referer: `${baseUrl}/`,
		'Cache-Control': 'no-cache',
		'Upgrade-Insecure-Requests': '1',
		'Sec-Fetch-Dest': 'document',
		'Sec-Fetch-Mode': 'navigate',
		'Sec-Fetch-Site': 'same-origin',
	};
}

function resolveUrl(rawUrl = '', baseUrl = getBaseUrl()) {
	if (!rawUrl) return '';
	try {
		return new URL(rawUrl, `${baseUrl}/`).href;
	} catch {
		return rawUrl;
	}
}

function extractBgUrl(style = '') {
	const match = String(style).match(/url\(['"]?(.*?)['"]?\)/i);
	return match ? match[1] : '';
}

function getHostLabel(url) {
	try {
		return new URL(url).hostname;
	} catch {
		return 'nekopoi.care';
	}
}

async function fetchHtml(url, options = {}) {
	const baseUrl = getBaseUrl();
	const context = getHostLabel(url);
	const headers = {
		...getDefaultHeaders(baseUrl),
		...(options.headers || {}),
	};

	const { status, ok, statusText, text, usedProxy, maskedProxy } = await fetchTextWithProxy(url, {
		scope: 'nekopoi',
		proxy: options.proxy || null,
		headers,
		timeout: options.timeout || 20000,
		fallbackDirect: options.fallbackDirect,
	});

	if (isInternetPositifHtml(text)) {
		throw new ProxyFetchError(
			formatProxyHttpError({
				status,
				body: text,
				context,
				envKey: 'NEKOPOI_PROXY',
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
				envKey: 'NEKOPOI_PROXY',
				usedProxy,
				maskedProxy,
			}),
			{ status: ok ? 403 : status, statusText, body: text, usedProxy, maskedProxy }
		);
	}

	return text;
}

class NekoPoi {
	async fetchBuffer(url, options = {}) {
		const baseUrl = getBaseUrl();
		const targetUrl = resolveUrl(url, baseUrl);
		const { buffer } = await fetchBufferWithProxy(targetUrl, {
			scope: 'nekopoi',
			proxy: options.proxy || null,
			context: getHostLabel(targetUrl),
			envKey: 'NEKOPOI_PROXY',
			headers: {
				'User-Agent': getDefaultHeaders(baseUrl)['User-Agent'],
				Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
				Referer: `${baseUrl}/`,
			},
			timeout: options.timeout || 15000,
			fallbackDirect: options.fallbackDirect,
		});
		return buffer;
	}

	async latest(options = {}) {
		try {
			const baseUrl = getBaseUrl();
			const html = await fetchHtml(baseUrl, options);
			const $ = cheerio.load(html);

			const series = [];
			const episode = [];

			// Rekomendasi / Ticker
			$('.nk-ticker ul li, .animeseries ul li').each((_, element) => {
				const a = $(element).find('a').first();
				const htmlContent = a.attr('original-title');
				if (htmlContent) {
					const exec = cheerio.load(htmlContent);
					const info = {};
					exec('.nk-tooltip-detail p, .areadetail p').each((_, infoElement) => {
						const name = exec(infoElement).find('b').text().trim().replace(':', '');
						const value = exec(infoElement).text().replace(`${name}:`, '').trim();
						if (name) info[name.split(' ').join('_').toLowerCase().trim()] = value;
					});

					series.push({
						title: exec('.nk-tooltip-card h2, .infoarea h2').first().text().trim() || a.text().trim(),
						thumbnail: resolveUrl(exec('.nk-tooltip-img, .areabaru img').attr('src') || '', baseUrl),
						...info,
						url: resolveUrl(a.attr('href') || '', baseUrl),
					});
				}
			});

			// Post terbaru (mendukung struktur baru .nk-post-card dan struktur lama)
			$('.nk-post-card, .nk-search-results ul li, #boxid .eropost').each((_, element) => {
				const a = $(element).find('.nk-post-meta h2 a, a.nk-search-item, .eroinfo h2 a, a').first();
				const title = $(element).find('.nk-post-meta h2 a, .nk-search-info h2, .eroinfo h2 a').first().text().trim();
				const release = $(element).find('.nk-post-meta > span, .nk-search-desc, .eroinfo span').first().text().trim();
				const thumbStyle = $(element).find('.nk-thumb-crop, .nk-search-thumb').attr('style') || '';
				const rawImg = extractBgUrl(thumbStyle) || $(element).find('img').attr('data-src') || $(element).find('img').attr('src') || '';
				const images = resolveUrl(rawImg, baseUrl);
				const url = resolveUrl(a.attr('href') || $(element).find('a').first().attr('href') || '', baseUrl);
				if (title && url) {
					episode.push({
						title,
						release,
						images,
						url,
					});
				}
			});

			return { series, episode };
		} catch (error) {
			if (error instanceof ProxyFetchError) throw error;
			throw new Error(`Gagal mengambil data terbaru: ${error.message}`);
		}
	}

	async detail(url, options = {}) {
		try {
			const baseUrl = getBaseUrl();
			const html = await fetchHtml(url, options);
			const $ = cheerio.load(html);

			const result = {
				metadata: {},
				episode: [],
			};

			// Judul & thumbnail
			result.metadata.title =
				$('.nk-series-synopsis > b, .nk-post-header h1, .animeinfos .infoarea h2').first().text().trim() ||
				$('title').text().split('–')[0].trim();

			const posterStyle = $('.nk-series-poster').attr('style') || '';
			result.metadata.thumbnail = resolveUrl(
				extractBgUrl(posterStyle) || $('.nk-featured-img img, .animeinfos .imgdesc img').first().attr('src') || '',
				baseUrl
			);

			result.metadata.sinopsis =
				$('.nk-series-synopsis p, .nk-post-body .konten, .animeinfos p')
					.map((_, el) => $(el).text().trim())
					.get()
					.filter(Boolean)
					.join('\n') || '';

			// Informasi detail anime (mendukung struktur baru .nk-series-meta-list dan lama)
			$('.nk-series-meta-list ul li, .animeinfos .listinfo ul li, .nk-post-body .konten p').each((_, element) => {
				const name = $(element).find('b, strong').first().text().trim().replace(':', '');
				const fullText = $(element).text().trim();
				if (name) {
					const value = fullText.replace(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:?\\s*`, 'i'), '').trim();
					result.metadata[name.toLowerCase()] = value;
				}
			});

			// Daftar episode (mendukung .nk-episode-grid dan struktur lama)
			$('.nk-episode-grid ul li, .animeinfos .episodelist ul li, .nk-related-list li').each((_, element) => {
				const a = $(element).find('a.nk-episode-card, .nk-related-title a, a').first();
				const title =
					$(element).find('.nk-episode-card-title, .nk-related-title a').first().text().trim() ||
					a.text().trim();
				const epUrl = resolveUrl(a.attr('href') || '', baseUrl);
				const date = $(element).find('.nk-episode-card-date').first().text().trim();
				if (title && epUrl) {
					result.episode.push({
						title,
						date,
						url: epUrl,
					});
				}
			});

			return result;
		} catch (error) {
			if (error instanceof ProxyFetchError) throw error;
			throw new Error(`Gagal mengambil detail: ${error.message}`);
		}
	}

	async episode(url, options = {}) {
		try {
			const baseUrl = getBaseUrl();
			const html = await fetchHtml(url, options);
			const $ = cheerio.load(html);

			const result = {
				metadata: {},
				download: [],
			};

			const title =
				$('.nk-post-header h1, h1').first().text().trim() ||
				$('.nk-featured-img img, .contentpost img').first().attr('title') ||
				'';
			const images = resolveUrl($('.nk-featured-img img, .contentpost img').first().attr('src') || '', baseUrl);
			const synopsis = $('.nk-post-body .konten, .contentpost .konten').text().trim();

			result.metadata = { title, images, synopsis };
			result.metadata.stream = resolveUrl($('#nk-player iframe, #show-stream iframe, iframe').first().attr('src') || '', url);

			$('.nk-download-row, .liner').each((_, element) => {
				const name = $(element).find('.nk-download-name, .name').text().trim();
				const links = [];

				$(element)
					.find('.nk-download-links a, .listlink a')
					.each((_, link) => {
						const href = $(link).attr('href');
						if (href) {
							links.push({
								name: $(link).text().trim(),
								url: resolveUrl(href, baseUrl),
							});
						}
					});

				if (name) {
					result.download.push({
						title: name,
						source: links,
					});
				}
			});

			return result;
		} catch (error) {
			if (error instanceof ProxyFetchError) throw error;
			throw new Error(`Gagal mengambil data episode: ${error.message}`);
		}
	}

	async search(q, options = {}) {
		try {
			const baseUrl = getBaseUrl();
			const searchUrl = `${baseUrl}/?s=${encodeURIComponent(q).replace(/%20/g, '+')}`;
			const html = await fetchHtml(searchUrl, options);

			const $ = cheerio.load(html);
			const episode = [];

			// Mendukung struktur baru (.nk-search-results) dan struktur lama (.result)
			$('.nk-search-results ul li, .result ul li, article').each((_, element) => {
				const a = $(element).find('a.nk-search-item, a').first();
				const link = resolveUrl(a.attr('href') || $(element).find('h2 a').attr('href') || '', baseUrl);
				const title = $(element).find('.nk-search-info h2, h2').first().text().trim();
				const desc = $(element).find('.nk-search-desc, p').first().text().trim();

				const thumbStyle = $(element).find('.nk-search-thumb, .thumb').attr('style') || '';
				const rawImg =
					extractBgUrl(thumbStyle) ||
					$(element).find('img').attr('data-src') ||
					$(element).find('img').attr('src') ||
					'';
				const images = resolveUrl(rawImg, baseUrl);

				if (title && link) {
					episode.push({
						title,
						type: link.includes('/hentai/')
							? 'Hentai Series'
							: title.startsWith('[3D]')
								? '3D Hentai'
								: title.startsWith('[L2D]')
									? 'L2D Hentai'
									: 'Hentai Episodes',
						desc,
						images,
						url: link,
					});
				}
			});

			console.log(`[NEKOPOI] Search "${q}": found ${episode.length} items from ${searchUrl}`);
			return episode;
		} catch (error) {
			if (error instanceof ProxyFetchError) throw error;
			throw new Error(`Gagal mengambil hasil pencarian: ${error.message}`);
		}
	}
}

const nekopoi = new NekoPoi();
export { NekoPoi, nekopoi };
export default nekopoi;
