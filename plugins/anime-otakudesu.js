import * as cheerio from 'cheerio';
import {
	fetchTextWithProxy,
	fetchBufferWithProxy,
	formatProxyHttpError,
	isInternetPositifHtml,
	isCloudflareChallenge,
	ProxyFetchError,
} from '../lib/proxyFetch.js';

const episodeHeader = 'Daftar episode:';
const downloadHeader = 'Download link:';
const separator = '========================';
const ANILIST_API_URL = 'https://graphql.anilist.co';
const LOLHUMAN_CACHE_TTL_MS = 30 * 60 * 1000;

// Cache ringan URL -> metadata hasil search agar slug singkatan (mis. nrt-sub-indo) tetap bisa dipetakan ke judul asli
const searchResultCache = new Map();
// Cache respons LolHuman (hemat kuota harian)
const lolhumanCache = new Map();

function getBaseUrl() {
	return (globalThis.otakudesuBaseUrl || process.env.OTAKUDESU_BASE_URL || 'https://otakudesu.blog').replace(/\/+$/, '');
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
		return 'otakudesu.blog';
	}
}

function formatHttpError(error, context = getHostLabel(getBaseUrl())) {
	return formatProxyHttpError({
		error,
		context,
		envKey: 'OTAKUDESU_PROXY',
	});
}

function rememberSearchResult(item) {
	if (!item?.url || !item?.title) return;
	const normalizedUrl = item.url.replace(/\/+$/, '');
	if (searchResultCache.size >= 200) {
		const firstKey = searchResultCache.keys().next().value;
		if (firstKey) searchResultCache.delete(firstKey);
	}
	searchResultCache.set(normalizedUrl, item);
}

function cleanAnimeTitle(rawTitle = '') {
	return String(rawTitle || '')
		.replace(/\s*\(Episode\s*\d+.*?\)/gi, '')
		.replace(/\s*Subtitle Indonesia/gi, '')
		.replace(/\s*Sub\s*Indo/gi, '')
		.replace(/\s*Batch/gi, '')
		.trim();
}

function extractQueryFromInput(input = '') {
	const raw = String(input || '').trim();
	if (!raw) return '';

	const normalizedUrl = raw.replace(/\/+$/, '');
	const cached = searchResultCache.get(normalizedUrl);
	if (cached?.title) {
		return cleanAnimeTitle(cached.title);
	}

	if (/^https?:\/\//i.test(raw)) {
		try {
			const parsed = new URL(raw);
			const segments = parsed.pathname.split('/').filter(Boolean);
			const slug = segments[segments.length - 1] || '';
			return slug
				.replace(/-(?:sub-?indo|subtitle-indonesia|batch|episode-\d+.*)$/i, '')
				.replace(/[-_]+/g, ' ')
				.trim();
		} catch {
			return raw;
		}
	}

	return cleanAnimeTitle(raw);
}

function extractAniListId(input = '') {
	const m = String(input || '').match(/anilist\.co\/anime\/(\d+)/i);
	return m ? Number(m[1]) : null;
}

function stripHtml(text = '') {
	return String(text || '')
		.replace(/<br\s*\/?>/gi, '\n')
		.replace(/<[^>]+>/g, '')
		.replace(/&quot;/g, '"')
		.replace(/&#039;|&apos;/g, "'")
		.replace(/&amp;/g, '&')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

function formatWibDate(unixSec) {
	if (!unixSec) return { day: '-', date: '-' };
	try {
		const dt = new Date(unixSec * 1000);
		const day = new Intl.DateTimeFormat('id-ID', { weekday: 'long', timeZone: 'Asia/Jakarta' }).format(dt);
		const date = new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short', timeZone: 'Asia/Jakarta' }).format(dt);
		return { day, date };
	} catch {
		return { day: '-', date: '-' };
	}
}

function formatAniListDate(dateObj) {
	if (!dateObj?.year) return '-';
	const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
	const m = dateObj.month ? months[dateObj.month - 1] || dateObj.month : '';
	const d = dateObj.day ? `${dateObj.day} ` : '';
	return `${d}${m ? `${m} ` : ''}${dateObj.year}`.trim();
}

async function queryAniList(query, variables = {}) {
	const res = await fetch(ANILIST_API_URL, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Accept: 'application/json',
			'User-Agent': 'Elaina-MD/1.0',
		},
		body: JSON.stringify({ query, variables }),
		signal: AbortSignal.timeout(15000),
	});
	if (!res.ok) {
		throw new Error(`AniList HTTP ${res.status}`);
	}
	const json = await res.json();
	if (json?.errors?.length) {
		throw new Error(json.errors[0]?.message || 'AniList GraphQL error');
	}
	return json?.data;
}

async function fetchLolHumanSearch(query) {
	const apiKey = (globalThis.lolkey || process.env.LOLHUMAN_API_KEY || '').trim();
	if (!apiKey || !query) return null;

	const cacheKey = query.toLowerCase().trim();
	const cached = lolhumanCache.get(cacheKey);
	if (cached && Date.now() < cached.expiresAt) {
		return cached.data;
	}

	const url = `https://api.lolhuman.xyz/api/otakudesusearch?apikey=${encodeURIComponent(apiKey)}&query=${encodeURIComponent(query)}`;
	const res = await fetch(url, {
		headers: { 'User-Agent': 'Elaina-MD/1.0', Accept: 'application/json' },
		signal: AbortSignal.timeout(15000),
	});
	const json = await res.json().catch(() => null);
	if (!res.ok || json?.status !== 200 || !json?.result || typeof json.result !== 'object') {
		const reason = json?.message || `HTTP ${res.status}`;
		throw new Error(`LolHuman API: ${reason}`);
	}

	lolhumanCache.set(cacheKey, {
		data: json.result,
		expiresAt: Date.now() + LOLHUMAN_CACHE_TTL_MS,
	});
	return json.result;
}

async function fetchHtml(url, extraHeaders = {}) {
	const baseUrl = getBaseUrl();
	const context = getHostLabel(url);
	const { status, ok, statusText, text, usedProxy, maskedProxy } = await fetchTextWithProxy(url, {
		scope: 'otakudesu',
		headers: {
			...getDefaultHeaders(baseUrl),
			...extraHeaders,
		},
		timeout: 20000,
	});

	if (isInternetPositifHtml(text)) {
		throw new ProxyFetchError(
			formatProxyHttpError({
				status,
				body: text,
				context,
				envKey: 'OTAKUDESU_PROXY',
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
				envKey: 'OTAKUDESU_PROXY',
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
	// Gambar dari AniList / CDN publik tidak perlu proxy Otakudesu
	if (/anilist\.co|s4\.anilist\.co|myanimelist\.net/i.test(targetUrl)) {
		const res = await fetch(targetUrl, {
			headers: { 'User-Agent': 'Elaina-MD/1.0' },
			signal: AbortSignal.timeout(15000),
		});
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		return Buffer.from(await res.arrayBuffer());
	}

	const { buffer } = await fetchBufferWithProxy(targetUrl, {
		scope: 'otakudesu',
		context: getHostLabel(targetUrl),
		envKey: 'OTAKUDESU_PROXY',
		headers: {
			'User-Agent': getDefaultHeaders(baseUrl)['User-Agent'],
			Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
			Referer: `${baseUrl}/`,
		},
		timeout: 15000,
	});
	return buffer;
}

async function latestAnime() {
	try {
		const url = `${getBaseUrl()}/ongoing-anime/`;
		const data = await fetchHtml(url);
		const $ = cheerio.load(data);

		const animeList = [];

		$('.venz ul li').each((_, elem) => {
			const title = $(elem).find('h2.jdlflm').text().trim();
			const episode = $(elem).find('.epz').text().replace(/Episode\s*/i, '').trim();
			const releaseDay = $(elem).find('.epztipe').text().trim();
			const releaseDate = $(elem).find('.newnime').text().trim();
			const image = $(elem).find('.thumbz img').attr('src') || '';
			const link = $(elem).find('.thumb a').attr('href') || '';

			if (title && link) {
				const item = { title, episode, releaseDay, releaseDate, image, link };
				animeList.push(item);
				rememberSearchResult({ title, url: link, image });
			}
		});

		if (animeList.length > 0) {
			return { source: 'otakudesu', items: animeList };
		}
	} catch (error) {
		console.warn('[OTAKUDESU] Direct latestAnime gagal, fallback ke AniList:', error?.message || error);
	}

	// Fallback: AniList GraphQL (ongoing anime trending musim ini)
	try {
		const data = await queryAniList(
			`query {
				Page(page: 1, perPage: 10) {
					media(type: ANIME, status: RELEASING, sort: [TRENDING_DESC]) {
						id
						title { romaji english native }
						episodes
						averageScore
						nextAiringEpisode { episode airingAt }
						coverImage { large }
						siteUrl
					}
				}
			}`
		);
		const media = data?.Page?.media || [];
		const items = media.map((m) => {
			const title = m.title?.romaji || m.title?.english || m.title?.native || 'Unknown';
			const currentEp = m.nextAiringEpisode?.episode
				? Math.max(1, m.nextAiringEpisode.episode - 1)
				: m.episodes || '?';
			const sched = formatWibDate(m.nextAiringEpisode?.airingAt);
			return {
				title,
				episode: `${currentEp}${m.episodes ? ` / ${m.episodes}` : ''}`,
				releaseDay: sched.day,
				releaseDate: sched.date,
				score: m.averageScore ? `${(m.averageScore / 10).toFixed(1)}` : '-',
				image: m.coverImage?.large || '',
				link: m.siteUrl || `https://anilist.co/anime/${m.id}`,
			};
		});
		if (items.length > 0) {
			return { source: 'anilist', items };
		}
	} catch (fallbackErr) {
		console.error('[OTAKUDESU] Fallback AniList latestAnime gagal:', fallbackErr);
		return { error: `Gagal mengambil data anime terbaru: ${fallbackErr.message || fallbackErr}` };
	}

	return { error: 'Tidak ada data anime terbaru ditemukan.' };
}

async function animeDetailFromAniList(input) {
	const aniId = extractAniListId(input);
	const searchTitle = aniId ? null : extractQueryFromInput(input);
	if (!aniId && !searchTitle) return null;

	const query = aniId
		? `query ($id: Int) {
			Media(id: $id, type: ANIME) {
				id
				title { romaji english native }
				averageScore
				format
				status
				episodes
				duration
				startDate { year month day }
				studios(isMain: true) { nodes { name } }
				genres
				description(asHtml: false)
				coverImage { extraLarge large }
				siteUrl
			}
		}`
		: `query ($search: String) {
			Media(search: $search, type: ANIME) {
				id
				title { romaji english native }
				averageScore
				format
				status
				episodes
				duration
				startDate { year month day }
				studios(isMain: true) { nodes { name } }
				genres
				description(asHtml: false)
				coverImage { extraLarge large }
				siteUrl
			}
		}`;

	const data = await queryAniList(query, aniId ? { id: aniId } : { search: searchTitle });
	const m = data?.Media;
	if (!m) return null;

	const statusMap = {
		RELEASING: 'Ongoing',
		FINISHED: 'Completed',
		NOT_YET_RELEASED: 'Belum Tayang',
		CANCELLED: 'Dibatalkan',
		HIATUS: 'Hiatus',
	};

	return {
		source: 'anilist',
		title: m.title?.romaji || m.title?.english || searchTitle || 'Unknown',
		titleJapanese: m.title?.native || '-',
		description: '',
		image: m.coverImage?.extraLarge || m.coverImage?.large || '',
		score: m.averageScore ? `${(m.averageScore / 10).toFixed(1)} / 10` : '-',
		rating: '-',
		producer: '-',
		type: m.format || '-',
		status: statusMap[m.status] || m.status || '-',
		totalEpisodes: m.episodes ? String(m.episodes) : 'Ongoing / ?',
		duration: m.duration ? `${m.duration} menit` : '-',
		releaseDate: formatAniListDate(m.startDate),
		studio: (m.studios?.nodes || []).map((s) => s.name).filter(Boolean).join(', ') || '-',
		genres: (m.genres || []).join(', ') || '-',
		synopsis: stripHtml(m.description) || '-',
		url: /^https?:\/\//i.test(input) ? input : m.siteUrl || `https://anilist.co/anime/${m.id}`,
		anilistUrl: m.siteUrl || `https://anilist.co/anime/${m.id}`,
	};
}

async function animeDetail(input) {
	const isOtakuUrl = /^https?:\/\/[^/]*otakudesu/i.test(input);
	let primaryError = null;

	if (isOtakuUrl) {
		try {
			const data = await fetchHtml(input);
			const $ = cheerio.load(data);

			const infoBox = $('.infozingle');
			const getField = (label) => {
				let value = '';
				infoBox.find('p').each((_, el) => {
					const text = $(el).text().trim();
					const regex = new RegExp(`^${label}\\s*:\\s*`, 'i');
					if (regex.test(text)) {
						value = text.replace(regex, '').trim();
						return false;
					}
				});
				return value || '-';
			};

			const title =
				getField('Judul') !== '-'
					? getField('Judul')
					: $('.jdlrx h1').first().text().trim() || $('title').text().split('|')[0].trim();
			const description = $('meta[name="description"]').attr('content') || '';
			const image = $('.fotoanime img').first().attr('src') || $('meta[property="og:image"]').attr('content') || '';
			const publishedTime = $('meta[property="article:published_time"]').attr('content') || '';
			const modifiedTime = $('meta[property="article:modified_time"]').attr('content') || '';

			const titleJapanese = getField('Japanese');
			const score = getField('Skor');
			const rating = getField('Rating');
			const producer = getField('Produser');
			const type = getField('Tipe');
			const status = getField('Status');
			const totalEpisodes = getField('Total Episode');
			const duration = getField('Durasi');
			const releaseDate = getField('Tanggal Rilis');
			const studio = getField('Studio');
			const genres =
				infoBox
					.find('p')
					.filter((_, el) => /^Genre\s*:/i.test($(el).text().trim()))
					.find('a')
					.map((_, el) => $(el).text().trim())
					.get()
					.join(', ') || getField('Genre');
			const synopsis =
				$('.sinopc p')
					.map((_, el) => $(el).text().trim())
					.get()
					.filter(Boolean)
					.join('\n') || '-';

			return {
				source: 'otakudesu',
				title,
				titleJapanese,
				description,
				image,
				publishedTime,
				modifiedTime,
				score,
				rating,
				producer,
				type,
				status,
				totalEpisodes,
				duration,
				releaseDate,
				studio,
				genres,
				synopsis,
				url: input,
			};
		} catch (error) {
			primaryError = error;
			console.warn('[OTAKUDESU] Direct animeDetail gagal, fallback ke API:', error?.message || error);
		}
	}

	// Fallback 1: AniList GraphQL
	try {
		const ani = await animeDetailFromAniList(input);
		if (ani) return ani;
	} catch (err) {
		console.warn('[OTAKUDESU] Fallback AniList animeDetail gagal:', err?.message || err);
	}

	// Fallback 2: LolHuman otakudesusearch
	try {
		const query = extractQueryFromInput(input);
		const res = await fetchLolHumanSearch(query);
		if (res) {
			return {
				source: 'lolhuman',
				title: res.title || res.judul || query,
				titleJapanese: res.japanese || '-',
				description: '',
				image: '',
				score: res.rating || '-',
				rating: res.rating || '-',
				producer: res.producers || '-',
				type: res.type || '-',
				status: '-',
				totalEpisodes: res.episodes ? String(res.episodes) : '-',
				duration: res.duration || '-',
				releaseDate: res.aired || '-',
				studio: res.studios || '-',
				genres: res.genres || '-',
				synopsis: '-',
				url: input,
			};
		}
	} catch (err) {
		console.warn('[OTAKUDESU] Fallback LolHuman animeDetail gagal:', err?.message || err);
	}

	return {
		error: `Gagal mengambil detail anime: ${primaryError ? formatHttpError(primaryError) : 'Anime tidak ditemukan.'}`,
	};
}

async function searchAnime(query) {
	try {
		const searchUrl = `${getBaseUrl()}/?s=${encodeURIComponent(query)}&post_type=anime`;
		const data = await fetchHtml(searchUrl);

		const $ = cheerio.load(data);
		const results = [];

		$('.chivsrc > li').each((_, el) => {
			const image = $(el).find('img').attr('src') || '';
			const title = $(el).find('h2 a').text().trim();
			const url = $(el).find('h2 a').attr('href') || '';
			const genres = [];
			$(el)
				.find('.set')
				.eq(0)
				.find('a')
				.each((_, genre) => {
					genres.push($(genre).text().trim());
				});
			const status = $(el).find('.set').eq(1).text().replace(/^Status\s*:\s*/i, '').trim() || '-';
			const rating = $(el).find('.set').eq(2).text().replace(/^Rating\s*:\s*/i, '').trim() || '-';

			if (title && url) {
				const item = { title, url, image, genres, status, rating };
				results.push(item);
				rememberSearchResult(item);
			}
		});

		return results;
	} catch (error) {
		console.warn('[OTAKUDESU] Direct searchAnime gagal, fallback ke AniList:', error?.message || error);
		try {
			const data = await queryAniList(
				`query ($search: String) {
					Page(page: 1, perPage: 10) {
						media(search: $search, type: ANIME) {
							id
							title { romaji english }
							status
							averageScore
							genres
							coverImage { large }
							siteUrl
						}
					}
				}`,
				{ search: query }
			);
			return (data?.Page?.media || []).map((m) => ({
				title: m.title?.romaji || m.title?.english || 'Unknown',
				url: m.siteUrl || `https://anilist.co/anime/${m.id}`,
				image: m.coverImage?.large || '',
				genres: m.genres || [],
				status: m.status || '-',
				rating: m.averageScore ? `${(m.averageScore / 10).toFixed(1)}` : '-',
			}));
		} catch {
			return { error: `Gagal mencari anime: ${formatHttpError(error)}` };
		}
	}
}

async function episodeData(input) {
	const isOtakuUrl = /^https?:\/\/[^/]*otakudesu/i.test(input);
	let primaryError = null;

	if (isOtakuUrl) {
		try {
			const data = await fetchHtml(input);
			const $ = cheerio.load(data);

			let targetList = null;
			$('.episodelist').each((_, el) => {
				const heading = $(el).find('.monktit').text().trim();
				if (/episode\s*list/i.test(heading)) {
					targetList = $(el);
					return false;
				}
			});

			const scope = targetList || $('.episodelist').first();
			const episodes = [];

			scope.find('ul li').each((_, element) => {
				const title = $(element).find('a').text().trim();
				const epUrl = $(element).find('a').attr('href') || '';
				const date = $(element).find('.zeebr').text().trim();

				if (title && epUrl) {
					episodes.push({ title, url: epUrl, date });
				}
			});

			const pageTitle =
				$('.jdlrx h1').first().text().trim() ||
				scope.find('.monktit').first().text().trim() ||
				$('title').text().split('|')[0].trim();

			return {
				source: 'otakudesu',
				title: pageTitle,
				episodes,
			};
		} catch (error) {
			primaryError = error;
			console.warn('[OTAKUDESU] Direct episodeData gagal, fallback ke LolHuman:', error?.message || error);
		}
	}

	// Fallback: LolHuman otakudesusearch (mengembalikan daftar episode + link download)
	try {
		const query = extractQueryFromInput(input);
		const res = await fetchLolHumanSearch(query);
		if (res && Array.isArray(res.link_dl) && res.link_dl.length > 0) {
			const episodes = res.link_dl.map((ep, idx) => {
				const firstRes = Array.isArray(ep.link_dl) ? ep.link_dl[0] : null;
				const firstLink = firstRes?.link_dl ? Object.values(firstRes.link_dl)[0] : '';
				return {
					title: ep.title || `Episode ${idx + 1}`,
					url: firstLink || '-',
					date: firstRes ? `${firstRes.reso || ''} (${firstRes.size || '-'})`.trim() : '-',
					resolutions: Array.isArray(ep.link_dl) ? ep.link_dl : [],
				};
			});
			return {
				source: 'lolhuman',
				title: res.title || res.judul || query,
				episodes,
			};
		}
	} catch (fallbackErr) {
		console.warn('[OTAKUDESU] Fallback LolHuman episodeData gagal:', fallbackErr?.message || fallbackErr);
		return {
			error:
				`Gagal mengambil daftar episode.\n` +
				`• Otakudesu: ${primaryError ? formatHttpError(primaryError) : 'URL bukan halaman Otakudesu'}\n` +
				`• Fallback API: ${fallbackErr.message || fallbackErr}`,
		};
	}

	return {
		error: `Gagal mengambil daftar episode: ${primaryError ? formatHttpError(primaryError) : 'Episode tidak ditemukan.'}`,
	};
}

async function videoData(url) {
	try {
		const data = await fetchHtml(url);
		const $ = cheerio.load(data);

		const iframeSrc =
			$('#lightsVideo iframe, .responsive-embed-stream iframe, .player-embed iframe').first().attr('src') || '';

		let playerHtml = typeof data === 'string' ? data : '';
		let activeUrl = url;

		if (iframeSrc) {
			activeUrl = new URL(iframeSrc, url).href;
			playerHtml = await fetchHtml(activeUrl, { Referer: url });
		}

		// 1. Cari URL MP4 langsung (misalnya dari cdn.odcloud.net pada desustream/odcdn)
		const mp4Match = playerHtml.match(/https?:\/\/[^"'\s<>\\]+\.mp4(?:\?[^"'\s<>\\]*)?/i);
		if (mp4Match) {
			return { type: 'direct', url: mp4Match[0], streamUrl: activeUrl };
		}

		// 2. Cari blok sources: [...]
		const sourcesMatch = playerHtml.match(/sources\s*:\s*(\[[\s\S]*?\])/i);
		if (sourcesMatch) {
			try {
				const normalized = sourcesMatch[1]
					.replace(/'/g, '"')
					.replace(/(\w+)\s*:/g, '"$1":')
					.replace(/,\s*([}\]])/g, '$1');
				const parsed = JSON.parse(normalized);
				const fileUrl = parsed?.[0]?.file || parsed?.[0]?.src;
				if (fileUrl) {
					return { type: 'direct', url: fileUrl, streamUrl: activeUrl };
				}
			} catch {
				const fileMatch = sourcesMatch[1].match(/https?:\/\/[^"'\s]+/i);
				if (fileMatch) {
					return { type: 'direct', url: fileMatch[0], streamUrl: activeUrl };
				}
			}
		}

		// 3. Jika berupa embed player eksternal (misal Blogger / Desustream)
		const $p = cheerio.load(playerHtml);
		const nestedIframe = $p('iframe').first().attr('src');
		if (nestedIframe || iframeSrc) {
			return { type: 'embed', url: nestedIframe || iframeSrc, streamUrl: iframeSrc || activeUrl };
		}

		throw new Error('Link video/streaming tidak ditemukan pada halaman episode tersebut.');
	} catch (error) {
		console.error('[OTAKUDESU] Error in videoData:', error);
		throw new Error(formatHttpError(error));
	}
}

async function linkDownloadData(input, episodeIndex = 1) {
	const isOtakuUrl = /^https?:\/\/[^/]*otakudesu/i.test(input);
	let primaryError = null;

	if (isOtakuUrl) {
		try {
			const data = await fetchHtml(input);
			const $ = cheerio.load(data);
			const iframeSrc =
				$('#lightsVideo iframe, .responsive-embed-stream iframe, .player-embed iframe').first().attr('src') || '-';
			const episodes = $('.download ul li, .download li')
				.map((_, element) => {
					const title = $(element).find('strong').first().text().trim();
					const links = $(element)
						.find('a')
						.map((__, linkElement) => ({
							text: $(linkElement).text().trim(),
							url: $(linkElement).attr('href'),
						}))
						.get()
						.filter((l) => l.url);
					const size = $(element).find('i').first().text().trim() || '-';

					return { title, links, size };
				})
				.get()
				.filter((ep) => ep.title || ep.links.length > 0);

			const title =
				$('h1.posttl').first().text().trim() ||
				$('.download h4').first().text().trim() ||
				$('h4').first().text().trim() ||
				$('title').text().split('|')[0].trim();

			return {
				source: 'otakudesu',
				title,
				frame: iframeSrc,
				episodes,
			};
		} catch (error) {
			primaryError = error;
			console.warn('[OTAKUDESU] Direct linkDownloadData gagal, fallback ke LolHuman:', error?.message || error);
		}
	}

	// Fallback: LolHuman otakudesusearch (ambil link download episode yang diminta)
	try {
		const epNumMatch = String(input || '').match(/episode[-_\s]*(\d+)/i);
		const targetEpNum = epNumMatch ? Number(epNumMatch[1]) : episodeIndex;
		const query = extractQueryFromInput(input);
		const res = await fetchLolHumanSearch(query);
		if (res && Array.isArray(res.link_dl) && res.link_dl.length > 0) {
			const idx = Math.min(Math.max(1, targetEpNum || 1), res.link_dl.length) - 1;
			const targetEp = res.link_dl[idx] || res.link_dl[0];
			const resoList = Array.isArray(targetEp.link_dl) ? targetEp.link_dl : [];
			const episodes = resoList.map((r) => ({
				title: r.reso || 'Download',
				size: r.size || '-',
				links: Object.entries(r.link_dl || {})
					.filter(([, linkUrl]) => Boolean(linkUrl))
					.map(([host, linkUrl]) => ({ text: host, url: linkUrl })),
			}));

			return {
				source: 'lolhuman',
				title: targetEp.title || res.title || query,
				frame: '-',
				episodes,
				totalAvailable: res.link_dl.length,
			};
		}
	} catch (fallbackErr) {
		console.warn('[OTAKUDESU] Fallback LolHuman linkDownloadData gagal:', fallbackErr?.message || fallbackErr);
		return {
			error:
				`Gagal mengambil link download.\n` +
				`• Otakudesu: ${primaryError ? formatHttpError(primaryError) : 'URL bukan halaman Otakudesu'}\n` +
				`• Fallback API: ${fallbackErr.message || fallbackErr}`,
		};
	}

	return {
		error: `Gagal mengambil link download: ${primaryError ? formatHttpError(primaryError) : 'Link download tidak ditemukan.'}`,
	};
}

const handler = async (m, { conn, command, args, usedPrefix }) => {
	if (command !== 'otakudesu') return;

	const subcmd = (args[0] || '').toLowerCase();

	if (!subcmd) {
		return m.reply(
			`Gunakan format:\n` +
				`- *${usedPrefix}otakudesu latest* : Anime ongoing terbaru\n` +
				`- *${usedPrefix}otakudesu search <judul>* : Cari anime\n` +
				`- *${usedPrefix}otakudesu detail <url/judul>* : Detail anime\n` +
				`- *${usedPrefix}otakudesu episode <url/judul>* : Daftar episode anime\n` +
				`- *${usedPrefix}otakudesu download <url/judul> [ep]* : Link download episode\n` +
				`- *${usedPrefix}otakudesu video <url_episode>* : Stream / unduh video episode`
		);
	}

	if (subcmd === 'latest') {
		const res = await latestAnime();
		if (res?.error) return m.reply(res.error);
		const items = res?.items || [];
		if (items.length === 0) return m.reply('Tidak ada data anime terbaru ditemukan.');

		let message =
			res.source === 'anilist'
				? '*Anime Ongoing Terbaru (Fallback AniList):*\n\n'
				: '*Anime Ongoing Terbaru:*\n\n';
		items.slice(0, 10).forEach((anime, i) => {
			message +=
				`${i + 1}. *${anime.title}*\n` +
				`Episode : ${anime.episode}\n` +
				`Rilis : ${anime.releaseDate} (${anime.releaseDay})\n` +
				(anime.score && anime.score !== '-' ? `Skor : ${anime.score}\n` : '') +
				`Link : ${anime.link}\n\n`;
		});

		if (res.source === 'anilist') {
			message += `_Catatan: Halaman ongoing otakudesu.blog sedang dibatasi Cloudflare, gunakan *${usedPrefix}otakudesu search <judul>* atau *${usedPrefix}otakudesu detail <judul>* untuk mencari judul di atas._`;
		}

		return m.reply(message.trim());
	}

	if (subcmd === 'search') {
		const query = args.slice(1).join(' ').trim();
		if (!query) return m.reply(`Masukkan judul anime yang ingin dicari.\nContoh: ${usedPrefix}otakudesu search naruto`);
		const data = await searchAnime(query);
		if (data?.error) return m.reply(data.error);
		if (!Array.isArray(data) || data.length === 0) return m.reply(`Tidak ditemukan hasil pencarian untuk "${query}".`);

		let message = `*Hasil Pencarian: ${query}*\n\n`;
		data.slice(0, 10).forEach((anime, i) => {
			message += `${i + 1}. *${anime.title}*\nStatus : ${anime.status}\nRating : ${anime.rating}\nLink : ${anime.url}\n\n`;
		});

		return m.reply(message.trim());
	}

	if (subcmd === 'detail') {
		const target = args.slice(1).join(' ').trim();
		if (!target) {
			return m.reply(
				`Masukkan URL atau judul anime.\nContoh:\n• ${usedPrefix}otakudesu detail https://otakudesu.blog/anime/...\n• ${usedPrefix}otakudesu detail naruto`
			);
		}
		const data = await animeDetail(target);
		if (data?.error) return m.reply(data.error);

		const synopsisPreview =
			data.synopsis && data.synopsis.length > 500 ? `${data.synopsis.slice(0, 500)}...` : data.synopsis || '-';
		const message =
			`*Judul :* ${data.title}\n` +
			`*Japanese :* ${data.titleJapanese}\n` +
			`*Skor :* ${data.score}\n` +
			`*Tipe :* ${data.type}\n` +
			`*Status :* ${data.status}\n` +
			`*Studio :* ${data.studio}\n` +
			`*Release Date :* ${data.releaseDate}\n` +
			`*Total Episode :* ${data.totalEpisodes}\n` +
			`*Genre :* ${data.genres}\n\n` +
			`*Sinopsis :*\n${synopsisPreview}\n\n` +
			`*Link :* ${data.url}` +
			(data.source === 'anilist' ? `\n_Sumber metadata: AniList (fallback karena halaman detail otakudesu.blog dibatasi Cloudflare)._` : '');

		if (data.image) {
			try {
				const imgBuffer = await fetchImageBuffer(data.image);
				await conn.sendMessage(m.chat, { image: imgBuffer, caption: message }, { quoted: m });
				return;
			} catch (imgErr) {
				console.error('[OTAKUDESU] Gagal unduh thumbnail, kirim teks saja:', imgErr.message);
			}
		}

		return m.reply(message);
	}

	if (subcmd === 'episode') {
		const target = args.slice(1).join(' ').trim();
		if (!target) {
			return m.reply(
				`Masukkan URL atau judul anime.\nContoh:\n• ${usedPrefix}otakudesu episode https://otakudesu.blog/anime/...\n• ${usedPrefix}otakudesu episode boruto`
			);
		}
		const episodeResults = await episodeData(target);
		if (episodeResults?.error) return m.reply(episodeResults.error);

		if (episodeResults && episodeResults.episodes.length > 0) {
			const limit = 30;
			const list = episodeResults.episodes.slice(0, limit);
			let reply = list
				.map((episode, i) => {
					const metaLabel = episodeResults.source === 'lolhuman' ? `📦 Resolusi: ${episode.date}` : `📅 Tanggal: ${episode.date}`;
					return `📺 ${i + 1}. ${episode.title}\n🔗 Link: ${episode.url}\n${metaLabel}`;
				})
				.join(`\n${separator}\n`);
			reply =
				`${episodeHeader} untuk *${episodeResults.title}*\n` +
				`Total: ${episodeResults.episodes.length} episode (menampilkan ${list.length})\n` +
				`${separator}\n${reply}`;
			if (episodeResults.source === 'lolhuman') {
				reply += `\n\n_Tips: Ketik *${usedPrefix}otakudesu download ${extractQueryFromInput(target)} <nomor_ep>* untuk melihat semua mirror resolusi._`;
			}
			return m.reply(reply);
		}
		return m.reply('Maaf, tidak ditemukan informasi episode.');
	}

	if (subcmd === 'download') {
		const restArgs = args.slice(1);
		if (!restArgs.length) {
			return m.reply(
				`Masukkan URL episode atau judul anime.\nContoh:\n• ${usedPrefix}otakudesu download https://otakudesu.blog/episode/...\n• ${usedPrefix}otakudesu download boruto 1`
			);
		}

		let epIndex = 1;
		let targetParts = [...restArgs];
		if (targetParts.length > 1 && /^\d+$/.test(targetParts[targetParts.length - 1])) {
			epIndex = Number(targetParts.pop());
		}
		const target = targetParts.join(' ').trim();

		const downloadResults = await linkDownloadData(target, epIndex);
		if (downloadResults?.error) return m.reply(downloadResults.error);

		if (downloadResults && downloadResults.episodes.length > 0) {
			let reply = downloadResults.episodes
				.map((episode) => {
					const links = episode.links.map((link) => `🔗 ${link.text}: ${link.url}`).join('\n');
					return `📺 *${episode.title}* (${episode.size})\n${links}`;
				})
				.join(`\n${separator}\n`);
			reply = `${downloadHeader} untuk *${downloadResults.title}*\n🔗 Stream: ${downloadResults.frame}\n${separator}\n${reply}`;
			return m.reply(reply);
		}
		return m.reply('Maaf, tidak ditemukan link download.');
	}

	if (subcmd === 'video') {
		if (!args[1]) return m.reply(`Masukkan URL episode dari Otakudesu.\nContoh: ${usedPrefix}otakudesu video https://otakudesu.blog/episode/...`);
		try {
			await m.reply('_Sedang mengambil link video, harap tunggu..._');
			const videoResult = await videoData(args[1]);

			if (videoResult.type === 'direct') {
				try {
					await conn.sendMessage(
						m.chat,
						{
							video: { url: videoResult.url },
							mimetype: 'video/mp4',
							caption: `*[ Result ]*\n🔗 Direct: ${videoResult.url}`,
						},
						{ quoted: m }
					);
					return;
				} catch (sendErr) {
					console.error('[OTAKUDESU] Gagal kirim video langsung, kirim URL:', sendErr.message);
					return m.reply(
						`Video terlalu besar atau gagal dikirim langsung oleh WhatsApp.\n\n🔗 *Direct Video:* ${videoResult.url}\n🎬 *Stream:* ${videoResult.streamUrl}`
					);
				}
			}

			return m.reply(
				`Episode ini menggunakan player embed (bukan MP4 langsung).\n\n🎬 *Link Streaming:* ${videoResult.url}\n🔗 *Player:* ${videoResult.streamUrl}`
			);
		} catch (error) {
			return m.reply(`Gagal mengambil video:\n${error.message}`);
		}
	}

	return m.reply(`Sub-perintah tidak dikenal. Ketik *${usedPrefix}otakudesu* untuk melihat bantuan.`);
};

handler.help = ['otakudesu'];
handler.command = ['otakudesu'];
handler.tags = ['anime'];

export default handler;
