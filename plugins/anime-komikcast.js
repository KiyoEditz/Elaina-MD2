import axios from 'axios';
import PDFDocument from 'pdfkit';
import * as cheerio from 'cheerio';

const BASE_URL = 'https://komikcast.info';

const defaultHeaders = {
	'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
	Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
	'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
	Referer: `${BASE_URL}/`,
};

const http = axios.create({
	headers: defaultHeaders,
	timeout: 20000,
	maxRedirects: 5,
});

function formatHttpError(error, context = 'komikcast.info') {
	const status = error?.response?.status;
	const body = typeof error?.response?.data === 'string' ? error.response.data : '';
	if (/internet-positif|trustpositif|Internet Baik|aduankonten\.id/i.test(body)) {
		return `Akses ke ${context} diblokir oleh ISP/DNS (Internet Positif). Gunakan DNS 1.1.1.1 / 8.8.8.8 pada server bot.`;
	}
	if (status === 403) {
		const isCf = /cloudflare|just a moment|attention required/i.test(body);
		return isCf
			? `HTTP 403 Forbidden (IP server diblokir Cloudflare/WAF ${context}).`
			: `HTTP 403 Forbidden saat mengakses ${context}.`;
	}
	if (status === 404) {
		return `Halaman tidak ditemukan (404) di ${context}. Pastikan URL komik/chapter valid.`;
	}
	return error?.message || String(error);
}

function normalizeKomikcastUrl(rawUrl = '') {
	const trimmed = String(rawUrl).trim();
	if (!trimmed) return '';
	if (trimmed.startsWith('/')) return `${BASE_URL}${trimmed}`;
	if (/^https?:\/\//i.test(trimmed)) return trimmed;
	return `${BASE_URL}/${trimmed}`;
}

function resolveImageUrl(img = '') {
	if (!img) return '';
	if (/^https?:\/\//i.test(img)) return img;
	if (img.startsWith('/')) return `${BASE_URL}${img}`;
	return `${BASE_URL}/storage/${img}`;
}

function parseInertiaData(html) {
	if (typeof html !== 'string') return null;
	if (/internet-positif|trustpositif|Internet Baik|aduankonten\.id/i.test(html)) {
		throw new Error('Akses ke komikcast.info diblokir oleh ISP/DNS (Internet Positif). Gunakan DNS 1.1.1.1 / 8.8.8.8 pada server bot.');
	}
	const $ = cheerio.load(html);
	const raw = $('#app').attr('data-page');
	if (!raw) return null;
	return JSON.parse(raw);
}

function isSupportedPdfImage(buf) {
	if (!Buffer.isBuffer(buf) || buf.length < 4) return false;
	// JPEG: FF D8 FF
	if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
	// PNG: 89 50 4E 47
	if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
	return false;
}

class Komikcast {
	async search(query) {
		try {
			const { data } = await http.get(`${BASE_URL}/api/search`, {
				params: { q: query },
				headers: {
					...defaultHeaders,
					Accept: 'application/json, text/plain, */*',
					'X-Requested-With': 'XMLHttpRequest',
				},
			});

			if (!Array.isArray(data) || data.length === 0) {
				return [];
			}

			// Utamakan hasil kategori manga/komik; jika tidak ada tampilkan semua
			const mangaItems = data.filter((item) => item?.category === 'manga' || String(item?.url || '').startsWith('/manga/'));
			const list = mangaItems.length > 0 ? mangaItems : data;

			return list
				.map((item) => ({
					title: String(item.title || '').trim(),
					link: normalizeKomikcastUrl(item.url || (item.slug ? `/manga/${item.slug}` : '')),
					type: item.type || 'Manga',
					status: item.status || '-',
					genres: Array.isArray(item.genres) ? item.genres : [],
					image: resolveImageUrl(item.poster),
				}))
				.filter((item) => item.title && item.link);
		} catch (error) {
			throw new Error(formatHttpError(error));
		}
	}

	async detail(url) {
		try {
			const targetUrl = normalizeKomikcastUrl(url);
			const { data: html } = await http.get(targetUrl);
			const page = parseInertiaData(html);
			const manga = page?.props?.manga;

			if (!manga) {
				throw new Error('Data komik tidak ditemukan pada URL tersebut. Gunakan URL dari hasil search (contoh: https://komikcast.info/manga/...).');
			}

			const genres = Array.isArray(manga.genres)
				? manga.genres.map((g) => (typeof g === 'string' ? g : g?.name)).filter(Boolean)
				: [];

			return {
				title: manga.title || '-',
				alternativeTitle: manga.alternative_titles || '-',
				image: resolveImageUrl(manga.poster),
				synopsis: (manga.synopsis || '-').trim(),
				lastUpdated: manga.updated_at || '-',
				genres,
				released: manga.release_year ? String(manga.release_year) : '-',
				author: manga.author || '-',
				artist: manga.artist || '-',
				type: manga.type || '-',
				status: manga.status || '-',
				rating: manga.rating || '-',
				totalChapters: Array.isArray(manga.chapters) ? manga.chapters.length : 0,
				url: targetUrl,
			};
		} catch (error) {
			throw new Error(formatHttpError(error));
		}
	}

	async chapter(url) {
		try {
			const targetUrl = normalizeKomikcastUrl(url);
			const { data: html } = await http.get(targetUrl);
			const page = parseInertiaData(html);
			const manga = page?.props?.manga;

			if (!manga || !Array.isArray(manga.chapters)) {
				throw new Error('Daftar chapter tidak ditemukan pada URL tersebut.');
			}

			return {
				title: manga.title || '-',
				chapters: manga.chapters.map((ch) => ({
					number: ch.title || `Chapter ${ch.chapter_number}`,
					chapterNumber: ch.chapter_number,
					url: `${BASE_URL}/manga/${manga.slug}/chapter/${ch.chapter_number}`,
					timeAgo: ch.created_at ? String(ch.created_at).slice(0, 10) : '',
				})),
			};
		} catch (error) {
			throw new Error(formatHttpError(error));
		}
	}

	async fetchImageBuffer(imageUrl) {
		const { data } = await http.get(imageUrl, {
			responseType: 'arraybuffer',
			headers: {
				'User-Agent': defaultHeaders['User-Agent'],
				Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
				Referer: `${BASE_URL}/`,
			},
			timeout: 20000,
		});
		return Buffer.from(data);
	}

	async createPdf(chapterUrl) {
		try {
			const targetUrl = normalizeKomikcastUrl(chapterUrl);
			const { data: html } = await http.get(targetUrl);
			const page = parseInertiaData(html);
			const chapter = page?.props?.chapter;
			const manga = page?.props?.manga;

			if (!chapter || !Array.isArray(chapter.images) || chapter.images.length === 0) {
				throw new Error('Gambar chapter tidak ditemukan. Pastikan URL yang dimasukkan adalah URL chapter (contoh: https://komikcast.info/manga/.../chapter/1).');
			}

			const sortedImages = [...chapter.images].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
			const imageBuffers = [];

			for (const img of sortedImages) {
				const candidates = [img.r2_url, img.image_path].filter(Boolean);
				let downloaded = null;
				for (const imgUrl of candidates) {
					try {
						const buf = await this.fetchImageBuffer(imgUrl);
						if (isSupportedPdfImage(buf)) {
							downloaded = {
								buffer: buf,
								width: Number(img.width) || 595,
								height: Number(img.height) || 842,
							};
							break;
						}
					} catch {
						// coba sumber gambar berikutnya
					}
				}
				if (downloaded) imageBuffers.push(downloaded);
			}

			if (imageBuffers.length === 0) {
				throw new Error('Gagal mengunduh gambar chapter (format tidak didukung PDF atau gambar diblokir).');
			}

			const pdfBuffer = await new Promise((resolve, reject) => {
				const doc = new PDFDocument({ autoFirstPage: false });
				const chunks = [];
				doc.on('data', (chunk) => chunks.push(chunk));
				doc.on('end', () => resolve(Buffer.concat(chunks)));
				doc.on('error', reject);

				for (const item of imageBuffers) {
					try {
						const pageWidth = 595;
						const scale = pageWidth / item.width;
						const pageHeight = Math.max(300, Math.min(item.height * scale, 14400));
						doc.addPage({ size: [pageWidth, pageHeight], margin: 0 });
						doc.image(item.buffer, 0, 0, {
							fit: [pageWidth, pageHeight],
							align: 'center',
							valign: 'center',
						});
					} catch (imgErr) {
						console.error('[KOMIKCAST] Lewati halaman rusak:', imgErr.message);
					}
				}

				doc.end();
			});

			const safeTitle = `${manga?.title || 'komik'}_${chapter.title || 'chapter'}`
				.replace(/[^a-zA-Z0-9._-]+/g, '_')
				.slice(0, 80);

			return {
				buffer: pdfBuffer,
				filename: `${safeTitle}.pdf`,
				title: `${manga?.title || 'Komik'} - ${chapter.title || ''}`.trim(),
				pageCount: imageBuffers.length,
			};
		} catch (error) {
			throw new Error(formatHttpError(error));
		}
	}
}

const komikcast = new Komikcast();

function parseCommandInput(text = '') {
	const clean = String(text || '').trim();
	if (!clean) return ['', ''];
	if (clean.includes('#')) {
		const idx = clean.indexOf('#');
		return [clean.slice(0, idx).trim().toLowerCase(), clean.slice(idx + 1).trim()];
	}
	const spaceIdx = clean.indexOf(' ');
	if (spaceIdx === -1) return [clean.toLowerCase(), ''];
	return [clean.slice(0, spaceIdx).trim().toLowerCase(), clean.slice(spaceIdx + 1).trim()];
}

const generateCaption = (data) => {
	const genres = Array.isArray(data.genres) && data.genres.length > 0 ? data.genres.join(', ') : '-';
	const synopsis = data.synopsis && data.synopsis.length > 600 ? `${data.synopsis.slice(0, 600)}...` : data.synopsis || '-';
	return (
		`*Judul:* ${data.title}\n` +
		`*Alternatif:* ${data.alternativeTitle || '-'}\n` +
		`*Tipe:* ${data.type || '-'}\n` +
		`*Status:* ${data.status || '-'}\n` +
		`*Author:* ${data.author || '-'}\n` +
		`*Rilis:* ${data.released || '-'}\n` +
		`*Total Chapter:* ${data.totalChapters ?? '-'}\n` +
		`*Genre:* ${genres}\n\n` +
		`*Sinopsis:*\n${synopsis}`
	);
};

let handler = async (m, { conn, usedPrefix, text }) => {
	const [subcmd, param] = parseCommandInput(text);

	switch (subcmd) {
		case 'search': {
			if (!param) return m.reply(`Masukkan judul komik!\nContoh: ${usedPrefix}komikcast search#naruto`);

			try {
				await m.reply('Tunggu sebentar...');
				const searchResults = await komikcast.search(param);
				let caption = `*Komikcast Search: ${param}*\n\nGunakan:\n- ${usedPrefix}komikcast detail#url\n- ${usedPrefix}komikcast chapter#url\n\n`;

				if (searchResults.length > 0) {
					searchResults.slice(0, 15).forEach((result, index) => {
						caption += `${index + 1}. *${result.title}* (${result.type} | ${result.status})\n${result.link}\n\n`;
					});
				} else {
					caption += 'Tidak ada hasil yang ditemukan.';
				}

				await m.reply(caption.trim());
			} catch (error) {
				console.error('[KOMIKCAST] Error during search:', error);
				await m.reply(`Terjadi kesalahan saat mencari komik:\n${error.message}`);
			}
			break;
		}

		case 'chapter': {
			if (!param) return m.reply(`Masukkan URL komikcast!\nContoh: ${usedPrefix}komikcast chapter#https://komikcast.info/manga/...`);

			try {
				await m.reply('Tunggu sebentar...');
				const { title, chapters } = await komikcast.chapter(param);
				if (!chapters.length) {
					return m.reply('Belum ada chapter yang tersedia untuk komik ini.');
				}

				const limit = 30;
				let caption = `*Komikcast Chapter - ${title}*\nTotal: ${chapters.length} chapter (menampilkan ${Math.min(limit, chapters.length)} terbaru)\n\nGunakan: ${usedPrefix}komikcast pdf#url_chapter\n\n`;

				chapters.slice(0, limit).forEach((chapter, index) => {
					caption += `${index + 1}. ${chapter.number}\n${chapter.url}\n`;
				});

				await m.reply(caption.trim());
			} catch (error) {
				console.error('[KOMIKCAST] Error fetching chapter:', error);
				await m.reply(`Terjadi kesalahan saat mengambil chapter:\n${error.message}`);
			}
			break;
		}

		case 'detail': {
			if (!param) return m.reply(`Masukkan URL komikcast!\nContoh: ${usedPrefix}komikcast detail#https://komikcast.info/manga/...`);

			try {
				await m.reply('Tunggu sebentar...');
				const detailData = await komikcast.detail(param);
				const detailCaption = generateCaption(detailData);

				if (detailData.image) {
					try {
						const imgBuffer = await komikcast.fetchImageBuffer(detailData.image);
						await conn.sendMessage(
							m.chat,
							{
								image: imgBuffer,
								caption: detailCaption,
							},
							{ quoted: m }
						);
						return;
					} catch (imgErr) {
						console.error('[KOMIKCAST] Gagal unduh cover, kirim teks saja:', imgErr.message);
					}
				}

				await m.reply(detailCaption);
			} catch (error) {
				console.error('[KOMIKCAST] Error fetching detail:', error);
				await m.reply(`Terjadi kesalahan saat mengambil detail:\n${error.message}`);
			}
			break;
		}

		case 'pdf': {
			if (!param) return m.reply(`Masukkan URL chapter dari komikcast!\nContoh: ${usedPrefix}komikcast pdf#https://komikcast.info/manga/.../chapter/1`);

			try {
				await m.reply('Sedang mengunduh gambar chapter & membuat PDF, mohon tunggu...');
				const { buffer, filename, title, pageCount } = await komikcast.createPdf(param);

				await conn.sendMessage(
					m.chat,
					{
						document: buffer,
						mimetype: 'application/pdf',
						fileName: filename,
						caption: `*${title}*\nHalaman: ${pageCount}`,
					},
					{ quoted: m }
				);
			} catch (error) {
				console.error('[KOMIKCAST] Error generating PDF:', error);
				await m.reply(`Terjadi kesalahan saat membuat PDF:\n${error.message}`);
			}
			break;
		}

		default:
			await m.reply(
				`Perintah tidak dikenal. Gunakan:\n` +
					`- ${usedPrefix}komikcast search#judul\n` +
					`- ${usedPrefix}komikcast detail#url\n` +
					`- ${usedPrefix}komikcast chapter#url\n` +
					`- ${usedPrefix}komikcast pdf#url_chapter`
			);
	}
};

handler.help = ['komikcast'];
handler.command = ['komikcast'];
handler.tags = ['anime'];

export default handler;
