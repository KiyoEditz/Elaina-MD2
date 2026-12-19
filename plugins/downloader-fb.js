import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { resolveYtDlpBinary, WA_INLINE_VIDEO_LIMIT } from '../lib/ytdl.js';
import { ensureWhatsAppPlayableVideo } from '../lib/converter.js';
import { resolveProxyList } from '../lib/proxyFetch.js';

const execFileAsync = promisify(execFile);
const TMP_DIR = path.resolve(process.cwd(), 'tmp');

function ensureTmpDir() {
	if (!fs.existsSync(TMP_DIR)) {
		fs.mkdirSync(TMP_DIR, { recursive: true });
	}
}

async function runYtDlp(binPath, args, timeout = 35000) {
	const { stdout } = await execFileAsync(binPath, args, {
		timeout,
		maxBuffer: 15 * 1024 * 1024,
	});
	return stdout;
}

async function extractFacebookVideo(url) {
	const binPath = resolveYtDlpBinary();
	if (!binPath) {
		throw new Error('Binary yt-dlp tidak ditemukan di server.');
	}

	const proxies = resolveProxyList('facebook');
	const proxyAttempts = [null, ...proxies];
	let lastErr = null;

	for (const proxy of proxyAttempts) {
		const proxyArgs = proxy ? ['--proxy', proxy] : [];
		try {
			const jsonOut = await runYtDlp(
				binPath,
				[
					'--dump-single-json',
					'--no-warnings',
					'--no-playlist',
					'-f',
					'best[ext=mp4][vcodec!=none][acodec!=none]/best[ext=mp4]/best',
					...proxyArgs,
					url,
				],
				30000
			);
			const info = JSON.parse(jsonOut);
			const title = info.title || info.fulltitle || 'Facebook Video';

			// Jika tersedia URL MP4 langsung (muxed video + audio), langsung gunakan
			if (info.url && (!info.requested_formats || info.requested_formats.length <= 1)) {
				return {
					mode: 'url',
					url: info.url,
					title,
					filesize: info.filesize || info.filesize_approx || 0,
				};
			}

			// Jika Facebook memisahkan video & audio (DASH Reels/HD), unduh & gabungkan via yt-dlp + ffmpeg
			ensureTmpDir();
			const outFile = path.join(TMP_DIR, `fb_${crypto.randomBytes(6).toString('hex')}.mp4`);
			await runYtDlp(
				binPath,
				[
					'--no-warnings',
					'--no-playlist',
					'-f',
					'bestvideo[vcodec^=avc1]+bestaudio[ext=m4a]/bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best',
					'--merge-output-format',
					'mp4',
					'-o',
					outFile,
					...proxyArgs,
					url,
				],
				90000
			);

			if (fs.existsSync(outFile)) {
				const checked = await ensureWhatsAppPlayableVideo(outFile, {
					skipIfLargerThan: WA_INLINE_VIDEO_LIMIT,
				});
				return {
					mode: 'file',
					filePath: checked.filePath,
					title,
					filesize: checked.size,
				};
			}
		} catch (err) {
			lastErr = err;
		}
	}

	const detail = (lastErr?.stderr || lastErr?.message || 'Gagal mengekstrak video Facebook').toString().trim();
	if (/login|private|unavailable|not available/i.test(detail)) {
		throw new Error('Video Facebook bersifat privat, sudah dihapus, atau memerlukan login.');
	}
	throw new Error(`Gagal mengekstrak video Facebook: ${detail.split('\n').pop()}`);
}

let handler = async (m, { conn, args, usedPrefix, command }) => {
	if (!args[0]) {
		throw `Masukkan URL!\n\nContoh:\n${usedPrefix}${command} https://www.facebook.com/share/r/ZM2xDeQdQ5y31jR5/`;
	}

	const inputUrl = args[0].trim();
	if (!/(?:facebook\.com|fb\.watch|fb\.com)/i.test(inputUrl)) {
		throw 'Berikan URL dari Facebook yang valid!';
	}

	await conn.reply(m.chat, global.wait || 'Tunggu sebentar, sedang memproses video Facebook...', m);

	let result = null;
	try {
		result = await extractFacebookVideo(inputUrl);
		const senderJid = (conn?.getJid ? conn.getJid(m.sender) : m.sender) || m.sender;
		const preferDoc = global.db?.data?.users?.[senderJid]?.useDocument || false;
		const asDocument = preferDoc || (result.filesize > WA_INLINE_VIDEO_LIMIT);

		const caption = `⬣───「 *FACEBOOK DOWNLOADER* 」───⬣\n○ Title: ${result.title}\n○ URL: ${inputUrl}`;

		if (result.mode === 'file' && result.filePath) {
			const buffer = fs.readFileSync(result.filePath);
			if (asDocument) {
				await conn.sendMessage(
					m.chat,
					{
						document: buffer,
						mimetype: 'video/mp4',
						fileName: 'facebook.mp4',
						caption,
					},
					{ quoted: m }
				);
			} else {
				await conn.sendMessage(
					m.chat,
					{
						video: buffer,
						mimetype: 'video/mp4',
						caption,
					},
					{ quoted: m }
				);
			}
		} else {
			await conn.sendFile(m.chat, result.url, 'facebook.mp4', caption, m, null, { asDocument });
		}
	} catch (e) {
		console.error('[FACEBOOK] Error:', e);
		throw `*Tidak Dapat Mengambil Video Facebook:* ${e.message || e}`;
	} finally {
		if (result?.filePath && fs.existsSync(result.filePath)) {
			fs.unlinkSync(result.filePath);
		}
	}
};

handler.help = ['facebook <url>', 'fb <url>'];
handler.tags = ['downloader'];
handler.command = /^((facebook|fb)(downloader|downloder|dl)?)$/i;

export default handler;
