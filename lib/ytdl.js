import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import ytdlpDefault, { create as createYtDlp, constants as ytdlpConstants } from 'youtube-dl-exec';
import { ensureWhatsAppPlayableVideo } from './converter.js';

const TMP_DIR = path.resolve(process.cwd(), 'tmp');
const FALLBACK_COOKIES_FILE = path.join(TMP_DIR, '.yt_cookies.txt');

export const WA_INLINE_VIDEO_LIMIT = 64 * 1024 * 1024; // 64 MB batas inline video WhatsApp

export const YT_URL_REGEX =
	/^(?:https?:\/\/)?(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/|v\/)|youtu\.be\/)([\w-]{11})/i;

const HIGHEST_ALIASES = new Set(['highest', 'max', 'best', 'tertinggi', 'ori', 'original']);

const QUALITY_MAP = {
	'360': 360,
	'360p': 360,
	'480': 480,
	'480p': 480,
	'720': 720,
	'720p': 720,
	hd: 720,
	'1080': 1080,
	'1080p': 1080,
	fhd: 1080,
	fullhd: 1080,
	'1440': 1440,
	'1440p': 1440,
	'2k': 1440,
	qhd: 1440,
	'2160': 2160,
	'2160p': 2160,
	'4k': 2160,
	uhd: 2160,
	'4320': 4320,
	'4320p': 4320,
	'8k': 4320,
	highest: 'highest',
	max: 'highest',
	best: 'highest',
	tertinggi: 'highest',
	ori: 'highest',
	original: 'highest',
};

let cachedClient = null;
let cachedBinPath = null;
let cachedSupportsJsRuntimes = null;
let lastCookieHash = null;

function ensureTmpDir() {
	if (!fs.existsSync(TMP_DIR)) {
		fs.mkdirSync(TMP_DIR, { recursive: true });
	}
}

/**
 * Cari binary yt-dlp:
 * 1. Prioritaskan yt-dlp dari PATH sistem (biasanya lebih baru & tidak terpengaruh allowScripts npm).
 * 2. Fallback ke binary bawaan package youtube-dl-exec jika ada.
 */
export function resolveYtDlpBinary() {
	if (cachedBinPath && fs.existsSync(cachedBinPath)) return cachedBinPath;

	const cmd = process.platform === 'win32' ? 'where' : 'which';
	try {
		const out = execFileSync(cmd, ['yt-dlp'], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore'],
			timeout: 5000,
		});
		const lines = out
			.split(/\r?\n/)
			.map((l) => l.trim())
			.filter(Boolean);
		for (const candidate of lines) {
			if (fs.existsSync(candidate)) {
				cachedBinPath = candidate;
				return cachedBinPath;
			}
		}
	} catch {}

	const bundled = ytdlpConstants?.YOUTUBE_DL_PATH;
	if (bundled && fs.existsSync(bundled)) {
		cachedBinPath = bundled;
		return cachedBinPath;
	}

	return null;
}

function getYtDlpClient() {
	if (cachedClient) return cachedClient;

	const binPath = resolveYtDlpBinary();
	if (binPath) {
		cachedClient = createYtDlp(binPath);
		return cachedClient;
	}

	// Fallback terakhir jika youtube-dl-exec default berhasil di-resolve
	if (ytdlpConstants?.YOUTUBE_DL_PATH && fs.existsSync(ytdlpConstants.YOUTUBE_DL_PATH)) {
		cachedClient = ytdlpDefault;
		return cachedClient;
	}

	throw new Error(
		'Binary yt-dlp tidak ditemukan di sistem. Install dengan `pip install -U yt-dlp` atau di Linux: `sudo curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp && sudo chmod a+rx /usr/local/bin/yt-dlp`'
	);
}

/**
 * Ambil file cookies Netscape dari config.js (`global.ytCookiesPath` & `global.ytCookies`).
 *
 * Prioritas (sesuai .env.example):
 * 1. File Netscape cookies dari `global.ytCookiesPath` (mis. `./www.youtube.com_cookies.txt`) jika ada & tidak kosong.
 * 2. Fallback: materialisasi otomatis file Netscape sementara dari `global.ytCookies` (.env) jika file .txt tidak ada.
 */
export function resolveCookiesFile() {
	const configuredPath = typeof global.ytCookiesPath === 'string' ? global.ytCookiesPath.trim() : '';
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

	const rawCookies = typeof global.ytCookies === 'string' ? global.ytCookies.trim() : '';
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
			if (hash === lastCookieHash && fs.existsSync(FALLBACK_COOKIES_FILE)) {
				return FALLBACK_COOKIES_FILE;
			}

			ensureTmpDir();
			const lines = [
				'# Netscape HTTP Cookie File',
				'# Auto-generated from global.ytCookies (.env via config.js)',
				'',
				...pairs.map(([name, value]) => `.youtube.com\tTRUE\t/\tTRUE\t2147483647\t${name}\t${value}`),
				'',
			];
			fs.writeFileSync(FALLBACK_COOKIES_FILE, lines.join('\n'), 'utf8');
			lastCookieHash = hash;
			return FALLBACK_COOKIES_FILE;
		}
	}

	return null;
}

export function isValidYoutubeUrl(url) {
	return typeof url === 'string' && YT_URL_REGEX.test(url.trim());
}

export function extractYoutubeUrl(text) {
	if (typeof text !== 'string') return null;
	const match = text.match(/https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com\/\S+|youtu\.be\/\S+)/i);
	if (!match) return null;
	const cleaned = match[0].replace(/[)>.,!?"']+$/, '');
	return YT_URL_REGEX.test(cleaned) ? cleaned : null;
}

export function normalizeQuality(input, fallback) {
	const rawFallback = fallback ?? global.ytDefaultQuality ?? 1080;
	const defaultQ =
		typeof rawFallback === 'string' && HIGHEST_ALIASES.has(rawFallback.trim().toLowerCase())
			? 'highest'
			: Number(rawFallback) || 1080;
	if (input === undefined || input === null || input === '') return defaultQ;
	const key = String(input).trim().toLowerCase();
	if (key in QUALITY_MAP) return QUALITY_MAP[key];
	const numeric = Number(key.replace(/p$/i, ''));
	if (Number.isFinite(numeric) && numeric >= 144 && numeric <= 16384) return numeric;
	return defaultQ;
}

export function sanitizeFilename(name, maxLen = 80) {
	const cleaned = String(name || 'youtube')
		.replace(/[\\/:*?"<>|\r\n\t]+/g, '_')
		.replace(/\s+/g, ' ')
		.trim();
	return (cleaned || 'youtube').slice(0, maxLen);
}

export function formatBytes(bytes) {
	if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
	const units = ['B', 'KB', 'MB', 'GB'];
	const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
	const val = bytes / Math.pow(1024, idx);
	return `${val.toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`;
}

export function formatDuration(seconds) {
	const total = Math.max(0, Math.floor(Number(seconds) || 0));
	const hrs = Math.floor(total / 3600);
	const mins = Math.floor((total % 3600) / 60);
	const secs = total % 60;
	const pad = (n) => String(n).padStart(2, '0');
	return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
}

function supportsJsRuntimes(binPath) {
	if (cachedSupportsJsRuntimes !== null) return cachedSupportsJsRuntimes;
	if (!binPath) {
		cachedSupportsJsRuntimes = false;
		return false;
	}
	try {
		const help = execFileSync(binPath, ['--help'], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore'],
			timeout: 5000,
		});
		cachedSupportsJsRuntimes = help.includes('--js-runtimes');
	} catch {
		cachedSupportsJsRuntimes = false;
	}
	return cachedSupportsJsRuntimes;
}

function buildBaseFlags() {
	const flags = {
		noPlaylist: true,
		noWarnings: true,
		noCheckCertificates: true,
		quiet: true,
		matchFilter: '!is_live',
	};
	const binPath = resolveYtDlpBinary();
	if (supportsJsRuntimes(binPath)) {
		flags.jsRuntimes = `node:${process.execPath}`;
		flags.remoteComponents = 'ejs:github';
	}
	const cookiesFile = resolveCookiesFile();
	if (cookiesFile) {
		flags.cookies = cookiesFile;
	}
	return flags;
}

function parseJsonOutput(raw) {
	if (raw && typeof raw === 'object') return raw;
	if (typeof raw !== 'string') return {};
	const lines = raw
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

function normalizeError(err) {
	const msg = String(err?.stderr || err?.message || err || 'Unknown error');
	if (/Sign in to confirm|cookies|bot/i.test(msg)) {
		return new Error(
			'YouTube meminta verifikasi/cookies baru. Perbarui `YT_COOKIES` di `.env` (atau file `YT_COOKIES_PATH` sesuai `config.js`).'
		);
	}
	if (/match-filter|is_live/i.test(msg)) {
		return new Error('Video sedang live streaming sehingga tidak dapat diunduh.');
	}
	if (/Private video|Video unavailable|video is unavailable|not available/i.test(msg)) {
		return new Error('Video tidak tersedia, privat, atau dibatasi wilayah.');
	}
	if (/File is larger than max-filesize/i.test(msg)) {
		return new Error('Ukuran file melebihi batas maksimal unduhan server.');
	}
	const cleanLines = msg
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter((l) => l && !l.startsWith('WARNING:'));
	return new Error(cleanLines[cleanLines.length - 1] || 'Gagal mengunduh media dari YouTube.');
}

/**
 * Ambil metadata video YouTube tanpa mengunduh media.
 */
export async function getYtInfo(url) {
	if (!isValidYoutubeUrl(url)) {
		throw new Error('URL YouTube tidak valid.');
	}
	const ytdlp = getYtDlpClient();
	try {
		const raw = await ytdlp(url.trim(), {
			...buildBaseFlags(),
			dumpSingleJson: true,
			skipDownload: true,
		});
		const info = parseJsonOutput(raw);
		return {
			id: info.id || '',
			title: info.title || 'YouTube',
			duration: Number(info.duration) || 0,
			durationText: formatDuration(info.duration),
			thumbnail: info.thumbnail || null,
			author: info.uploader || info.channel || 'Unknown',
			views: Number(info.view_count) || 0,
			url: info.webpage_url || url.trim(),
		};
	} catch (err) {
		throw normalizeError(err);
	}
}

/**
 * Download video YouTube resolusi tinggi (default dari `global.ytDefaultQuality`, mendukung hingga 1080p/1440p/4K).
 * Mengembalikan `{ filePath, title, duration, durationText, quality, resolution, thumbnail, author, views, size, sizeText, url, cleanup }`.
 */
export async function downloadYtVideo(url, quality) {
	if (!isValidYoutubeUrl(url)) {
		throw new Error('URL YouTube tidak valid.');
	}

	ensureTmpDir();
	const ytdlp = getYtDlpClient();
	const targetQuality = normalizeQuality(quality, global.ytDefaultQuality || 1080);
	const jobPrefix = `ytv_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
	const outputTemplate = path.join(TMP_DIR, `${jobPrefix}.%(ext)s`);
	const cleanup = createJobCleanup(jobPrefix);

	// Mode "highest": ambil stream video resolusi tertinggi yang tersedia (4K/8K/16K/dll.) tanpa batas height.
	// Untuk <=1080p prioritaskan H.264 (avc1) + m4a agar 100% playable di WhatsApp Android/iOS.
	// Untuk >1080p (2K/4K/8K), YouTube hanya menyediakan VP9/AV1, jadi tidak dibatasi avc1.
	const isHighest = targetQuality === 'highest';
	const formatSelector = isHighest
		? 'bv*+ba[ext=m4a]/bv*+ba/b/best'
		: targetQuality > 1080
			? `bv*[height<=${targetQuality}]+ba[ext=m4a]/bv*[height<=${targetQuality}]+ba/b[height<=${targetQuality}]/best`
			: `bv*[height<=${targetQuality}][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=${targetQuality}][ext=mp4]+ba[ext=m4a]/bv*[height<=${targetQuality}]+ba/b[height<=${targetQuality}]/best`;

	try {
		const raw = await ytdlp(url.trim(), {
			...buildBaseFlags(),
			format: formatSelector,
			mergeOutputFormat: 'mp4',
			maxFilesize: isHighest || targetQuality >= 2160 ? '900M' : '500M',
			output: outputTemplate,
			printJson: true,
		});

		const info = parseJsonOutput(raw);
		let filePath = findDownloadedFile(jobPrefix, ['.mp4', '.mkv', '.webm']);
		if (!filePath || !fs.existsSync(filePath)) {
			throw new Error('File video hasil unduhan tidak ditemukan.');
		}

		// Jika video <= 64 MB (inline WA) namun berkodek VP9/AV1/Opus, otomatis normalkan ke H.264+AAC;
		// jika sudah H.264+AAC atau > 64 MB (dokumen), passthrough 100% asli.
		const videoCheck = await ensureWhatsAppPlayableVideo(filePath, {
			skipIfLargerThan: WA_INLINE_VIDEO_LIMIT,
		});
		filePath = videoCheck.filePath;

		const stat = fs.statSync(filePath);
		const height = Number(videoCheck.height || info.height) || (typeof targetQuality === 'number' ? targetQuality : 0);
		const width = Number(videoCheck.width || info.width) || 0;
		const qualityLabel = height ? `${height}p` : 'highest';
		const resolution = width && height ? `${width}x${height} (${height}p)` : qualityLabel;

		return {
			filePath,
			title: info.title || 'YouTube Video',
			duration: Number(info.duration) || 0,
			durationText: formatDuration(info.duration),
			quality: qualityLabel,
			resolution,
			thumbnail: info.thumbnail || null,
			author: info.uploader || info.channel || 'Unknown',
			views: Number(info.view_count) || 0,
			size: stat.size,
			sizeText: formatBytes(stat.size),
			url: info.webpage_url || url.trim(),
			cleanup,
		};
	} catch (err) {
		cleanup();
		throw normalizeError(err);
	}
}

/**
 * Download audio YouTube berkualitas tinggi (MP3 terbaik via yt-dlp + ffmpeg).
 * Mengembalikan `{ filePath, title, duration, durationText, thumbnail, author, views, size, sizeText, url, cleanup }`.
 */
export async function downloadYtAudio(url) {
	if (!isValidYoutubeUrl(url)) {
		throw new Error('URL YouTube tidak valid.');
	}

	ensureTmpDir();
	const ytdlp = getYtDlpClient();
	const jobPrefix = `yta_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
	const outputTemplate = path.join(TMP_DIR, `${jobPrefix}.%(ext)s`);
	const cleanup = createJobCleanup(jobPrefix);

	try {
		const raw = await ytdlp(url.trim(), {
			...buildBaseFlags(),
			format: 'bestaudio/best',
			extractAudio: true,
			audioFormat: 'mp3',
			audioQuality: 0,
			maxFilesize: '200M',
			output: outputTemplate,
			printJson: true,
		});

		const info = parseJsonOutput(raw);
		const filePath = findDownloadedFile(jobPrefix, ['.mp3', '.m4a', '.opus', '.webm']);
		if (!filePath || !fs.existsSync(filePath)) {
			throw new Error('File audio hasil unduhan tidak ditemukan.');
		}

		const stat = fs.statSync(filePath);
		return {
			filePath,
			title: info.title || 'YouTube Audio',
			duration: Number(info.duration) || 0,
			durationText: formatDuration(info.duration),
			thumbnail: info.thumbnail || null,
			author: info.uploader || info.channel || 'Unknown',
			views: Number(info.view_count) || 0,
			size: stat.size,
			sizeText: formatBytes(stat.size),
			url: info.webpage_url || url.trim(),
			cleanup,
		};
	} catch (err) {
		cleanup();
		throw normalizeError(err);
	}
}

export default {
	WA_INLINE_VIDEO_LIMIT,
	YT_URL_REGEX,
	resolveYtDlpBinary,
	resolveCookiesFile,
	isValidYoutubeUrl,
	extractYoutubeUrl,
	normalizeQuality,
	sanitizeFilename,
	formatBytes,
	formatDuration,
	getYtInfo,
	downloadYtVideo,
	downloadYtAudio,
};
