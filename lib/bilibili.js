import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { spawn } from 'child_process';
import { sanitizeFilename, formatBytes, formatDuration, WA_INLINE_VIDEO_LIMIT } from './ytdl.js';
import { convertToWhatsAppAudio, ensureWhatsAppPlayableVideo } from './converter.js';

export { WA_INLINE_VIDEO_LIMIT, sanitizeFilename, formatBytes, formatDuration };

const TMP_DIR = path.resolve(process.cwd(), 'tmp');
const MAX_DOWNLOAD_BYTES = 99 * 1024 * 1024; // Batas aman WA (< 100 MB)
const UA =
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const BILIBILI_URL_REGEX =
	/https?:\/\/(?:(?:www\.|m\.)?(?:bilibili\.com|bilibili\.tv)|b23\.tv)\/[^\s<>()]+/i;

const MIXIN_KEY_ENC_TAB = [
	46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
	33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40,
	61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11,
	36, 20, 34, 44, 52,
];

const CN_QN_LABELS = {
	127: '8K',
	126: 'Dolby Vision',
	125: 'HDR',
	120: '4K',
	116: '1080p60',
	112: '1080p+',
	80: '1080p',
	74: '720p60',
	64: '720p',
	32: '480p',
	16: '360p',
};

let cnSessionCache = {
	buvid3: '',
	buvid4: '',
	imgKey: '',
	subKey: '',
	expiresAt: 0,
};

function ensureTmpDir() {
	if (!fs.existsSync(TMP_DIR)) {
		fs.mkdirSync(TMP_DIR, { recursive: true });
	}
}

export function extractBilibiliUrl(text) {
	if (typeof text !== 'string') return null;
	const match = text.match(BILIBILI_URL_REGEX);
	if (!match) return null;
	return match[0].replace(/[)>.,!?"']+$/, '');
}

export function isValidBilibiliUrl(url) {
	return Boolean(extractBilibiliUrl(url));
}

export function formatCount(n) {
	const num = Number(n);
	if (!Number.isFinite(num) || num < 0) return '0';
	if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
	if (num >= 1_000) return `${(num / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
	return String(num);
}

function encWbi(params, imgKey, subKey) {
	const orig = imgKey + subKey;
	const mixinKey = MIXIN_KEY_ENC_TAB.map((n) => orig[n] || '').join('').slice(0, 32);
	const merged = { ...params, wts: Math.round(Date.now() / 1000) };
	const query = Object.keys(merged)
		.sort()
		.map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(merged[k]).replace(/[!'()*]/g, ''))}`)
		.join('&');
	const wRid = crypto.createHash('md5').update(query + mixinKey).digest('hex');
	return `${query}&w_rid=${wRid}`;
}

function runProcess(bin, args, timeoutMs = 120000) {
	return new Promise((resolve, reject) => {
		const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
		let stdout = '';
		let stderr = '';
		const timer = setTimeout(() => {
			try { proc.kill('SIGKILL'); } catch {}
			reject(new Error(`${bin} timeout setelah ${Math.round(timeoutMs / 1000)}s`));
		}, timeoutMs);

		proc.stdout.on('data', (c) => { stdout += c.toString(); });
		proc.stderr.on('data', (c) => { stderr = (stderr + c.toString()).slice(-4000); });
		proc.on('error', (err) => {
			clearTimeout(timer);
			reject(err);
		});
		proc.on('close', (code) => {
			clearTimeout(timer);
			if (code === 0) return resolve({ stdout, stderr });
			reject(new Error(`${bin} gagal (${code}): ${stderr.slice(-400)}`));
		});
	});
}

async function probeMedia(filePath) {
	try {
		const { stdout } = await runProcess(
			'ffprobe',
			[
				'-v', 'error',
				'-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate,sample_rate:format=duration,size,bit_rate',
				'-of', 'json',
				filePath,
			],
			20000
		);
		return JSON.parse(stdout);
	} catch {
		return null;
	}
}

function resolveUserBiliCookie() {
	const fullCookie = typeof global.biliCookies === 'string' ? global.biliCookies.trim() : '';
	if (fullCookie) return fullCookie;
	const sessdata = typeof global.biliSessdata === 'string' ? global.biliSessdata.trim() : '';
	if (sessdata) return `SESSDATA=${sessdata}`;
	return '';
}

function buildCnCookieHeader(session) {
	const parts = [];
	const userCookie = resolveUserBiliCookie();
	if (userCookie) parts.push(userCookie);
	if (session.buvid3 && !/buvid3=/i.test(userCookie)) parts.push(`buvid3=${session.buvid3}`);
	if (session.buvid4 && !/buvid4=/i.test(userCookie)) parts.push(`buvid4=${session.buvid4}`);
	return parts.join('; ');
}

async function getCnSession(forceRefresh = false) {
	const now = Date.now();
	if (!forceRefresh && cnSessionCache.expiresAt > now && cnSessionCache.buvid3 && cnSessionCache.imgKey) {
		return cnSessionCache;
	}

	const baseHeaders = { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' };

	const rSpi = await fetch('https://api.bilibili.com/x/frontend/finger/spi', {
		headers: baseHeaders,
		signal: AbortSignal.timeout(15000),
	});
	const jSpi = await rSpi.json().catch(() => null);
	const buvid3 = jSpi?.data?.b_3 || cnSessionCache.buvid3 || '';
	const buvid4 = jSpi?.data?.b_4 || cnSessionCache.buvid4 || '';

	const cookie = buildCnCookieHeader({ buvid3, buvid4 });
	const rNav = await fetch('https://api.bilibili.com/x/web-interface/nav', {
		headers: { ...baseHeaders, ...(cookie ? { Cookie: cookie } : {}) },
		signal: AbortSignal.timeout(15000),
	});
	const jNav = await rNav.json().catch(() => null);
	const imgUrl = jNav?.data?.wbi_img?.img_url || '';
	const subUrl = jNav?.data?.wbi_img?.sub_url || '';
	const imgKey = imgUrl ? imgUrl.slice(imgUrl.lastIndexOf('/') + 1, imgUrl.lastIndexOf('.')) : '';
	const subKey = subUrl ? subUrl.slice(subUrl.lastIndexOf('/') + 1, subUrl.lastIndexOf('.')) : '';

	cnSessionCache = {
		buvid3,
		buvid4,
		imgKey,
		subKey,
		expiresAt: now + 30 * 60 * 1000, // Cache 30 menit
	};
	return cnSessionCache;
}

async function expandBilibiliUrl(inputUrl) {
	const clean = extractBilibiliUrl(inputUrl);
	if (!clean) throw new Error('URL Bilibili tidak valid.');

	const host = new URL(clean).hostname.toLowerCase();
	if (!host.includes('b23.tv') && !host.startsWith('m.')) {
		return clean;
	}

	let current = clean;
	for (let i = 0; i < 6; i++) {
		const res = await fetch(current, {
			method: 'GET',
			redirect: 'manual',
			headers: { 'User-Agent': UA, Accept: 'text/html,*/*' },
			signal: AbortSignal.timeout(15000),
		});
		const loc = res.headers.get('location');
		if (loc && res.status >= 300 && res.status < 400) {
			current = new URL(loc, current).href;
		} else {
			break;
		}
	}
	return current;
}

function parsePageParam(urlStr) {
	try {
		const p = Number(new URL(urlStr).searchParams.get('p'));
		return Number.isInteger(p) && p > 0 ? p : 1;
	} catch {
		return 1;
	}
}

async function downloadWithRange(urls, destPath, { referer, origin, maxBytes = MAX_DOWNLOAD_BYTES }) {
	const list = (Array.isArray(urls) ? urls : [urls]).filter(Boolean);
	if (!list.length) throw new Error('URL stream kosong.');

	const headers = {
		'User-Agent': UA,
		Referer: referer,
		Origin: origin,
		Accept: '*/*',
		Range: 'bytes=0-',
	};

	let lastErr = null;
	for (const url of list) {
		try {
			const res = await fetch(url, { headers, signal: AbortSignal.timeout(90000) });
			if (!res.ok) {
				lastErr = new Error(`HTTP ${res.status} dari CDN (${new URL(url).hostname})`);
				continue;
			}

			const contentLength = Number(res.headers.get('content-length') || 0);
			if (maxBytes > 0 && contentLength > maxBytes) {
				throw new Error(
					`Ukuran stream (${formatBytes(contentLength)}) melebihi batas maksimal WhatsApp (${formatBytes(maxBytes)}).`
				);
			}

			const buf = Buffer.from(await res.arrayBuffer());
			if (!buf.length) {
				lastErr = new Error('Stream yang diunduh kosong.');
				continue;
			}
			if (maxBytes > 0 && buf.length > maxBytes) {
				throw new Error(
					`Ukuran file (${formatBytes(buf.length)}) melebihi batas maksimal WhatsApp (${formatBytes(maxBytes)}).`
				);
			}

			fs.writeFileSync(destPath, buf);
			return { bytes: buf.length, host: new URL(url).hostname };
		} catch (e) {
			if (/melebihi batas/i.test(e.message)) throw e;
			lastErr = e;
		}
	}

	throw lastErr || new Error('Gagal mengunduh stream media Bilibili.');
}

function pickBestDashVideo(videos, maxBytes = MAX_DOWNLOAD_BYTES, durationSec = 0) {
	if (!Array.isArray(videos) || !videos.length) return null;
	// Prioritaskan H.264 / AVC (codecid === 7) agar 100% kompatibel di WhatsApp Android
	const h264 = videos.filter((v) => v.codecid === 7 || /^avc1/i.test(v.codecs || ''));
	const pool = h264.length ? h264 : videos;
	const sorted = [...pool].sort((a, b) => (b.id || 0) - (a.id || 0) || (b.bandwidth || 0) - (a.bandwidth || 0));

	if (durationSec > 0 && maxBytes > 0) {
		const fitting = sorted.find((v) => {
			const estBytes = ((Number(v.bandwidth) || 0) * durationSec) / 8;
			return estBytes === 0 || estBytes < maxBytes * 0.9;
		});
		if (fitting) return fitting;
	}
	return sorted[0];
}

function pickBestDashAudio(audios) {
	if (!Array.isArray(audios) || !audios.length) return null;
	return [...audios].sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0))[0];
}

function formatQualityLabel(qn, width, height) {
	const label = CN_QN_LABELS[qn] || (width && height ? `${Math.min(width, height)}p` : 'HD');
	return width && height ? `${label} (${width}x${height})` : label;
}

async function downloadBilibiliCn(finalUrl, { audioOnly = false } = {}) {
	const bvMatch = finalUrl.match(/(BV[0-9A-Za-z]+)/);
	const avMatch = finalUrl.match(/\/video\/av(\d+)/i);
	const bvid = bvMatch?.[1] || null;
	const aid = avMatch?.[1] || null;
	if (!bvid && !aid) throw new Error('ID video Bilibili (BV/av) tidak ditemukan di URL.');

	const page = parsePageParam(finalUrl);
	const session = await getCnSession();
	const cookie = buildCnCookieHeader(session);
	const referer = bvid ? `https://www.bilibili.com/video/${bvid}/` : `https://www.bilibili.com/video/av${aid}/`;
	const apiHeaders = {
		'User-Agent': UA,
		Referer: referer,
		...(cookie ? { Cookie: cookie } : {}),
	};

	// 1. Ambil metadata lengkap dari /x/web-interface/view
	const viewQuery = bvid ? `bvid=${encodeURIComponent(bvid)}` : `aid=${encodeURIComponent(aid)}`;
	let rView = await fetch(`https://api.bilibili.com/x/web-interface/view?${viewQuery}`, {
		headers: apiHeaders,
		signal: AbortSignal.timeout(15000),
	});
	if (rView.status === 412) {
		// Refresh session buvid3 sekali jika kena 412
		const fresh = await getCnSession(true);
		apiHeaders.Cookie = buildCnCookieHeader(fresh);
		rView = await fetch(`https://api.bilibili.com/x/web-interface/view?${viewQuery}`, {
			headers: apiHeaders,
			signal: AbortSignal.timeout(15000),
		});
	}

	const jView = await rView.json().catch(() => null);
	if (!rView.ok || !jView || jView.code !== 0 || !jView.data) {
		throw new Error(`Gagal mengambil metadata Bilibili (${rView.status}: ${jView?.message || 'tidak tersedia'}).`);
	}

	const vData = jView.data;
	const resolvedBvid = vData.bvid || bvid;
	const pages = Array.isArray(vData.pages) ? vData.pages : [];
	const selectedPage = pages[page - 1] || pages[0] || null;
	const cid = selectedPage?.cid || vData.cid;
	const duration = Number(selectedPage?.duration || vData.duration || 0);

	// Ambil tags (opsional, non-fatal)
	let tags = [];
	try {
		const rTags = await fetch(
			`https://api.bilibili.com/x/tag/archive/tags?bvid=${encodeURIComponent(resolvedBvid)}`,
			{ headers: apiHeaders, signal: AbortSignal.timeout(8000) }
		);
		const jTags = await rTags.json().catch(() => null);
		if (jTags?.code === 0 && Array.isArray(jTags.data)) {
			tags = jTags.data.map((t) => t.tag_name).filter(Boolean).slice(0, 8);
		}
	} catch {}

	const canonicalUrl = `https://www.bilibili.com/video/${resolvedBvid}${page > 1 ? `?p=${page}` : ''}`;
	const meta = {
		platform: 'bilibili.com',
		bvid: resolvedBvid,
		aid: vData.aid,
		cid,
		page,
		totalPages: pages.length || 1,
		partTitle: pages.length > 1 ? selectedPage?.part || '' : '',
		title: vData.title || resolvedBvid,
		description: (vData.desc || '').trim(),
		cover: (vData.pic || '').replace(/^http:\/\//i, 'https://'),
		author: vData.owner?.name || 'Unknown',
		authorMid: vData.owner?.mid || '',
		pubdate: vData.pubdate || 0,
		category: vData.tname || '',
		duration,
		durationText: formatDuration(duration),
		stats: {
			view: vData.stat?.view || 0,
			like: vData.stat?.like || 0,
			coin: vData.stat?.coin || 0,
			favorite: vData.stat?.favorite || 0,
			share: vData.stat?.share || 0,
			reply: vData.stat?.reply || 0,
			danmaku: vData.stat?.danmaku || 0,
		},
		tags,
		url: canonicalUrl,
	};

	// 2. Ambil stream URL: WBI DASH + HTML5 progressive (bonus 720p tanpa login!)
	const activeSession = cnSessionCache;
	const wbiPromise = (async () => {
		if (!activeSession.imgKey || !activeSession.subKey) return null;
		const qs = encWbi(
			{ bvid: resolvedBvid, cid, qn: 127, fnval: 16, fnver: 0, fourk: 1 },
			activeSession.imgKey,
			activeSession.subKey
		);
		const r = await fetch(`https://api.bilibili.com/x/player/wbi/playurl?${qs}`, {
			headers: apiHeaders,
			signal: AbortSignal.timeout(15000),
		});
		const j = await r.json().catch(() => null);
		return j?.code === 0 ? j.data : null;
	})().catch(() => null);

	const html5Promise = audioOnly
		? Promise.resolve(null)
		: (async () => {
				const r = await fetch(
					`https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(resolvedBvid)}&cid=${cid}&qn=80&fnval=1&platform=html5&high_quality=1`,
					{ headers: apiHeaders, signal: AbortSignal.timeout(15000) }
				);
				const j = await r.json().catch(() => null);
				return j?.code === 0 ? j.data : null;
			})().catch(() => null);

	const [wbiData, html5Data] = await Promise.all([wbiPromise, html5Promise]);

	ensureTmpDir();
	const runId = crypto.randomBytes(6).toString('hex');
	const tempFiles = [];
	let finalPath = null;

	const cleanupTempOnly = () => {
		for (const f of tempFiles) {
			try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch {}
		}
	};

	try {
		// === MODE AUDIO ONLY ===
		if (audioOnly) {
			const bestAudio = pickBestDashAudio(wbiData?.dash?.audio);
			if (!bestAudio) {
				throw new Error('Stream audio Bilibili tidak ditemukan untuk video ini.');
			}

			const rawAudioPath = path.join(TMP_DIR, `bili_a_${runId}.m4s`);
			tempFiles.push(rawAudioPath);
			const audioUrls = [
				bestAudio.baseUrl || bestAudio.base_url,
				...(bestAudio.backupUrl || bestAudio.backup_url || []),
			];
			await downloadWithRange(audioUrls, rawAudioPath, {
				referer,
				origin: 'https://www.bilibili.com',
			});

			const rawBuf = fs.readFileSync(rawAudioPath);
			const waAudio = await convertToWhatsAppAudio(rawBuf, { bitrate: '192k' });
			finalPath = path.join(TMP_DIR, `bili_${resolvedBvid}_${runId}.mp3`);
			fs.writeFileSync(finalPath, waAudio.buffer);

			const size = waAudio.buffer.length;
			return {
				...meta,
				type: 'audio',
				filePath: finalPath,
				mimetype: waAudio.mimetype,
				seconds: waAudio.seconds,
				quality: 'audio',
				resolution: `Audio MP3 192kbps`,
				size,
				sizeText: formatBytes(size),
				cleanup: () => {
					try { if (finalPath && fs.existsSync(finalPath)) fs.unlinkSync(finalPath); } catch {}
				},
			};
		}

		// === MODE VIDEO (Pilih resolusi terbaik: HTML5 720p tanpa login vs DASH 1080p+ jika SESSDATA tersedia) ===
		const bestDashVideo = pickBestDashVideo(wbiData?.dash?.video, MAX_DOWNLOAD_BYTES, duration);
		const bestDashAudio = pickBestDashAudio(wbiData?.dash?.audio);
		const html5Durl = Array.isArray(html5Data?.durl) ? html5Data.durl[0] : null;
		const html5Qn = Number(html5Data?.quality || 0);
		const dashQn = Number(bestDashVideo?.id || 0);

		const html5Fits = Boolean(
			html5Durl?.url && (!html5Durl.size || Number(html5Durl.size) <= MAX_DOWNLOAD_BYTES)
		);
		// Gunakan HTML5 progressive MP4 jika kualitasnya >= DASH (mis. 720p tanpa login vs 480p DASH!)
		const useHtml5 = html5Fits && (!bestDashVideo || !bestDashAudio || html5Qn >= dashQn);

		finalPath = path.join(TMP_DIR, `bili_${resolvedBvid}_${runId}.mp4`);
		let selectedQn = dashQn;

		if (useHtml5) {
			selectedQn = html5Qn;
			const durlUrls = [html5Durl.url, ...(html5Durl.backup_url || [])];
			await downloadWithRange(durlUrls, finalPath, {
				referer,
				origin: 'https://www.bilibili.com',
			});
		} else if (bestDashVideo && bestDashAudio) {
			const vTmp = path.join(TMP_DIR, `bili_v_${runId}.m4s`);
			const aTmp = path.join(TMP_DIR, `bili_a_${runId}.m4s`);
			tempFiles.push(vTmp, aTmp);

			const vUrls = [
				bestDashVideo.baseUrl || bestDashVideo.base_url,
				...(bestDashVideo.backupUrl || bestDashVideo.backup_url || []),
			];
			const aUrls = [
				bestDashAudio.baseUrl || bestDashAudio.base_url,
				...(bestDashAudio.backupUrl || bestDashAudio.backup_url || []),
			];

			await Promise.all([
				downloadWithRange(vUrls, vTmp, { referer, origin: 'https://www.bilibili.com' }),
				downloadWithRange(aUrls, aTmp, { referer, origin: 'https://www.bilibili.com' }),
			]);

			await runProcess(
				'ffmpeg',
				['-y', '-i', vTmp, '-i', aTmp, '-c:v', 'copy', '-c:a', 'copy', '-movflags', '+faststart', finalPath],
				120000
			);
		} else {
			throw new Error('Tidak ada stream video yang tersedia untuk URL Bilibili ini.');
		}

		const videoCheck = await ensureWhatsAppPlayableVideo(finalPath, {
			skipIfLargerThan: WA_INLINE_VIDEO_LIMIT,
		});
		finalPath = videoCheck.filePath;

		const stat = fs.statSync(finalPath);
		const width = Number(videoCheck.width || bestDashVideo?.width || 0);
		const height = Number(videoCheck.height || bestDashVideo?.height || 0);
		const probedDur = Math.round(Number(videoCheck.duration || duration || 0));

		return {
			...meta,
			type: 'video',
			filePath: finalPath,
			mimetype: 'video/mp4',
			duration: probedDur || duration,
			durationText: formatDuration(probedDur || duration),
			width,
			height,
			quality: CN_QN_LABELS[selectedQn] || (width && height ? `${Math.min(width, height)}p` : 'HD'),
			resolution: formatQualityLabel(selectedQn, width, height),
			size: stat.size,
			sizeText: formatBytes(stat.size),
			cleanup: () => {
				try { if (finalPath && fs.existsSync(finalPath)) fs.unlinkSync(finalPath); } catch {}
			},
		};
	} catch (err) {
		try { if (finalPath && fs.existsSync(finalPath)) fs.unlinkSync(finalPath); } catch {}
		throw err;
	} finally {
		cleanupTempOnly();
	}
}

async function downloadBilibiliTv(finalUrl, { audioOnly = false } = {}) {
	const m = finalUrl.match(/bilibili\.tv\/(?:[a-z-]+\/)?video\/(\d+)/i);
	const aid = m?.[1];
	if (!aid) {
		throw new Error('Saat ini link BStation/bilibili.tv yang didukung adalah URL video (`/video/<id>`).');
	}

	const referer = 'https://www.bilibili.tv/';
	const headers = { 'User-Agent': UA, Referer: referer, 'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8' };

	// Ambil halaman untuk metadata & API playurl secara paralel
	const [rPage, rPlay] = await Promise.all([
		fetch(finalUrl, { headers, signal: AbortSignal.timeout(15000) }).catch(() => null),
		fetch(`https://api.bilibili.tv/intl/gateway/web/playurl?s_locale=id_ID&platform=web&aid=${aid}`, {
			headers,
			signal: AbortSignal.timeout(15000),
		}),
	]);

	const html = rPage && rPage.ok ? await rPage.text().catch(() => '') : '';
	const jPlay = await rPlay.json().catch(() => null);
	if (!rPlay.ok || !jPlay || jPlay.code !== 0 || !jPlay.data?.playurl) {
		throw new Error(`Gagal mengambil stream BStation (${jPlay?.message || `HTTP ${rPlay.status}`}).`);
	}

	const ogTitle =
		html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
		html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] ||
		`BStation ${aid}`;
	const ogDesc =
		html.match(/<meta[^>]+(?:property|name)=["'](?:og:)?description["'][^>]+content=["']([^"']+)["']/i)?.[1] || '';
	const ogImage =
		html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1] || '';

	const playurl = jPlay.data.playurl;
	const videoItems = (playurl.video || []).filter((v) => v?.video_resource?.url);
	const audioItems = (playurl.audio_resource || []).filter((a) => a?.url);

	ensureTmpDir();
	const runId = crypto.randomBytes(6).toString('hex');
	const tempFiles = [];
	let finalPath = null;

	const cleanupTempOnly = () => {
		for (const f of tempFiles) {
			try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch {}
		}
	};

	const baseMeta = {
		platform: 'bilibili.tv',
		bvid: aid,
		aid,
		page: 1,
		totalPages: 1,
		partTitle: '',
		title: ogTitle.replace(/\s*-\s*Bilibili\s*$/i, '').trim(),
		description: ogDesc.trim(),
		cover: ogImage,
		author: 'BStation',
		duration: 0,
		durationText: '-',
		stats: null,
		tags: [],
		url: `https://www.bilibili.tv/id/video/${aid}`,
	};

	try {
		const bestAudio = [...audioItems].sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0))[0];

		if (audioOnly) {
			if (!bestAudio) throw new Error('Stream audio BStation tidak ditemukan.');
			const aTmp = path.join(TMP_DIR, `bstation_a_${runId}.m4s`);
			tempFiles.push(aTmp);
			await downloadWithRange([bestAudio.url, ...(bestAudio.backup_url || [])], aTmp, {
				referer,
				origin: 'https://www.bilibili.tv',
			});
			const waAudio = await convertToWhatsAppAudio(fs.readFileSync(aTmp), { bitrate: '192k' });
			finalPath = path.join(TMP_DIR, `bstation_${aid}_${runId}.mp3`);
			fs.writeFileSync(finalPath, waAudio.buffer);
			return {
				...baseMeta,
				type: 'audio',
				filePath: finalPath,
				mimetype: waAudio.mimetype,
				seconds: waAudio.seconds,
				duration: waAudio.seconds,
				durationText: formatDuration(waAudio.seconds),
				quality: 'audio',
				resolution: 'Audio MP3 192kbps',
				size: waAudio.buffer.length,
				sizeText: formatBytes(waAudio.buffer.length),
				cleanup: () => {
					try { if (finalPath && fs.existsSync(finalPath)) fs.unlinkSync(finalPath); } catch {}
				},
			};
		}

		// Pilih video H.264 tertinggi yang ukurannya masuk batas WA
		const h264 = videoItems.filter((v) => /^avc1/i.test(v.video_resource?.codecs || ''));
		const pool = h264.length ? h264 : videoItems;
		const sorted = [...pool].sort(
			(a, b) => (b.stream_info?.quality || 0) - (a.stream_info?.quality || 0) || (b.video_resource?.bandwidth || 0) - (a.video_resource?.bandwidth || 0)
		);
		const bestVideo =
			sorted.find((v) => !v.video_resource?.size || Number(v.video_resource.size) <= MAX_DOWNLOAD_BYTES * 0.9) ||
			sorted[0];

		if (!bestVideo) throw new Error('Stream video BStation tidak ditemukan (mungkin butuh login/VIP).');

		const vTmp = path.join(TMP_DIR, `bstation_v_${runId}.m4s`);
		tempFiles.push(vTmp);
		finalPath = path.join(TMP_DIR, `bstation_${aid}_${runId}.mp4`);

		const vUrls = [bestVideo.video_resource.url, ...(bestVideo.video_resource.backup_url || [])];
		if (bestAudio) {
			const aTmp = path.join(TMP_DIR, `bstation_a_${runId}.m4s`);
			tempFiles.push(aTmp);
			await Promise.all([
				downloadWithRange(vUrls, vTmp, { referer, origin: 'https://www.bilibili.tv' }),
				downloadWithRange([bestAudio.url, ...(bestAudio.backup_url || [])], aTmp, {
					referer,
					origin: 'https://www.bilibili.tv',
				}),
			]);
			await runProcess(
				'ffmpeg',
				['-y', '-i', vTmp, '-i', aTmp, '-c:v', 'copy', '-c:a', 'copy', '-movflags', '+faststart', finalPath],
				120000
			);
		} else {
			await downloadWithRange(vUrls, finalPath, { referer, origin: 'https://www.bilibili.tv' });
		}

		const stat = fs.statSync(finalPath);
		const probe = await probeMedia(finalPath);
		const vStream = probe?.streams?.find((s) => s.codec_type === 'video');
		const width = Number(vStream?.width || bestVideo.video_resource?.width || 0);
		const height = Number(vStream?.height || bestVideo.video_resource?.height || 0);
		const dur = Math.round(Number(probe?.format?.duration || 0));
		const qDesc = bestVideo.stream_info?.desc_words || (width && height ? `${Math.min(width, height)}p` : 'HD');

		return {
			...baseMeta,
			type: 'video',
			filePath: finalPath,
			mimetype: 'video/mp4',
			duration: dur,
			durationText: formatDuration(dur),
			width,
			height,
			quality: qDesc,
			resolution: width && height ? `${qDesc} (${width}x${height})` : qDesc,
			size: stat.size,
			sizeText: formatBytes(stat.size),
			cleanup: () => {
				try { if (finalPath && fs.existsSync(finalPath)) fs.unlinkSync(finalPath); } catch {}
			},
		};
	} catch (err) {
		try { if (finalPath && fs.existsSync(finalPath)) fs.unlinkSync(finalPath); } catch {}
		throw err;
	} finally {
		cleanupTempOnly();
	}
}

/**
 * Unduh video atau audio dari Bilibili (`bilibili.com`, `b23.tv`, `bilibili.tv`).
 * Standalone langsung ke server resmi Bilibili (tanpa API pihak ketiga).
 *
 * @param {string} url
 * @param {{ audioOnly?: boolean }} [options]
 */
export async function downloadBilibiliMedia(url, options = {}) {
	const finalUrl = await expandBilibiliUrl(url);
	const host = new URL(finalUrl).hostname.toLowerCase();

	if (host.includes('bilibili.tv')) {
		return downloadBilibiliTv(finalUrl, options);
	}
	if (host.includes('bilibili.com')) {
		return downloadBilibiliCn(finalUrl, options);
	}

	throw new Error(`Host hasil redirect bukan Bilibili (${host}).`);
}

export default {
	BILIBILI_URL_REGEX,
	extractBilibiliUrl,
	isValidBilibiliUrl,
	formatCount,
	downloadBilibiliMedia,
};
