import fs, { promises, existsSync } from 'fs';
import path, { join } from 'path';
import { tmpdir } from 'os';
import { spawn } from 'child_process';
import { randomBytes } from 'crypto';

const VN_SAMPLE_RATE = 48000;
const VN_CHANNELS = 1;
const WAVEFORM_BARS = 64;
const AUDIO_SAMPLE_RATE = 44100;
const AUDIO_CHANNELS = 2;
const DEFAULT_FETCH_TIMEOUT_MS = 30000;
const DEFAULT_INLINE_VIDEO_LIMIT = 64 * 1024 * 1024; // 64 MB (video > 64 MB dikirim sebagai dokumen)

// ============================================================================
// Internal Process & FFprobe Helpers
// ============================================================================

function runFFmpeg(args, timeoutMs = 180000) {
	return new Promise((resolve, reject) => {
		const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
		let stderr = '';
		const timer = setTimeout(() => {
			try { ff.kill('SIGKILL'); } catch {}
			reject(new Error(`FFmpeg timeout setelah ${Math.round(timeoutMs / 1000)}s`));
		}, timeoutMs);

		ff.stderr.on('data', (chunk) => {
			stderr = (stderr + chunk.toString()).slice(-6000);
		});
		ff.on('error', (err) => {
			clearTimeout(timer);
			reject(err);
		});
		ff.on('close', (code) => {
			clearTimeout(timer);
			if (code === 0) return resolve();
			if (/matches no streams|does not contain any stream/i.test(stderr)) {
				return reject(new Error('Media tidak memiliki trek audio.'));
			}
			reject(new Error(`FFmpeg gagal (${code}): ${stderr.slice(-500)}`));
		});
	});
}

function runFFprobe(filePath, args, timeoutMs = 20000) {
	return new Promise((resolve, reject) => {
		const fp = spawn('ffprobe', [...args, filePath], { stdio: ['ignore', 'pipe', 'pipe'] });
		let stdout = '';
		let stderr = '';
		const timer = setTimeout(() => {
			try { fp.kill('SIGKILL'); } catch {}
			reject(new Error(`ffprobe timeout setelah ${Math.round(timeoutMs / 1000)}s`));
		}, timeoutMs);

		fp.stdout.on('data', (c) => { stdout += c.toString(); });
		fp.stderr.on('data', (c) => { stderr = (stderr + c.toString()).slice(-2000); });
		fp.on('error', (err) => {
			clearTimeout(timer);
			reject(err);
		});
		fp.on('close', (code) => {
			clearTimeout(timer);
			if (code !== 0) return reject(new Error(stderr || `ffprobe exited ${code}`));
			try {
				resolve(JSON.parse(stdout));
			} catch (e) {
				reject(e);
			}
		});
	});
}

function buildAudioMetaFromPCM(pcmBuf) {
	const totalSamples = Math.floor(pcmBuf.length / 2); // s16le = 2 bytes/sample
	if (totalSamples <= 0) {
		throw new Error('Hasil dekode PCM kosong (audio tidak valid).');
	}

	const seconds = Math.max(1, Math.round(totalSamples / VN_SAMPLE_RATE));
	const blockSize = Math.max(1, Math.floor(totalSamples / WAVEFORM_BARS));
	const rawBars = new Array(WAVEFORM_BARS).fill(0);

	for (let b = 0; b < WAVEFORM_BARS; b++) {
		const start = b * blockSize;
		const end = Math.min(totalSamples, start + blockSize);
		let sum = 0;
		for (let i = start; i < end; i++) {
			sum += Math.abs(pcmBuf.readInt16LE(i * 2));
		}
		rawBars[b] = sum / Math.max(1, end - start);
	}

	const peakBar = Math.max(...rawBars, 1);
	const waveform = Buffer.from(
		rawBars.map((v) => Math.min(100, Math.round((v / peakBar) * 100)))
	);

	return { seconds, waveform };
}

function resolveProjectTmpDir() {
	if (typeof global.__dirname === 'function') {
		return join(global.__dirname(import.meta.url), '../tmp');
	}
	return path.resolve(process.cwd(), 'tmp');
}

// ============================================================================
// WhatsApp Voice Note (OGG Opus 2-Stage PCM Pipeline)
// ============================================================================

/**
 * Mengonversi buffer audio/video apapun menjadi OGG Opus bersih standar WhatsApp
 * dengan pipeline 2-tahap (Input -> Raw PCM s16le 48kHz mono -> OGG Opus)
 * sekaligus menghitung `seconds` dan `waveform` 64-byte secara presisi.
 *
 * @param {Buffer} inputBuffer
 * @param {{ maxSeconds?: number, bitrate?: string }} [options]
 * @returns {Promise<{ buffer: Buffer, mimetype: string, seconds: number, waveform: Buffer }>}
 */
export async function convertToWhatsAppOpus(inputBuffer, options = {}) {
	if (!Buffer.isBuffer(inputBuffer) || !inputBuffer.length) {
		throw new Error('Buffer input audio kosong.');
	}

	const { maxSeconds = 0, bitrate = '48k' } = options;
	const id = randomBytes(8).toString('hex');
	const fIn = join(tmpdir(), `wa_vn_${id}.in`);
	const fPcm = join(tmpdir(), `wa_vn_${id}.pcm`);
	const fOgg = join(tmpdir(), `wa_vn_${id}.ogg`);

	try {
		await promises.writeFile(fIn, inputBuffer);

		// Tahap 1: Decode ke Raw PCM s16le mono 48kHz (menghapus semua metadata & timestamp container)
		const decodeArgs = ['-y', '-i', fIn, '-map', '0:a:0', '-vn'];
		if (maxSeconds > 0) decodeArgs.push('-t', String(maxSeconds));
		decodeArgs.push(
			'-ac', String(VN_CHANNELS),
			'-ar', String(VN_SAMPLE_RATE),
			'-acodec', 'pcm_s16le',
			'-f', 's16le',
			fPcm
		);
		await runFFmpeg(decodeArgs);

		// Tahap 2: Encode dari Raw PCM -> OGG Opus bersih
		await runFFmpeg([
			'-y',
			'-f', 's16le',
			'-ar', String(VN_SAMPLE_RATE),
			'-ac', String(VN_CHANNELS),
			'-i', fPcm,
			'-c:a', 'libopus',
			'-b:a', bitrate,
			'-ac', String(VN_CHANNELS),
			'-ar', String(VN_SAMPLE_RATE),
			'-avoid_negative_ts', 'make_zero',
			'-f', 'ogg',
			fOgg,
		]);

		const [pcmBuf, oggBuf] = await Promise.all([promises.readFile(fPcm), promises.readFile(fOgg)]);

		// Validasi struktur OGG + OpusHead
		if (
			oggBuf.length < 32 ||
			oggBuf.subarray(0, 4).toString('ascii') !== 'OggS' ||
			!oggBuf.includes(Buffer.from('OpusHead'))
		) {
			throw new Error('Output OGG Opus tidak valid (header OggS/OpusHead hilang).');
		}

		const { seconds, waveform } = buildAudioMetaFromPCM(pcmBuf);

		return {
			buffer: oggBuf,
			mimetype: 'audio/ogg; codecs=opus',
			seconds,
			waveform,
		};
	} finally {
		await Promise.all([
			promises.unlink(fIn).catch(() => {}),
			promises.unlink(fPcm).catch(() => {}),
			promises.unlink(fOgg).catch(() => {}),
		]);
	}
}

/**
 * Memuat sumber audio (Buffer, URL http/https, atau path file lokal) lalu mengonversinya
 * ke OGG Opus standar WhatsApp melalui `convertToWhatsAppOpus`.
 *
 * @param {Buffer|string} source
 * @param {{ maxSeconds?: number, bitrate?: string, timeoutMs?: number }} [options]
 */
export async function convertSourceToWhatsAppOpus(source, options = {}) {
	let buf;
	if (Buffer.isBuffer(source)) {
		buf = source;
	} else if (typeof source === 'string' && /^https?:\/\//i.test(source.trim())) {
		const res = await fetch(source.trim(), {
			signal: AbortSignal.timeout(options.timeoutMs || DEFAULT_FETCH_TIMEOUT_MS),
		});
		if (!res.ok) {
			throw new Error(`Gagal mengunduh audio dari URL (HTTP ${res.status}).`);
		}
		buf = Buffer.from(await res.arrayBuffer());
	} else if (typeof source === 'string' && source.trim()) {
		buf = await promises.readFile(source.trim());
	} else {
		throw new Error('Sumber audio tidak valid.');
	}

	return convertToWhatsAppOpus(buf, options);
}

// ============================================================================
// WhatsApp Regular Audio (Passthrough-First + 2-Stage PCM -> MP3 Fallback)
// ============================================================================

/**
 * Mengonversi buffer audio/video apapun menjadi MP3 bersih standar WhatsApp (`audio/mpeg`, ptt: false)
 * dengan pipeline 2-tahap (Input [+ filterArgs opsional] -> Raw PCM s16le 44.1kHz stereo -> MP3)
 * sehingga bebas artifact timestamp container, aman dari sample rate non-standar (asetrate),
 * serta menghitung `seconds` secara presisi tanpa dependensi eksternal.
 *
 * @param {Buffer} inputBuffer
 * @param {{ filterArgs?: string[], maxSeconds?: number, bitrate?: string }} [options]
 * @returns {Promise<{ buffer: Buffer, mimetype: string, seconds: number }>}
 */
export async function convertToWhatsAppAudio(inputBuffer, options = {}) {
	if (!Buffer.isBuffer(inputBuffer) || !inputBuffer.length) {
		throw new Error('Buffer input audio kosong.');
	}

	const { filterArgs = [], maxSeconds = 0, bitrate = '192k' } = options;
	const id = randomBytes(8).toString('hex');
	const fIn = join(tmpdir(), `wa_aud_${id}.in`);
	const fPcm = join(tmpdir(), `wa_aud_${id}.pcm`);
	const fMp3 = join(tmpdir(), `wa_aud_${id}.mp3`);

	try {
		await promises.writeFile(fIn, inputBuffer);

		// Tahap 1: Decode (+ terapkan filter audio jika ada) ke Raw PCM s16le 44.1kHz stereo
		const decodeArgs = ['-y', '-i', fIn, '-map', '0:a:0', '-vn'];
		if (Array.isArray(filterArgs) && filterArgs.length) {
			decodeArgs.push(...filterArgs);
		}
		if (maxSeconds > 0) decodeArgs.push('-t', String(maxSeconds));
		decodeArgs.push(
			'-ac', String(AUDIO_CHANNELS),
			'-ar', String(AUDIO_SAMPLE_RATE),
			'-acodec', 'pcm_s16le',
			'-f', 's16le',
			fPcm
		);
		await runFFmpeg(decodeArgs);

		// Tahap 2: Encode dari Raw PCM -> MP3 bersih (audio/mpeg)
		await runFFmpeg([
			'-y',
			'-f', 's16le',
			'-ar', String(AUDIO_SAMPLE_RATE),
			'-ac', String(AUDIO_CHANNELS),
			'-i', fPcm,
			'-c:a', 'libmp3lame',
			'-b:a', bitrate,
			'-ar', String(AUDIO_SAMPLE_RATE),
			'-ac', String(AUDIO_CHANNELS),
			'-write_xing', '1',
			'-id3v2_version', '3',
			'-avoid_negative_ts', 'make_zero',
			'-f', 'mp3',
			fMp3,
		]);

		const [pcmBuf, mp3Buf] = await Promise.all([promises.readFile(fPcm), promises.readFile(fMp3)]);
		const bytesPerSecond = AUDIO_SAMPLE_RATE * AUDIO_CHANNELS * 2; // s16le = 2 bytes/sample
		if (!pcmBuf.length || mp3Buf.length < 32) {
			throw new Error('Output MP3 kosong atau tidak valid.');
		}

		const seconds = Math.max(1, Math.round(pcmBuf.length / bytesPerSecond));

		return {
			buffer: mp3Buf,
			mimetype: 'audio/mpeg',
			seconds,
		};
	} finally {
		await Promise.all([
			promises.unlink(fIn).catch(() => {}),
			promises.unlink(fPcm).catch(() => {}),
			promises.unlink(fMp3).catch(() => {}),
		]);
	}
}

/**
 * Menyiapkan audio biasa (non-VN / ptt: false) tanpa menurunkan kualitas aslinya:
 * - Jika file asli sudah berupa MP3 valid (<= 48kHz), M4A/MP4 AAC valid, atau OGG Opus valid,
 *   buffer asli dipertahankan 100% bit-for-bit (ZERO re-encode), hanya memperbaiki mimetype
 *   sesuai isi biner sebenarnya dan mengisi `seconds` dari ffprobe agar pasti bisa diputar di WhatsApp.
 * - Jika format tidak kompatibel langsung (WAV, WebM, Vorbis, FLAC, raw ADTS, sample rate > 48kHz,
 *   atau container bermasalah), otomatis dikonversi via pipeline 2-tahap `convertToWhatsAppAudio`.
 *
 * @param {Buffer} inputBuffer
 * @param {{ bitrate?: string }} [options]
 * @returns {Promise<{ buffer: Buffer, mimetype: string, seconds: number, transcoded: boolean }>}
 */
export async function prepareWhatsAppAudio(inputBuffer, options = {}) {
	if (!Buffer.isBuffer(inputBuffer) || !inputBuffer.length) {
		throw new Error('Buffer input audio kosong.');
	}

	const id = randomBytes(8).toString('hex');
	const fProbe = join(tmpdir(), `wa_probe_${id}.in`);

	try {
		await promises.writeFile(fProbe, inputBuffer);
		const info = await runFFprobe(fProbe, [
			'-v', 'error',
			'-select_streams', 'a:0',
			'-show_entries', 'stream=codec_name,sample_rate,channels,duration:format=format_name,duration',
			'-of', 'json',
		]);
		const stream = info?.streams?.[0];
		const fmtNames = String(info?.format?.format_name || '').toLowerCase().split(',');
		const codec = String(stream?.codec_name || '').toLowerCase();
		const sampleRate = Number(stream?.sample_rate) || 0;
		const rawDur = Number(stream?.duration || info?.format?.duration || 0);
		const seconds = Number.isFinite(rawDur) && rawDur > 0 ? Math.max(1, Math.round(rawDur)) : 0;

		if (seconds > 0) {
			// 1. MP3 asli yang valid & sample rate standar (<= 48 kHz) -> passthrough bit-for-bit
			if (codec === 'mp3' && sampleRate > 0 && sampleRate <= 48000) {
				return {
					buffer: inputBuffer,
					mimetype: 'audio/mpeg',
					seconds,
					transcoded: false,
				};
			}

			// 2. AAC dalam container MP4/M4A asli yang valid -> passthrough bit-for-bit
			if (codec === 'aac' && fmtNames.some((n) => n === 'mov' || n === 'mp4' || n === 'm4a' || n === '3gp')) {
				return {
					buffer: inputBuffer,
					mimetype: 'audio/mp4',
					seconds,
					transcoded: false,
				};
			}

			// 3. OGG Opus asli yang valid (header OggS + OpusHead) -> passthrough bit-for-bit
			if (
				codec === 'opus' &&
				fmtNames.includes('ogg') &&
				inputBuffer.length >= 32 &&
				inputBuffer.subarray(0, 4).toString('ascii') === 'OggS' &&
				inputBuffer.includes(Buffer.from('OpusHead'))
			) {
				return {
					buffer: inputBuffer,
					mimetype: 'audio/ogg; codecs=opus',
					seconds,
					transcoded: false,
				};
			}
		}
	} catch {
		// Jika ffprobe gagal atau tidak mengenali container, fallback ke konversi 2-tahap bersih
	} finally {
		await promises.unlink(fProbe).catch(() => {});
	}

	const converted = await convertToWhatsAppAudio(inputBuffer, { bitrate: options.bitrate || '256k' });
	return { ...converted, transcoded: true };
}

// ============================================================================
// WhatsApp Inline Video (Passthrough-First + Auto H.264/AAC Normalization)
// ============================================================================

/**
 * Memastikan video kompatibel dengan pemutar inline WhatsApp Android/iOS (MP4 H.264 yuv420p + AAC + faststart)
 * TANPA menurunkan kualitas video yang sudah kompatibel:
 * - Jika sudah H.264 8-bit (`yuv420p`) + AAC (atau tanpa audio) di container MP4 -> passthrough 100% bit-for-bit.
 * - Jika ukuran > `skipIfLargerThan` (dikirim sebagai dokumen) -> passthrough 100% bit-for-bit.
 * - Jika memakai codec yang ditolak player inline WhatsApp (VP9/vp09, AV1/av01, HEVC/ByteVC1, 10-bit,
 *   atau audio Opus di MP4) -> hanya stream yang tidak kompatibel yang dikonversi (`-c copy` untuk stream yang sudah oke).
 *
 * @param {string} filePath
 * @param {{ skipIfLargerThan?: number, crf?: number, preset?: string, replaceOriginal?: boolean }} [options]
 * @returns {Promise<{ filePath: string, size: number, width: number, height: number, duration: number, vcodec: string, acodec: string, transcoded: boolean, cleanup: () => void }>}
 */
export async function ensureWhatsAppPlayableVideo(filePath, options = {}) {
	if (!filePath || !existsSync(filePath)) {
		throw new Error('File video tidak ditemukan.');
	}

	const skipIfLargerThan = options.skipIfLargerThan ?? DEFAULT_INLINE_VIDEO_LIMIT;
	const crf = Number(options.crf) || 19;
	const preset = options.preset || 'veryfast';
	const replaceOriginal = options.replaceOriginal ?? true;
	const noop = () => {};

	const origStat = fs.statSync(filePath);
	let info = null;
	try {
		info = await runFFprobe(filePath, [
			'-v', 'error',
			'-show_entries', 'stream=codec_type,codec_name,pix_fmt,width,height,profile:format=format_name,duration,size',
			'-of', 'json',
		]);
	} catch {
		return {
			filePath,
			size: origStat.size,
			width: 0,
			height: 0,
			duration: 0,
			vcodec: 'unknown',
			acodec: 'unknown',
			transcoded: false,
			cleanup: noop,
		};
	}

	const streams = Array.isArray(info?.streams) ? info.streams : [];
	const vStream = streams.find((s) => s.codec_type === 'video');
	const aStream = streams.find((s) => s.codec_type === 'audio');
	const fmtNames = String(info?.format?.format_name || '').toLowerCase().split(',');

	const vcodec = String(vStream?.codec_name || '').toLowerCase();
	const pixFmt = String(vStream?.pix_fmt || '').toLowerCase();
	const acodec = String(aStream?.codec_name || '').toLowerCase();
	const width = Number(vStream?.width || 0);
	const height = Number(vStream?.height || 0);
	const duration = Number(info?.format?.duration || 0);

	// File > 64 MB dikirim sebagai dokumen (tidak diputar oleh player inline WA) -> pertahankan 100% asli
	if (skipIfLargerThan > 0 && origStat.size > skipIfLargerThan) {
		return { filePath, size: origStat.size, width, height, duration, vcodec, acodec, transcoded: false, cleanup: noop };
	}

	const isMp4 = fmtNames.some((n) => n === 'mp4' || n === 'mov' || n === 'm4v');
	const isVideoOk = vcodec === 'h264' && (pixFmt === 'yuv420p' || pixFmt === 'yuvj420p');
	const isAudioOk = !aStream || acodec === 'aac';

	// Sudah 100% kompatibel WhatsApp -> passthrough bit-for-bit (ZERO re-encode)
	if (isMp4 && isVideoOk && isAudioOk) {
		return { filePath, size: origStat.size, width, height, duration, vcodec, acodec, transcoded: false, cleanup: noop };
	}

	if (!vStream) {
		return { filePath, size: origStat.size, width, height, duration, vcodec, acodec, transcoded: false, cleanup: noop };
	}

	const parsed = path.parse(filePath);
	const outPath = replaceOriginal
		? join(parsed.dir, `${parsed.name}.wa.mp4`)
		: join(tmpdir(), `wa_vid_${randomBytes(6).toString('hex')}.mp4`);

	const ffArgs = ['-y', '-i', filePath, '-map', '0:v:0'];
	if (aStream) ffArgs.push('-map', '0:a:0?');

	if (isVideoOk) {
		ffArgs.push('-c:v', 'copy');
	} else {
		// Pastikan dimensi genap (wajib untuk libx264 yuv420p)
		ffArgs.push(
			'-c:v', 'libx264',
			'-pix_fmt', 'yuv420p',
			'-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
			'-profile:v', 'high',
			'-level', '4.1',
			'-crf', String(crf),
			'-preset', preset
		);
	}

	if (aStream) {
		if (isAudioOk) {
			ffArgs.push('-c:a', 'copy');
		} else {
			ffArgs.push('-c:a', 'aac', '-b:a', '192k', '-ar', '44100');
		}
	}

	ffArgs.push('-movflags', '+faststart', '-f', 'mp4', outPath);

	try {
		await runFFmpeg(ffArgs, 180000);
		if (!existsSync(outPath) || fs.statSync(outPath).size < 1024) {
			throw new Error('Hasil konversi MP4 H.264 kosong.');
		}

		if (replaceOriginal && outPath !== filePath && existsSync(filePath)) {
			try { fs.unlinkSync(filePath); } catch {}
		}

		const newStat = fs.statSync(outPath);
		return {
			filePath: outPath,
			size: newStat.size,
			width: width ? Math.floor(width / 2) * 2 : 0,
			height: height ? Math.floor(height / 2) * 2 : 0,
			duration,
			vcodec: 'h264',
			acodec: aStream ? 'aac' : '',
			transcoded: true,
			cleanup: () => {
				try { if (existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
			},
		};
	} catch (err) {
		try { if (existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
		console.error('[converter] gagal transcode video ke H.264, fallback file asli:', err?.message || err);
		return { filePath, size: origStat.size, width, height, duration, vcodec, acodec, transcoded: false, cleanup: noop };
	}
}

// ============================================================================
// Legacy / General FFmpeg Helpers (ffmpeg, toPTT, toAudio, toVideo)
// ============================================================================

async function ffmpeg(buffer, args = [], ext = '', ext2 = '') {
	const tmpDir = resolveProjectTmpDir();
	if (!existsSync(tmpDir)) {
		await promises.mkdir(tmpDir, { recursive: true });
	}

	const id = `${Date.now()}_${randomBytes(4).toString('hex')}`;
	const tmp = join(tmpDir, `${id}.${ext || 'in'}`);
	const out = `${tmp}.${ext2 || 'out'}`;

	try {
		await promises.writeFile(tmp, buffer);
		await runFFmpeg(['-y', '-i', tmp, ...args, out]);

		const data = await promises.readFile(out);

		return {
			data,
			filename: out,
			delete() {
				return promises.unlink(out).catch(() => {});
			},
		};
	} finally {
		try {
			await promises.unlink(tmp);
		} catch {}
	}
}

/**
 * Convert Audio/Video to Playable WhatsApp Voice Note (OGG Opus 2-stage PCM pipeline)
 * @param {Buffer} buffer Audio/Video Buffer
 * @param {String} [ext] File Extension (dipertahankan untuk kompatibilitas)
 * @param {{ maxSeconds?: number, bitrate?: string }} [options]
 * @returns {Promise<{data: Buffer, buffer: Buffer, mimetype: String, seconds: Number, waveform: Buffer, filename: String, delete: Function}>}
 */
async function toPTT(buffer, ext, options = {}) {
	const vn = await convertToWhatsAppOpus(buffer, options);
	const tmpDir = resolveProjectTmpDir();
	if (!existsSync(tmpDir)) {
		await promises.mkdir(tmpDir, { recursive: true });
	}
	const out = join(tmpDir, `ptt_${Date.now()}_${randomBytes(4).toString('hex')}.ogg`);
	await promises.writeFile(out, vn.buffer);

	return {
		data: vn.buffer,
		buffer: vn.buffer,
		mimetype: vn.mimetype,
		seconds: vn.seconds,
		waveform: vn.waveform,
		filename: out,
		delete() {
			return promises.unlink(out).catch(() => {});
		},
	};
}

/**
 * Convert Audio to Playable WhatsApp Audio (MP3)
 * @param {Buffer} buffer Audio Buffer
 * @param {String} ext File Extension
 * @returns {Promise<{data: Buffer, filename: String, delete: Function}>}
 */
function toAudio(buffer, ext) {
	return ffmpeg(buffer, ['-vn', '-ar', '44100', '-ac', '2', '-b:a', '192k', '-f', 'mp3'], ext, 'mp3');
}

/**
 * Convert Video/Animation to Playable WhatsApp MP4 Video
 * @param {Buffer} buffer Video Buffer
 * @param {String} ext File Extension
 * @returns {Promise<{data: Buffer, filename: String, delete: Function}>}
 */
function toVideo(buffer, ext) {
	return ffmpeg(
		buffer,
		[
			'-c:v', 'libx264',
			'-pix_fmt', 'yuv420p',
			'-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
			'-c:a', 'aac',
			'-b:a', '128k',
			'-ar', '44100',
			'-crf', '28',
			'-preset', 'veryfast',
			'-movflags', '+faststart',
		],
		ext,
		'mp4'
	);
}

export { toAudio, toPTT, toVideo, ffmpeg };

export default {
	ffmpeg,
	toPTT,
	toAudio,
	toVideo,
	convertToWhatsAppOpus,
	convertSourceToWhatsAppOpus,
	convertToWhatsAppAudio,
	prepareWhatsAppAudio,
	ensureWhatsAppPlayableVideo,
};
