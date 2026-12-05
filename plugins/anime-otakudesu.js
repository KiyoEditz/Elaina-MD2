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
				animeList.push({ title, episode, releaseDay, releaseDate, image, link });
			}
		});

		return animeList;
	} catch (error) {
		console.error('[OTAKUDESU] Error in latestAnime:', error);
		return { error: `Gagal mengambil data anime terbaru: ${formatHttpError(error)}` };
	}
}

async function animeDetail(url) {
	try {
		const data = await fetchHtml(url);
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
			url,
		};
	} catch (error) {
		console.error('[OTAKUDESU] Error in animeDetail:', error);
		return { error: `Gagal mengambil detail anime: ${formatHttpError(error)}` };
	}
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
				results.push({ title, url, image, genres, status, rating });
			}
		});

		return results;
	} catch (error) {
		console.error('[OTAKUDESU] Error in searchAnime:', error);
		return { error: `Gagal mencari anime: ${formatHttpError(error)}` };
	}
}

async function episodeData(url) {
	try {
		const data = await fetchHtml(url);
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
			title: pageTitle,
			episodes,
		};
	} catch (error) {
		console.error('[OTAKUDESU] Error in episodeData:', error);
		return { error: `Gagal mengambil daftar episode: ${formatHttpError(error)}` };
	}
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

async function linkDownloadData(url) {
	try {
		const data = await fetchHtml(url);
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
			title,
			frame: iframeSrc,
			episodes,
		};
	} catch (error) {
		console.error('[OTAKUDESU] Error in linkDownloadData:', error);
		return { error: `Gagal mengambil link download: ${formatHttpError(error)}` };
	}
}

const handler = async (m, { conn, command, args, usedPrefix }) => {
	if (command !== 'otakudesu') return;

	const subcmd = (args[0] || '').toLowerCase();

	if (!subcmd) {
		return m.reply(
			`Gunakan format:\n` +
				`- *${usedPrefix}otakudesu latest* : Anime ongoing terbaru\n` +
				`- *${usedPrefix}otakudesu search <judul>* : Cari anime\n` +
				`- *${usedPrefix}otakudesu detail <url>* : Detail anime\n` +
				`- *${usedPrefix}otakudesu episode <url>* : Daftar episode anime\n` +
				`- *${usedPrefix}otakudesu download <url_episode>* : Link download episode\n` +
				`- *${usedPrefix}otakudesu video <url_episode>* : Stream / unduh video episode`
		);
	}

	if (subcmd === 'latest') {
		const data = await latestAnime();
		if (data?.error) return m.reply(data.error);
		if (!Array.isArray(data) || data.length === 0) return m.reply('Tidak ada data anime terbaru ditemukan.');

		let message = '*Anime Ongoing Terbaru:*\n\n';
		data.slice(0, 10).forEach((anime, i) => {
			message += `${i + 1}. *${anime.title}*\nEpisode : ${anime.episode}\nRilis : ${anime.releaseDate} (${anime.releaseDay})\nLink : ${anime.link}\n\n`;
		});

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
		if (!args[1]) return m.reply(`Masukkan URL anime dari Otakudesu.\nContoh: ${usedPrefix}otakudesu detail https://otakudesu.blog/anime/...`);
		const data = await animeDetail(args[1]);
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
			`*Link :* ${data.url}`;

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
		if (!args[1]) return m.reply(`Masukkan URL anime dari Otakudesu.\nContoh: ${usedPrefix}otakudesu episode https://otakudesu.blog/anime/...`);
		const episodeResults = await episodeData(args[1]);
		if (episodeResults?.error) return m.reply(episodeResults.error);

		if (episodeResults && episodeResults.episodes.length > 0) {
			const limit = 30;
			const list = episodeResults.episodes.slice(0, limit);
			let reply = list
				.map((episode) => `📺 Episode: ${episode.title}\n🔗 Link: ${episode.url}\n📅 Tanggal: ${episode.date}`)
				.join(`\n${separator}\n`);
			reply =
				`${episodeHeader} untuk *${episodeResults.title}*\n` +
				`Total: ${episodeResults.episodes.length} episode (menampilkan ${list.length} terbaru)\n` +
				`${separator}\n${reply}`;
			return m.reply(reply);
		}
		return m.reply('Maaf, tidak ditemukan informasi episode.');
	}

	if (subcmd === 'download') {
		if (!args[1]) return m.reply(`Masukkan URL episode dari Otakudesu.\nContoh: ${usedPrefix}otakudesu download https://otakudesu.blog/episode/...`);
		const downloadResults = await linkDownloadData(args[1]);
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
