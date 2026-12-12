/**
 * plugins/tools/stikeraudio.js
 * Native WhatsApp Audio Sticker (audioStickerMessage)
 * Kompatibel dengan WhiskeySockets Baileys v7.x (termasuk transisi protococktail)
 *
 * Strategi Video: Full durasi (hingga 60s), default 360p @ 12fps, lanczos + compression_level 6,
 * serta smart auto-fit <= 950 KB yang menjaga q >= 52 agar gambar tetap tajam & tidak hitam di WhatsApp.
 */

import {
    prepareWAMessageMedia,
    downloadMediaMessage,
    downloadContentFromMessage,
    proto
} from 'baileys';
import { spawn } from 'node:child_process';
import { writeFile, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { writeExif } from '../lib/exif.js';

// ==========================================
// KONFIGURASI
// ==========================================
const CONFIG = {
    pendingTtlMs: 5 * 60 * 1000,           // 5 menit
    audioMaxSeconds: 60,                   // Maks 60 detik
    audioSampleRate: 48000,                // 48 kHz
    audioChannels: 1,                      // Mono
    audioBitrate: '32k',                   // 32 kbps (~240 KB untuk 60 detik)
    waveformBars: 64,                      // Standar 64-byte waveform WA
    maxAudioStickerBytes: 950 * 1024,      // Batas aman audio sticker WA (~1 MB)
    maxUrlDownloadBytes: 16 * 1024 * 1024, // Batas unduh URL 16 MB
    urlTimeoutMs: 15_000,                  // Timeout unduh URL 15 detik

    // Setting Visual Stiker Statis
    staticStickerSize: 512,                // 512x512 px untuk gambar statis
    staticQuality: 85,                     // Kualitas WebP statis

    // Setting Visual Stiker Video (Full Duration, 360p, Anti-Pecah)
    videoMaxSeconds: 60,                   // Full durasi hingga 60 detik
    videoDefaultSize: 360,                 // 360x360 px
    videoDefaultFps: 12,                   // 12 fps
    videoDefaultQuality: 70,               // Kualitas tinggi agar tidak pecah
    videoCompressionLevel: 6,              // Effort kompresi maksimal tanpa menurunkan kualitas visual
    maxAnimStickerBytes: 950 * 1024,       // Batas aman render animated WebP WhatsApp Android (~1 MB)

    // Auto-fit pintar: pertahankan FULL durasi & q >= 52
    videoAutoPasses: [
        { size: 360, fps: 12, q: 70, cl: 6 },
        { size: 360, fps: 12, q: 58, cl: 6 },
        { size: 320, fps: 12, q: 56, cl: 6 },
        { size: 280, fps: 11, q: 54, cl: 6 },
        { size: 240, fps: 10, q: 52, cl: 6 }
    ]
};

const pendingAudio = new Map();

// ==========================================
// HELPER PARSE ARGUMEN OPSIONAL
// Contoh: .stikeraudio fps=13 q=72 size=360 cap=0
// ==========================================
function parseVideoOptions(args = []) {
    const custom = {};
    let hasManualOverride = false;

    for (const raw of args) {
        const m = /^(fps|q|quality|size|res|t|max|cap)=(\d+)$/i.exec(raw || '');
        if (!m) continue;
        const key = m[1].toLowerCase();
        const val = Number(m[2]);
        if (!Number.isFinite(val)) continue;

        if (key === 'fps' && val > 0) {
            custom.fps = Math.min(30, Math.max(5, val));
            hasManualOverride = true;
        } else if ((key === 'q' || key === 'quality') && val > 0) {
            custom.q = Math.min(100, Math.max(20, val));
            hasManualOverride = true;
        } else if ((key === 'size' || key === 'res') && val > 0) {
            custom.size = Math.min(512, Math.max(128, val));
            hasManualOverride = true;
        } else if ((key === 't' || key === 'max') && val > 0) {
            custom.maxSeconds = Math.min(60, Math.max(1, val));
        } else if (key === 'cap') {
            custom.maxBytes = val === 0 ? Infinity : Math.max(200, val) * 1024;
        }
    }

    return {
        hasManualOverride,
        size: custom.size ?? CONFIG.videoDefaultSize,
        fps: custom.fps ?? CONFIG.videoDefaultFps,
        q: custom.q ?? CONFIG.videoDefaultQuality,
        maxSeconds: custom.maxSeconds ?? CONFIG.videoMaxSeconds,
        maxBytes: custom.maxBytes ?? CONFIG.maxAnimStickerBytes
    };
}

// ==========================================
// HELPER WATERMARK EXIF STIKER (global.packname & global.author)
// ==========================================
function parseWatermarkOptions(text = '') {
    const defaultPack = (typeof global.packname === 'string' && global.packname.trim()) ? global.packname : 'Elaina-MD';
    const defaultAuthor = (typeof global.author === 'string' && global.author.trim()) ? global.author : 'Elaina Bot';
    const raw = String(text || '').trim();
    if (!raw) {
        return { packName: defaultPack, packPublish: defaultAuthor };
    }

    // Hapus URL audio dan opsi video (fps=, q=, size=, dst.) agar tidak ikut masuk ke watermark
    let cleaned = raw
        .replace(/https?:\/\/\S+/gi, ' ')
        .replace(/\b(?:fps|q|quality|size|res|t|max|cap)=\d+\b/gi, ' ')
        .trim();

    if (!cleaned) {
        return { packName: defaultPack, packPublish: defaultAuthor };
    }

    let packName = defaultPack;
    let packPublish = defaultAuthor;

    const packMatch = cleaned.match(/\b(?:pack|packname)=(?:"([^"]+)"|'([^']+)'|(\S+))/i);
    const authorMatch = cleaned.match(/\b(?:author|wm)=(?:"([^"]+)"|'([^']+)'|(\S+))/i);
    if (packMatch || authorMatch) {
        if (packMatch) packName = (packMatch[1] || packMatch[2] || packMatch[3] || '').trim() || defaultPack;
        if (authorMatch) packPublish = (authorMatch[1] || authorMatch[2] || authorMatch[3] || '').trim() || defaultAuthor;
        return { packName, packPublish };
    }

    // Format standar stiker: "PackName|AuthorName"
    if (cleaned.includes('|')) {
        const [pPart, ...aParts] = cleaned.split('|');
        const pVal = pPart.trim();
        const aVal = aParts.join('|').trim();
        if (pVal) packName = pVal;
        if (aVal) packPublish = aVal;
    }

    return { packName, packPublish };
}

async function applyStickerWatermark(webpBuffer, watermarkOpts = {}) {
    if (!Buffer.isBuffer(webpBuffer) || !isValidWebp(webpBuffer)) {
        return webpBuffer;
    }

    const packName = watermarkOpts.packName ?? global.packname ?? 'Elaina-MD';
    const packPublish = watermarkOpts.packPublish ?? global.author ?? 'Elaina Bot';

    try {
        const stamped = await writeExif(
            { data: webpBuffer, mimetype: 'image/webp' },
            { packName, packPublish }
        );
        if (Buffer.isBuffer(stamped) && isValidWebp(stamped)) {
            return stamped;
        }
    } catch (err) {
        console.warn('[AUDIOSTICKER] Gagal menyematkan watermark EXIF, lanjut tanpa EXIF:', err?.message || err);
    }

    return webpBuffer;
}

// ==========================================
// HELPER FFMPEG & MEDIA CONVERTER
// ==========================================
function runFFmpeg(args) {
    return new Promise((resolve, reject) => {
        const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let stderr = '';
        ff.stderr.on('data', (chunk) => {
            stderr = (stderr + chunk.toString()).slice(-8000);
        });
        ff.on('error', reject);
        ff.on('close', (code) => {
            if (code === 0) return resolve(stderr);
            if (/matches no streams|does not contain any stream/i.test(stderr)) {
                return reject(new Error('Media tidak memiliki trek audio.'));
            }
            reject(new Error(`FFmpeg gagal (${code}): ${stderr.slice(-500)}`));
        });
    });
}

function buildAudioMetaFromPCM(pcmBuf) {
    const totalSamples = Math.floor(pcmBuf.length / 2); // s16le = 2 bytes per sample
    if (totalSamples <= 0) {
        throw new Error('Hasil dekode audio kosong atau tidak valid.');
    }

    const seconds = Math.max(1, Math.round(totalSamples / CONFIG.audioSampleRate));
    const bars = CONFIG.waveformBars;
    const blockSize = Math.max(1, Math.floor(totalSamples / bars));
    const rawBars = new Array(bars).fill(0);

    for (let b = 0; b < bars; b++) {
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

/**
 * Pipeline 2-tahap (Input -> Raw PCM -> OGG Opus) untuk menghindari
 * bug timestamp/priming MP4 yang ditolak decoder WhatsApp Android.
 */
async function convertToWhatsAppOpus(buffer, maxSeconds = CONFIG.audioMaxSeconds) {
    const id = randomBytes(8).toString('hex');
    const fIn = join(tmpdir(), `astk_${id}.in`);
    const fPcm = join(tmpdir(), `astk_${id}.pcm`);
    const fOgg = join(tmpdir(), `astk_${id}.ogg`);

    try {
        await writeFile(fIn, buffer);

        // Tahap 1: Decode bersih ke Raw PCM s16le mono 48kHz
        await runFFmpeg([
            '-y', '-i', fIn,
            '-map', '0:a:0', '-vn', '-t', String(maxSeconds),
            '-ac', String(CONFIG.audioChannels),
            '-ar', String(CONFIG.audioSampleRate),
            '-acodec', 'pcm_s16le',
            '-f', 's16le',
            fPcm
        ]);

        // Tahap 2: Encode PCM -> OGG Opus bersih
        await runFFmpeg([
            '-y',
            '-f', 's16le',
            '-ar', String(CONFIG.audioSampleRate),
            '-ac', String(CONFIG.audioChannels),
            '-i', fPcm,
            '-c:a', 'libopus',
            '-b:a', CONFIG.audioBitrate,
            '-ac', String(CONFIG.audioChannels),
            '-ar', String(CONFIG.audioSampleRate),
            '-avoid_negative_ts', 'make_zero',
            '-f', 'ogg',
            fOgg
        ]);

        const [pcmBuf, oggBuf] = await Promise.all([readFile(fPcm), readFile(fOgg)]);

        if (
            oggBuf.length < 32 ||
            oggBuf.subarray(0, 4).toString('ascii') !== 'OggS' ||
            !oggBuf.includes(Buffer.from('OpusHead'))
        ) {
            throw new Error('Format output OGG Opus tidak valid.');
        }

        const { seconds, waveform } = buildAudioMetaFromPCM(pcmBuf);
        return {
            buffer: oggBuf,
            mimetype: 'audio/ogg; codecs=opus',
            seconds,
            waveform
        };
    } finally {
        await Promise.all([
            unlink(fIn).catch(() => {}),
            unlink(fPcm).catch(() => {}),
            unlink(fOgg).catch(() => {})
        ]);
    }
}

function isValidWebp(buffer) {
    return (
        Buffer.isBuffer(buffer) &&
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
}

function isAnimatedWebp(buffer) {
    return Buffer.isBuffer(buffer) && buffer.includes(Buffer.from('ANIM'));
}

async function toStickerWebp(buffer, isAlreadyWebp) {
    if (isAlreadyWebp && isValidWebp(buffer)) {
        return {
            buffer,
            isAnimated: isAnimatedWebp(buffer),
            width: CONFIG.staticStickerSize,
            height: CONFIG.staticStickerSize
        };
    }

    const id = randomBytes(8).toString('hex');
    const fIn = join(tmpdir(), `astk_${id}.img`);
    const fOut = join(tmpdir(), `astk_${id}.webp`);
    const s = CONFIG.staticStickerSize;

    try {
        await writeFile(fIn, buffer);
        await runFFmpeg([
            '-y', '-i', fIn,
            '-vf', `scale=${s}:${s}:force_original_aspect_ratio=increase:flags=lanczos,crop=${s}:${s},setsar=1`,
            '-c:v', 'libwebp', '-lossless', '0', '-q:v', String(CONFIG.staticQuality),
            '-compression_level', '6',
            '-preset', 'default', '-pix_fmt', 'yuva420p', '-an',
            fOut
        ]);

        const result = await readFile(fOut);
        if (!isValidWebp(result)) throw new Error('Gagal mengonversi gambar ke WebP.');
        return {
            buffer: result,
            isAnimated: false,
            width: s,
            height: s
        };
    } finally {
        await Promise.all([
            unlink(fIn).catch(() => {}),
            unlink(fOut).catch(() => {})
        ]);
    }
}

/**
 * Konversi video ke Animated WebP (Full Durasi, 360p @ 12fps, lanczos, yuv420p).
 * Jika ukuran melebihi batas aman render WhatsApp (~950 KB), otomatis turun halus
 * di resolusi/sedikit kualitas (tetap q >= 52 & full durasi) agar gambar tidak pecah dan tidak hitam.
 */
async function videoToStickerWebp(buffer, opts) {
    const id = randomBytes(8).toString('hex');
    const fIn = join(tmpdir(), `astk_${id}.mp4`);
    const fOut = join(tmpdir(), `astk_${id}.webp`);

    const passes = opts.hasManualOverride
        ? [{ size: opts.size, fps: opts.fps, q: opts.q, cl: CONFIG.videoCompressionLevel }]
        : CONFIG.videoAutoPasses;

    try {
        await writeFile(fIn, buffer);
        let encoder = 'libwebp_anim';
        let result = Buffer.alloc(0);
        let usedPass = passes[0];

        for (const pass of passes) {
            usedPass = pass;

            const buildArgs = (enc) => [
                '-y', '-i', fIn,
                '-t', String(opts.maxSeconds),
                '-an',
                '-vf', `fps=${pass.fps},scale=${pass.size}:${pass.size}:force_original_aspect_ratio=increase:flags=lanczos,crop=${pass.size}:${pass.size},setsar=1`,
                '-c:v', enc,
                '-lossless', '0',
                '-q:v', String(pass.q),
                '-compression_level', String(pass.cl),
                '-loop', '0',
                '-preset', 'default',
                '-pix_fmt', 'yuv420p',
                fOut
            ];

            try {
                await runFFmpeg(buildArgs(encoder));
            } catch (err) {
                if (encoder === 'libwebp_anim' && /Unknown encoder/i.test(err.message)) {
                    encoder = 'libwebp';
                    await runFFmpeg(buildArgs(encoder));
                } else {
                    throw err;
                }
            }

            result = await readFile(fOut);
            if (isValidWebp(result) && result.length <= opts.maxBytes) {
                break;
            }
        }

        if (!isValidWebp(result)) {
            throw new Error('Gagal mengonversi video ke stiker WebP.');
        }

        return {
            buffer: result,
            isAnimated: isAnimatedWebp(result) || true,
            width: usedPass.size,
            height: usedPass.size
        };
    } finally {
        await Promise.all([
            unlink(fIn).catch(() => {}),
            unlink(fOut).catch(() => {})
        ]);
    }
}

// ==========================================
// HELPER DETEKSI & DOWNLOAD MEDIA (Baileys v7)
// ==========================================
function unwrapMessage(msg) {
    let cur = msg;
    while (cur && typeof cur === 'object') {
        const next =
            cur.ephemeralMessage?.message ||
            cur.viewOnceMessage?.message ||
            cur.viewOnceMessageV2?.message ||
            cur.viewOnceMessageV2Extension?.message ||
            cur.documentWithCaptionMessage?.message ||
            cur.editedMessage?.message;
        if (!next) break;
        cur = next;
    }
    return cur;
}

const MEDIA_TYPE_MAP = {
    audioMessage: 'audio',
    videoMessage: 'video',
    imageMessage: 'image',
    stickerMessage: 'sticker',
    documentMessage: 'document'
};

function extractRawMediaNode(target) {
    if (!target || typeof target !== 'object') return null;

    const candidates = [
        unwrapMessage(target.fakeObj?.message),
        unwrapMessage(target.vM?.message),
        unwrapMessage(target.message)
    ];

    for (const msg of candidates) {
        if (!msg) continue;
        for (const key of Object.keys(MEDIA_TYPE_MAP)) {
            if (msg[key]) {
                return {
                    key: target.fakeObj?.key || target.vM?.key || target.key,
                    mediaKeyName: key,
                    mediaType: MEDIA_TYPE_MAP[key],
                    mediaNode: msg[key]
                };
            }
        }
    }

    // Fallback khusus serializer simple.js (m.quoted.mtype + m.quoted.msg)
    if (target.mtype && MEDIA_TYPE_MAP[target.mtype] && target.msg && typeof target.msg === 'object') {
        return {
            key: target.fakeObj?.key || target.key,
            mediaKeyName: target.mtype,
            mediaType: MEDIA_TYPE_MAP[target.mtype],
            mediaNode: target.msg
        };
    }

    return null;
}

function detectMedia(target) {
    const extracted = extractRawMediaNode(target);
    const mediaNode = extracted?.mediaNode;
    const keyName = extracted?.mediaKeyName || target?.mtype || '';
    const mime =
        mediaNode?.mimetype ||
        target?.mime ||
        target?.mimetype ||
        '';

    return {
        mime,
        isAudio: /audio/i.test(mime) || keyName === 'audioMessage',
        isVideo: /video/i.test(mime) || keyName === 'videoMessage',
        isImage: (/image/i.test(mime) && !/webp/i.test(mime)) || keyName === 'imageMessage',
        isSticker: /sticker|webp/i.test(mime) || keyName === 'stickerMessage'
    };
}

async function downloadMediaBuffer(target, conn) {
    const extracted = extractRawMediaNode(target);

    if (extracted?.mediaNode) {
        try {
            const buf = await downloadMediaMessage(
                {
                    key: extracted.key || { remoteJid: target?.chat || '', id: target?.id || '', fromMe: false },
                    message: { [extracted.mediaKeyName]: extracted.mediaNode }
                },
                'buffer',
                {},
                { logger: conn?.logger || console, reuploadRequest: conn?.updateMediaMessage }
            );
            if (buf?.length) return buf;
        } catch {
            // Lanjut ke fallback stream langsung
        }

        try {
            const stream = await downloadContentFromMessage(extracted.mediaNode, extracted.mediaType);
            const chunks = [];
            for await (const chunk of stream) chunks.push(chunk);
            const buf = Buffer.concat(chunks);
            if (buf.length) return buf;
        } catch {
            // Lanjut ke fallback target.download()
        }
    }

    if (typeof target?.download === 'function') {
        const buf = await target.download();
        if (buf?.length) return buf;
    }

    throw new Error('Media tidak dapat diunduh.');
}

// ==========================================
// HELPER FETCH URL AMAN (Anti-SSRF & Anti-OOM)
// ==========================================
function isPrivateOrReservedIP(ip) {
    if (!ip) return true;
    let normalized = ip.toLowerCase();
    if (normalized.startsWith('::ffff:')) {
        normalized = normalized.slice(7);
    }

    const ver = isIP(normalized);
    if (ver === 4) {
        const [a, b] = normalized.split('.').map(Number);
        return (
            a === 0 ||
            a === 10 ||
            a === 127 ||
            (a === 100 && b >= 64 && b <= 127) || // CGNAT / Mesh VPN
            (a === 169 && b === 254) ||           // Link-local / Metadata cloud
            (a === 172 && b >= 16 && b <= 31) ||
            (a === 192 && b === 168) ||
            a >= 224                              // Multicast / Reserved
        );
    }

    if (ver === 6) {
        return (
            normalized === '::' ||
            normalized === '::1' ||
            normalized.startsWith('fc') ||
            normalized.startsWith('fd') ||
            normalized.startsWith('fe8') ||
            normalized.startsWith('fe9') ||
            normalized.startsWith('fea') ||
            normalized.startsWith('feb')
        );
    }

    return true;
}

async function assertSafePublicUrl(rawUrl) {
    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch {
        throw new Error('URL audio tidak valid.');
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('URL harus menggunakan protokol http atau https.');
    }

    const host = parsed.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host)) {
        if (isPrivateOrReservedIP(host)) {
            throw new Error('URL menuju alamat jaringan privat tidak diizinkan.');
        }
        return parsed.href;
    }

    const records = await lookup(host, { all: true }).catch(() => []);
    if (!records.length || records.some((r) => isPrivateOrReservedIP(r.address))) {
        throw new Error('Host URL tidak valid atau mengarah ke jaringan privat.');
    }

    return parsed.href;
}

async function fetchAudioFromUrl(rawUrl) {
    let currentUrl = await assertSafePublicUrl(rawUrl);
    let res;

    for (let hop = 0; hop <= 3; hop++) {
        res = await fetch(currentUrl, {
            redirect: 'manual',
            signal: AbortSignal.timeout(CONFIG.urlTimeoutMs)
        });

        if (res.status >= 300 && res.status < 400) {
            const loc = res.headers.get('location');
            if (!loc || hop === 3) throw new Error('Terlalu banyak redirect pada URL audio.');
            currentUrl = await assertSafePublicUrl(new URL(loc, currentUrl).href);
            continue;
        }
        break;
    }

    if (!res?.ok) {
        throw new Error(`Gagal mengunduh audio dari URL (HTTP ${res?.status || 'ERR'}).`);
    }

    const declaredLen = Number(res.headers.get('content-length') || 0);
    if (declaredLen > CONFIG.maxUrlDownloadBytes) {
        throw new Error('Ukuran file di URL melebihi batas maksimal 16 MB.');
    }

    if (!res.body) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > CONFIG.maxUrlDownloadBytes) {
            throw new Error('Ukuran file di URL melebihi batas maksimal 16 MB.');
        }
        return buf;
    }

    const chunks = [];
    let total = 0;
    for await (const chunk of res.body) {
        total += chunk.length;
        if (total > CONFIG.maxUrlDownloadBytes) {
            throw new Error('Ukuran file di URL melebihi batas maksimal 16 MB.');
        }
        chunks.push(chunk);
    }

    const buf = Buffer.concat(chunks, total);
    if (!buf.length) throw new Error('File audio dari URL kosong.');
    return buf;
}

// ==========================================
// PROTOBUF PATCH IDEMPOTEN & PENGIRIM STIKER
// ==========================================
function ensureAudioStickerProtoPatch() {
    const Msg = proto.Message;
    const Sticker = proto.Message.StickerMessage;

    const hasNativeAudioSticker =
        Object.prototype.hasOwnProperty.call(Msg.prototype, 'audioStickerMessage');

    if (!hasNativeAudioSticker && !Msg.encode.__patchedAudioSticker) {
        const origEncode = Msg.encode;
        const patchedEncode = function (message, writer) {
            writer = origEncode.call(this, message, writer);
            if (message?.audioStickerMessage != null) {
                Msg.FutureProofMessage.encode(
                    message.audioStickerMessage,
                    writer.uint32(1074).fork()
                ).ldelim();
            }
            return writer;
        };
        patchedEncode.__patchedAudioSticker = true;
        Msg.encode = patchedEncode;
    }

    const hasNativeStickerAudio =
        Object.prototype.hasOwnProperty.call(Sticker.prototype, 'audioMessage');

    if (!hasNativeStickerAudio && !Sticker.encode.__patchedStickerAudio) {
        const origStickerEncode = Sticker.encode;
        const patchedStickerEncode = function (message, writer) {
            writer = origStickerEncode.call(this, message, writer);
            if (message?.audioMessage != null) {
                Msg.AudioMessage.encode(
                    message.audioMessage,
                    writer.uint32(210).fork()
                ).ldelim();
            }
            return writer;
        };
        patchedStickerEncode.__patchedStickerAudio = true;
        Sticker.encode = patchedStickerEncode;
    }
}

async function sendAudioSticker(conn, chat, audioData, stickerData, watermarkOpts = {}) {
    ensureAudioStickerProtoPatch();

    if (audioData.buffer.length > CONFIG.maxAudioStickerBytes) {
        throw new Error('Ukuran audio hasil konversi terlalu besar untuk stiker (maks ~950 KB).');
    }

    const watermarkedSticker = await applyStickerWatermark(stickerData.buffer, watermarkOpts);
    const uploadOpts = { upload: conn.waUploadToServer, logger: conn.logger };

    const [audioMedia, stickerMedia] = await Promise.all([
        prepareWAMessageMedia(
            {
                audio: audioData.buffer,
                mimetype: audioData.mimetype,
                ptt: false
            },
            uploadOpts
        ),
        prepareWAMessageMedia(
            {
                sticker: watermarkedSticker,
                isAnimated: Boolean(stickerData.isAnimated)
            },
            uploadOpts
        )
    ]);

    if (!stickerMedia?.stickerMessage || !audioMedia?.audioMessage) {
        throw new Error('Gagal menyiapkan media stiker atau audio.');
    }

    audioMedia.audioMessage.ptt = false;
    audioMedia.audioMessage.seconds = audioData.seconds;
    audioMedia.audioMessage.waveform = audioData.waveform;

    stickerMedia.stickerMessage.mimetype = 'image/webp';
    stickerMedia.stickerMessage.width = stickerData.width || CONFIG.staticStickerSize;
    stickerMedia.stickerMessage.height = stickerData.height || CONFIG.staticStickerSize;
    stickerMedia.stickerMessage.isAnimated = Boolean(stickerData.isAnimated);
    stickerMedia.stickerMessage.audioMessage = audioMedia.audioMessage;

    const outer = {
        __proto__: stickerMedia,
        audioStickerMessage: { message: stickerMedia },
        messageContextInfo: { messageSecret: randomBytes(32) }
    };

    return conn.relayMessage(chat, outer, {});
}

// ==========================================
// STATE MANAGEMENT PENDING AUDIO (2-STEP)
// ==========================================
function setPendingAudio(senderKey, audioData) {
    const prev = pendingAudio.get(senderKey);
    if (prev?.timer) clearTimeout(prev.timer);

    const timer = setTimeout(() => {
        pendingAudio.delete(senderKey);
    }, CONFIG.pendingTtlMs);
    timer.unref?.();

    pendingAudio.set(senderKey, {
        ...audioData,
        expiresAt: Date.now() + CONFIG.pendingTtlMs,
        timer
    });
}

function takePendingAudio(senderKey) {
    const stored = pendingAudio.get(senderKey);
    if (!stored) return null;
    if (Date.now() > stored.expiresAt) {
        clearTimeout(stored.timer);
        pendingAudio.delete(senderKey);
        return null;
    }
    return stored;
}

function clearPendingAudio(senderKey) {
    const stored = pendingAudio.get(senderKey);
    if (stored?.timer) clearTimeout(stored.timer);
    pendingAudio.delete(senderKey);
}

// ==========================================
// HANDLER UTAMA
// ==========================================
let handler = async (m, { conn, text, args, usedPrefix, command }) => {
    const p = usedPrefix || '.';
    const q = m.quoted;
    const senderKey = m.sender || m.key?.participant || m.chat;
    const selfMedia = detectMedia(m);
    const quotedMedia = q
        ? detectMedia(q)
        : { isAudio: false, isVideo: false, isImage: false, isSticker: false };
    const audioUrlArg = args.find((a) => /^https?:\/\//i.test(a || ''))?.trim() || null;
    const watermarkOpts = parseWatermarkOptions(text || args.join(' '));

    if (
        !q &&
        !selfMedia.isImage &&
        !selfMedia.isSticker &&
        !selfMedia.isVideo &&
        !selfMedia.isAudio
    ) {
        const helpText = [
            '🔊 *Native Audio Sticker*',
            'Buat stiker WhatsApp yang langsung mengeluarkan suara!',
            '',
            '*Cara 1 Langkah (Langsung Jadi):*',
            `• Kirim atau reply *Video* dengan *${p + command}* (stiker gerak + suara!)`,
            `• Custom video (opsional): *${p + command} fps=13 q=72 size=360*`,
            `• Custom watermark (opsional): *${p + command} NamaPack|Author* (default mengikuti watermark bot)`,
            `• Kirim *Gambar* dengan caption *${p + command}* sambil *reply Audio/VN/Video*`,
            `• Atau reply/kirim *Gambar/Stiker* dengan *${p + command} https://link-audio.mp3*`,
            '',
            '*Cara 2 Langkah (Pakai Stiker yang Ada):*',
            `1️⃣ Reply Audio/VN dengan *${p + command}*`,
            `2️⃣ Reply Stiker/Gambar dengan *${p + command}* (berlaku 5 menit)`
        ].join('\n');

        if (typeof conn.sendNativeButton === 'function') {
            return conn.sendNativeButton(m.chat, {
                title: '🔊 Native Audio Sticker',
                text: helpText,
                buttons: [
                    { type: 'reply', text: '🔊 Info Audio Sticker', id: `${p + command}` }
                ]
            }, m);
        }
        return m.reply(helpText);
    }

    const react = (emoji) =>
        conn.sendMessage(m.chat, { react: { text: emoji, key: m.key } }).catch(() => {});

    try {
        // 1-Step A: Kirim Gambar/Stiker dengan caption sambil reply Audio/VN/Video
        if ((selfMedia.isImage || selfMedia.isSticker) && q && (quotedMedia.isAudio || quotedMedia.isVideo)) {
            await react('⏳');
            const [audioRaw, imgRaw] = await Promise.all([
                downloadMediaBuffer(q, conn),
                downloadMediaBuffer(m, conn)
            ]);
            const [audioData, stickerData] = await Promise.all([
                convertToWhatsAppOpus(audioRaw),
                toStickerWebp(imgRaw, selfMedia.isSticker)
            ]);
            await sendAudioSticker(conn, m.chat, audioData, stickerData, watermarkOpts);
            await react('✅');
            return;
        }

        // 1-Step B: Reply atau kirim Gambar/Stiker dengan URL audio
        if (
            audioUrlArg &&
            ((q && (quotedMedia.isImage || quotedMedia.isSticker)) ||
                (selfMedia.isImage || selfMedia.isSticker))
        ) {
            await react('⏳');
            const imgTarget = selfMedia.isImage || selfMedia.isSticker ? m : q;
            const isTargetSticker = selfMedia.isImage || selfMedia.isSticker
                ? selfMedia.isSticker
                : quotedMedia.isSticker;

            const [audioRaw, imgRaw] = await Promise.all([
                fetchAudioFromUrl(audioUrlArg),
                downloadMediaBuffer(imgTarget, conn)
            ]);
            const [audioData, stickerData] = await Promise.all([
                convertToWhatsAppOpus(audioRaw),
                toStickerWebp(imgRaw, isTargetSticker)
            ]);
            await sendAudioSticker(conn, m.chat, audioData, stickerData, watermarkOpts);
            await react('✅');
            return;
        }

        // 1-Step C: Langsung dari Video (360p @ 12fps, Full Durasi, Smart Auto-Fit Anti-Pecah)
        if ((selfMedia.isVideo && !q) || (quotedMedia.isVideo && !selfMedia.isImage && !selfMedia.isSticker)) {
            await react('🎬');
            const videoTarget = selfMedia.isVideo && !q ? m : q;
            const videoOpts = parseVideoOptions(args);
            const videoBuf = await downloadMediaBuffer(videoTarget, conn);

            const [audioData, stickerData] = await Promise.all([
                convertToWhatsAppOpus(videoBuf, videoOpts.maxSeconds),
                videoToStickerWebp(videoBuf, videoOpts)
            ]);

            await sendAudioSticker(conn, m.chat, audioData, stickerData, watermarkOpts);
            await react('✅');
            return;
        }

        // 2-Step (Step 1): Simpan Audio/VN sementara
        if (quotedMedia.isAudio || selfMedia.isAudio) {
            await react('🎵');
            const audioTarget = quotedMedia.isAudio ? q : m;
            const audioRaw = await downloadMediaBuffer(audioTarget, conn);
            const audioData = await convertToWhatsAppOpus(audioRaw);

            if (audioData.buffer.length > CONFIG.maxAudioStickerBytes) {
                await react('❌');
                return m.reply('❌ Audio hasil konversi terlalu besar untuk stiker (maks ~950 KB).');
            }

            setPendingAudio(senderKey, audioData);
            await react('✅');
            return m.reply(
                `✅ *Audio berhasil disimpan sementara!* (${audioData.seconds} detik)\n\n` +
                `Sekarang (Step 2), reply *Stiker* atau *Gambar* dengan perintah *${p + command}* (berlaku 5 menit).`
            );
        }

        // 2-Step (Step 2): Gabungkan Audio tersimpan dengan Stiker/Gambar
        if (quotedMedia.isImage || quotedMedia.isSticker || selfMedia.isImage || selfMedia.isSticker) {
            const stored = takePendingAudio(senderKey);
            if (!stored) {
                return m.reply(
                    `❌ Kamu belum menyimpan audio (atau sudah kedaluwarsa)!\n\n` +
                    `*Step 1:* Reply Voice Note / Audio dengan *${p + command}* dulu.`
                );
            }

            await react('⏳');
            const imgTarget = selfMedia.isImage || selfMedia.isSticker ? m : q;
            const isTargetSticker = selfMedia.isImage || selfMedia.isSticker
                ? selfMedia.isSticker
                : quotedMedia.isSticker;

            const imgRaw = await downloadMediaBuffer(imgTarget, conn);
            const stickerData = await toStickerWebp(imgRaw, isTargetSticker);
            await sendAudioSticker(conn, m.chat, stored, stickerData, watermarkOpts);

            clearPendingAudio(senderKey);
            await react('✅');
            return;
        }

        return m.reply(
            `❌ Media tidak dikenali.\nReply Voice Note/Audio/Video atau Gambar/Stiker dengan *${p + command}*.`
        );
    } catch (e) {
        console.error('[AUDIOSTICKER ERROR]', e);
        await react('❌');
        return m.reply(`❌ Gagal: ${e?.message || e}`);
    }
};

handler.help = ['stikeraudio', 'asticker', 'audiosticker'];
handler.tags = ['tools'];
handler.command = /^(stikeraudio|stickeraudio|soundsticker|stikersuara|asticker|audiosticker)$/i;

export default handler;
