import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import axios from 'axios';
import * as cheerio from 'cheerio';
import {
	resolveYtDlpBinary,
	sanitizeFilename,
	formatBytes,
	formatDuration,
	WA_INLINE_VIDEO_LIMIT,
} from './ytdl.js';
import { ensureWhatsAppPlayableVideo } from './converter.js';
import { resolveProxyList } from './proxyFetch.js';

const execFileAsync = promisify(execFile);
const TMP_DIR = path.resolve(process.cwd(), 'tmp');
const FALLBACK_COOKIES_FILE = path.join(TMP_DIR, '.ig_cookies.txt');

export { WA_INLINE_VIDEO_LIMIT, sanitizeFilename, formatBytes, formatDuration };

export const IG_URL_REGEX =
	/^(?:https?:\/\/)?(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\/(?:(?:[\w.]+\/)?(?:p|reels?|tv)|share(?:\/(?:p|reels?|tv))?)\/[\w-]+/i;

let lastIgCookieHash = null;

function ensureTmpDir() {
	if (!fs.existsSync(TMP_DIR)) {
		fs.mkdirSync(TMP_DIR, { recursive: true });
	}
}

export function isValidInstagramUrl(url) {
	return typeof url === 'string' && IG_URL_REGEX.test(url.trim());
}

export function extractInstagramUrl(text) {
	if (typeof text !== 'string') return null;
	const match = text.match(/https?:\/\/(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\/\S+/i);
	if (!match) return null;
	const cleaned = match[0].replace(/[)>.,!?"']+$/, '');
	return IG_URL_REGEX.test(cleaned) ? cleaned : null;
}

/**
 * Ambil file cookies Netscape Instagram dari config.js (`global.igCookies` & `global.igCookiesPath`).
 */
export function resolveIgCookiesFile() {
	const rawCookies = typeof global.igCookies === 'string' ? global.igCookies.trim() : '';
	if (rawCookies) {
		const pairs = rawCookies
			.split(';')
			.map((part) => part.trim())
			.filter(Boolean)
			.map((part) => {
				const idx = part.indexOf('=');
				if (idx <= 0) return null;
				return [part.slice(0, idx).trim(), part.slice(idx + 1).trim()];
			})
			.filter((entry) => entry && entry[0]);

		if (pairs.length) {
			const hash = crypto.createHash('sha256').update(rawCookies).digest('hex');
			if (hash === lastIgCookieHash && fs.existsSync(FALLBACK_COOKIES_FILE)) {
				return FALLBACK_COOKIES_FILE;
			}

			ensureTmpDir();
			const lines = [
				'# Netscape HTTP Cookie File',
				'# Auto-generated from global.igCookies (.env via config.js)',
				'',
				...pairs.map(([name, value]) => `.instagram.com\tTRUE\t/\tTRUE\t2147483647\t${name}\t${value}`),
				'',
			];
			fs.writeFileSync(FALLBACK_COOKIES_FILE, lines.join('\n'), 'utf8');
			lastIgCookieHash = hash;
			return FALLBACK_COOKIES_FILE;
		}
	}

	const configuredPath = typeof global.igCookiesPath === 'string' ? global.igCookiesPath.trim() : '';
	if (configuredPath) {
		const resolved = path.isAbsolute(configuredPath)
			? configuredPath
			: path.resolve(process.cwd(), configuredPath);
		try {
			if (fs.existsSync(resolved) && fs.statSync(resolved).size > 0) {
				return resolved;
			}
		} catch {}
	}

	return null;
}

function getCanonicalP(width, height) {
	const w = Number(width) || 0;
	const h = Number(height) || 0;
	if (!w && !h) return 0;
	if (w && h) return Math.min(w, h);
	return h || w;
}

function isVideoFormat(f) {
	if (!f || !f.format_id) return false;
	if (f.vcodec === 'none') return false;
	if (f.ext === 'm4a' || f.ext === 'mp3' || f.ext === 'opus') return false;
	if (String(f.resolution || '').toLowerCase() === 'audio only') return false;
	return true;
}

function isAudioOnlyFormat(f) {
	if (!f || !f.format_id) return false;
	return (
		f.vcodec === 'none' &&
		((f.acodec && f.acodec !== 'none') ||
			f.ext === 'm4a' ||
			f.ext === 'mp3' ||
			String(f.format_note || '').toLowerCase().includes('audio'))
	);
}

/**
 * Ambil format video terbaik (resolusi & bitrate tertinggi, elemen terakhir dari urutan kualitas yt-dlp).
 */
function selectHighestVideoFormat(entry) {
	const formats = Array.isArray(entry?.formats) ? entry.formats : [];
	const videoFormats = formats.filter(isVideoFormat);
	const hasSeparateAudio = formats.some(isAudioOnlyFormat);

	if (!videoFormats.length) {
		return 'bv*+ba[ext=m4a]/bv*+ba/b[ext=mp4]/b/best';
	}

	// Filter stream dengan dimensi diketahui; urutkan naik (terendah -> tertinggi) lalu ambil elemen terakhir
	const sized = videoFormats.filter((f) => Number(f.width) > 0 || Number(f.height) > 0);
	const pool = sized.length ? sized : videoFormats;

	const isH264 = (f) => /^avc1|^h264/i.test(String(f?.vcodec || ''));
	const sorted = [...pool].sort((a, b) => {
		const pDiff = getCanonicalP(a.width, a.height) - getCanonicalP(b.width, b.height);
		if (pDiff !== 0) return pDiff;
		const areaDiff = (Number(a.width) || 0) * (Number(a.height) || 0) - (Number(b.width) || 0) * (Number(b.height) || 0);
		if (areaDiff !== 0) return areaDiff;
		// Pada resolusi sama, prioritaskan H.264 (avc1) agar playable di WhatsApp tanpa perlu re-encode
		const h264Diff = (isH264(a) ? 1 : 0) - (isH264(b) ? 1 : 0);
		if (h264Diff !== 0) return h264Diff;
		return Number(a.tbr || a.vbr || 0) - Number(b.tbr || b.vbr || 0);
	});

	const best = sorted[sorted.length - 1];
	const alreadyMuxed = Boolean(best.acodec && best.acodec !== 'none');

	if (alreadyMuxed || !hasSeparateAudio) {
		return `${best.format_id}/bv*+ba[ext=m4a]/bv*+ba/b/best`;
	}
	return `${best.format_id}+ba[ext=m4a]/${best.format_id}+ba/${best.format_id}/bv*+ba/b/best`;
}

/**
 * Ambil gambar resolusi tertinggi (original non-crop / elemen terakhir terbaik dari `thumbnails[]`).
 */
function selectHighestImage(entry) {
	const rawThumbs = [];
	if (Array.isArray(entry?.thumbnails)) {
		rawThumbs.push(...entry.thumbnails);
	}
	if (entry?.thumbnail && !rawThumbs.some((t) => t?.url === entry.thumbnail)) {
		rawThumbs.push({ url: entry.thumbnail, width: entry.width, height: entry.height });
	}

	const parsed = [];
	for (let idx = 0; idx < rawThumbs.length; idx++) {
		const t = rawThumbs[idx];
		const url = typeof t?.url === 'string' ? t.url.trim() : '';
		if (!url || !/^https?:\/\//i.test(url)) continue;

		let stp = '';
		try {
			stp = new URL(url).searchParams.get('stp') || '';
		} catch {}

		const isCropped = /(?:^|_)c\d+/i.test(stp);
		const sizeMatch = stp.match(/(?:^|_)[ps](\d+)x(\d+)(?:_|$)/i);
		const explicitW = Number(t.width) || 0;
		const explicitH = Number(t.height) || 0;

		let p = 0;
		let isOriginal = false;
		let dimensions = '';

		if (sizeMatch) {
			const w = Number(sizeMatch[1]);
			const h = Number(sizeMatch[2]);
			p = Math.min(w, h);
			dimensions = `${w}x${h}`;
		} else if (explicitW && explicitH) {
			p = Math.min(explicitW, explicitH);
			dimensions = `${explicitW}x${explicitH}`;
		} else {
			isOriginal = true;
			let origDim = 'Original';
			try {
				const efg = new URL(url).searchParams.get('efg');
				if (efg) {
					const decoded = Buffer.from(efg, 'base64').toString('utf8');
					const m = decoded.match(/\.(\d{3,4})\.sdr\./i);
					if (m) {
						p = Number(m[1]);
						origDim = `${m[1]}p Original`;
					}
				}
			} catch {}
			dimensions = origDim;
		}

		parsed.push({
			idx,
			url,
			p: p || (isOriginal ? 9999 : 0),
			isOriginal,
			isCropped,
			dimensions,
		});
	}

	if (!parsed.length) return null;

	const nonCropped = parsed.filter((x) => !x.isCropped);
	const pool = nonCropped.length ? nonCropped : parsed;

	// Urutkan naik (terkecil -> terbesar/original) lalu ambil elemen terakhir
	pool.sort((a, b) => {
		if (a.isOriginal !== b.isOriginal) return a.isOriginal ? 1 : -1;
		if (a.p !== b.p) return a.p - b.p;
		return a.idx - b.idx;
	});

	return pool[pool.length - 1];
}

function buildBaseArgs(proxy) {
	const args = ['--no-warnings', '--no-check-certificates'];
	const cookiesFile = resolveIgCookiesFile();
	if (cookiesFile) {
		args.push('--cookies', cookiesFile);
	}
	if (proxy) {
		args.push('--proxy', proxy);
	}
	return args;
}

async function runYtDlp(binPath, args, timeout = 60000) {
	const { stdout } = await execFileAsync(binPath, args, {
		timeout,
		maxBuffer: 25 * 1024 * 1024,
	});
	return stdout;
}

function parseJsonOutput(raw) {
	if (raw && typeof raw === 'object') return raw;
	if (typeof raw !== 'string') return {};
	const trimmed = raw.trim();
	if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
		try {
			return JSON.parse(trimmed);
		} catch {}
	}
	const lines = trimmed
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter(Boolean);
	for (let i = lines.length - 1; i >= 0; i--) {
		if (lines[i].startsWith('{') && lines[i].endsWith('}')) {
			try {
				return JSON.parse(lines[i]);
			} catch {}
		}
	}
	return {};
}

function findDownloadedFile(prefix, preferredExts = []) {
	if (!fs.existsSync(TMP_DIR)) return null;
	const files = fs
		.readdirSync(TMP_DIR)
		.filter((f) => f.startsWith(prefix) && !f.endsWith('.part') && !f.endsWith('.ytdl'));
	if (!files.length) return null;

	for (const ext of preferredExts) {
		const hit = files.find((f) => f.toLowerCase().endsWith(ext));
		if (hit) return path.join(TMP_DIR, hit);
	}
	return path.join(TMP_DIR, files[0]);
}

function createJobCleanup(prefix) {
	return () => {
		try {
			if (!fs.existsSync(TMP_DIR)) return;
			for (const file of fs.readdirSync(TMP_DIR)) {
				if (file.startsWith(prefix)) {
					try {
						fs.unlinkSync(path.join(TMP_DIR, file));
					} catch {}
				}
			}
		} catch {}
	};
}

async function downloadImageToFile(imageUrl, destPath) {
	const resp = await axios.get(imageUrl, {
		responseType: 'arraybuffer',
		timeout: 30000,
		headers: {
			'User-Agent':
				'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
			Referer: 'https://www.instagram.com/',
			Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
		},
	});
	const buf = Buffer.from(resp.data);
	fs.writeFileSync(destPath, buf);
	return buf.length;
}

function normalizeIgError(err) {
	const msg = String(err?.stderr || err?.message || err || 'Unknown error');
	if (/login required|rate-limit|cookies|Sign in|checkpoint/i.test(msg)) {
		return new Error(
			'Instagram memerlukan login/cookies atau terkena rate-limit. Tambahkan `IG_COOKIES` / `IG_COOKIES_PATH` (atau `INSTAGRAM_PROXY`) di `.env`.'
		);
	}
	if (/Private|not available|unavailable|404|Removed|doesn't exist/i.test(msg)) {
		return new Error('Postingan Instagram tidak ditemukan, privat, atau sudah dihapus.');
	}
	if (/File is larger than max-filesize/i.test(msg)) {
		return new Error('Ukuran file melebihi batas maksimal unduhan server.');
	}
	const cleanLines = msg
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter((l) => l && !l.startsWith('WARNING:'));
	return new Error(cleanLines[cleanLines.length - 1] || 'Gagal mengunduh media Instagram.');
}

async function fallbackFetchIgImage(url) {
	const cleanBase = url.split('?')[0].replace(/\/$/, '');
	const candidates = [`${cleanBase}/embed/captioned/`, cleanBase];
	const ua =
		'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

	for (const target of candidates) {
		try {
			const { data } = await axios.get(target, {
				headers: { 'User-Agent': ua, Accept: 'text/html,application/xhtml+xml' },
				timeout: 15000,
			});
			const $ = cheerio.load(data);
			const urls = new Set();

			$('img.EmbeddedMediaImage').each((_, el) => {
				const src = $(el).attr('src');
				if (src && /^https?:\/\//i.test(src)) urls.add(src);
			});

			if (!urls.size) {
				const ogImg = $('meta[property="og:image"]').attr('content');
				if (ogImg && /^https?:\/\//i.test(ogImg)) urls.add(ogImg);
			}

			if (urls.size) {
				const captionText =
					$('.Caption').clone().children().remove().end().text().trim() ||
					$('meta[property="og:title"]').attr('content') ||
					'Instagram Photo';
				const author = $('.UsernameText').first().text().trim() || 'Instagram';
				return {
					title: captionText.slice(0, 120) || 'Instagram Photo',
					author,
					images: Array.from(urls),
				};
			}
		} catch {}
	}
	return null;
}

function cleanPhotoTitle(rawTitle, channel, uploader) {
	if (rawTitle && !/^Video by /i.test(rawTitle)) return rawTitle;
	const who = channel || uploader || 'Instagram';
	return `Photo by ${who}`;
}

/**
 * Unduh media Instagram (single Reel/Video, Photo, maupun Carousel campuran) memakai yt-dlp.
 * Selalu mengambil resolusi tertinggi yang tersedia (highest), atau ekstrak audio MP3 jika `opts.audioOnly = true`.
 */
export async function downloadIgMedia(url, opts = {}) {
	if (!isValidInstagramUrl(url)) {
		throw new Error('URL Instagram tidak valid.');
	}

	const binPath = resolveYtDlpBinary();
	if (!binPath) {
		throw new Error('Binary yt-dlp tidak ditemukan di server.');
	}

	const audioOnly = Boolean(opts.audioOnly);
	const maxItems = Math.max(1, Number(opts.maxItems) || 10);
	const proxies = resolveProxyList('instagram');
	const proxyAttempts = [null, ...proxies];

	const jobPrefix = `ig_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
	const cleanup = createJobCleanup(jobPrefix);

	let meta = null;
	let workingProxy = null;
	let lastErr = null;

	for (const proxy of proxyAttempts) {
		try {
			const rawMeta = await runYtDlp(
				binPath,
				[
					...buildBaseArgs(proxy),
					'--dump-single-json',
					'--skip-download',
					'--ignore-no-formats-error',
					url.trim(),
				],
				45000
			);
			meta = parseJsonOutput(rawMeta);
			workingProxy = proxy;
			break;
		} catch (err) {
			lastErr = err;
		}
	}

	if (!meta || (!meta.id && !Array.isArray(meta.entries))) {
		if (!audioOnly) {
			const photoRes = await fallbackFetchIgImage(url.trim());
			if (photoRes?.images?.length) {
				return {
					title: photoRes.title,
					author: photoRes.author,
					url: url.trim(),
					items: photoRes.images.slice(0, maxItems).map((imgUrl, i) => ({
						index: i + 1,
						type: 'image',
						imageUrl: imgUrl,
						title: photoRes.title,
						author: photoRes.author,
						duration: 0,
						durationText: '0:00',
						quality: 'original',
						resolution: 'Original',
						size: 0,
						sizeText: '-',
					})),
					totalEntries: photoRes.images.length,
					truncated: photoRes.images.length > maxItems,
					cleanup,
				};
			}
		}
		cleanup();
		throw normalizeIgError(lastErr || new Error('Metadata Instagram kosong.'));
	}

	const isPlaylist = meta._type === 'playlist' && Array.isArray(meta.entries) && meta.entries.length > 0;
	const rawEntries = isPlaylist ? meta.entries.filter(Boolean) : [meta];
	const totalEntries = rawEntries.length;
	const entriesToProcess = rawEntries.slice(0, maxItems);

	ensureTmpDir();
	const items = [];

	try {
		for (let i = 0; i < entriesToProcess.length; i++) {
			const entry = entriesToProcess[i];
			const entryFormats = Array.isArray(entry.formats) ? entry.formats.filter((f) => f && f.format_id) : [];

			// Entry FOTO (tidak punya format video, ambil resolusi tertinggi dari thumbnails[])
			if (!entryFormats.length) {
				if (audioOnly) continue;

				const bestImg = selectHighestImage(entry);
				if (!bestImg?.url) continue;

				const itemPrefix = `${jobPrefix}_${i + 1}`;
				const imgPath = path.join(TMP_DIR, `${itemPrefix}.jpg`);
				let size = 0;
				let downloaded = false;
				try {
					size = await downloadImageToFile(bestImg.url, imgPath);
					downloaded = fs.existsSync(imgPath) && size > 0;
				} catch {}

				items.push({
					index: i + 1,
					type: 'image',
					filePath: downloaded ? imgPath : null,
					imageUrl: bestImg.url,
					title: cleanPhotoTitle(entry.title || meta.title, entry.channel || meta.channel, entry.uploader || meta.uploader),
					description: entry.description || meta.description || '',
					author: entry.uploader || entry.channel || meta.uploader || meta.channel || 'Instagram',
					duration: 0,
					durationText: '0:00',
					quality: bestImg.isOriginal ? 'original' : `${bestImg.p}p`,
					resolution: bestImg.dimensions,
					size,
					sizeText: size > 0 ? formatBytes(size) : '-',
				});
				continue;
			}

			// Entry VIDEO / REEL — selalu highest, atau ekstrak audio saja jika audioOnly
			const itemPrefix = `${jobPrefix}_${i + 1}`;
			const outputTemplate = path.join(TMP_DIR, `${itemPrefix}.%(ext)s`);
			const selector = audioOnly ? 'bestaudio[ext=m4a]/bestaudio/best' : selectHighestVideoFormat(entry);
			const dlArgs = [...buildBaseArgs(workingProxy), '-f', selector, '-o', outputTemplate, '--print-json'];

			if (audioOnly) {
				dlArgs.push('-x', '--audio-format', 'mp3', '--audio-quality', '0', '--max-filesize', '200M');
			} else {
				dlArgs.push('--merge-output-format', 'mp4', '--max-filesize', '900M');
			}

			if (isPlaylist) {
				dlArgs.push('--playlist-items', String(i + 1));
			} else {
				dlArgs.push('--no-playlist');
			}

			dlArgs.push(url.trim());

			const rawDl = await runYtDlp(binPath, dlArgs, 120000);
			const dlInfo = parseJsonOutput(rawDl);

			const preferredExts = audioOnly ? ['.mp3', '.m4a', '.opus'] : ['.mp4', '.mkv', '.webm'];
			let filePath = findDownloadedFile(itemPrefix, preferredExts);
			if (!filePath || !fs.existsSync(filePath)) {
				throw new Error(`File media Instagram #${i + 1} gagal disimpan.`);
			}

			// Pastikan video inline WhatsApp kompatibel (konversi otomatis VP9/AV1/HEVC -> H.264 yuv420p; passthrough jika sudah H.264)
			let videoCheck = null;
			if (!audioOnly) {
				videoCheck = await ensureWhatsAppPlayableVideo(filePath, {
					skipIfLargerThan: WA_INLINE_VIDEO_LIMIT,
				});
				filePath = videoCheck.filePath;
			}

			const stat = fs.statSync(filePath);
			const width = Number(videoCheck?.width || dlInfo.width || entry.width) || 0;
			const height = Number(videoCheck?.height || dlInfo.height || entry.height) || 0;
			const canonP = getCanonicalP(width, height);
			const qualityLabel = audioOnly ? 'audio' : canonP ? `${canonP}p` : 'highest';
			const resolution = audioOnly
				? 'Audio MP3'
				: width && height
					? `${width}x${height} (${qualityLabel})`
					: qualityLabel;

			items.push({
				index: i + 1,
				type: audioOnly ? 'audio' : 'video',
				filePath,
				title: dlInfo.title || entry.title || meta.title || 'Instagram Video',
				description: dlInfo.description || entry.description || meta.description || '',
				author: dlInfo.uploader || dlInfo.channel || entry.uploader || meta.uploader || 'Instagram',
				duration: Number(dlInfo.duration || entry.duration) || 0,
				durationText: formatDuration(dlInfo.duration || entry.duration),
				quality: qualityLabel,
				resolution,
				size: stat.size,
				sizeText: formatBytes(stat.size),
			});
		}

		if (!items.length) {
			if (audioOnly) {
				throw new Error('Postingan Instagram ini hanya berisi foto dan tidak memiliki audio untuk diekstrak.');
			}
			throw new Error('Tidak ada media (video/foto) yang bisa diambil dari postingan Instagram ini.');
		}

		return {
			title: items[0]?.title || meta.title || 'Instagram',
			author: meta.uploader || meta.channel || items[0]?.author || 'Instagram',
			url: meta.webpage_url || url.trim(),
			items,
			totalEntries,
			truncated: totalEntries > maxItems,
			cleanup,
		};
	} catch (err) {
		cleanup();
		throw normalizeIgError(err);
	}
}

export default {
	WA_INLINE_VIDEO_LIMIT,
	IG_URL_REGEX,
	isValidInstagramUrl,
	extractInstagramUrl,
	resolveIgCookiesFile,
	downloadIgMedia,
};
