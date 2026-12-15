import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import fs from 'fs';
import path from 'path';

const fontPath = path.resolve('src/font/Zahraaa.ttf');
const inputPath = path.resolve('src/kertas/magernulis1.jpg');

// Registrasi font sekali saat plugin dimuat
let fontFamily = 'serif';
if (fs.existsSync(fontPath)) {
    try {
        if (GlobalFonts.registerFromPath(fontPath, 'Zahraaa')) {
            fontFamily = 'Zahraaa';
        }
    } catch (err) {
        console.error('[nulis] Gagal memuat font Zahraaa.ttf:', err);
    }
}

// Konfigurasi posisi teks untuk template magernulis1.jpg (1024x784)
// Ubah angka di bawah jika posisi teks terasa sedikit naik/turun
const TEMPLATE_CONFIG = {
    width: 1024,
    height: 784,
    inkColor: '#1e222d',
    day: { x: 806, y: 78, size: 22 },
    date: { x: 806, y: 102, size: 20 },
    body: {
        x: 344,
        y: 142,
        size: 24,
        maxWidth: 575,
        lineHeight: 24.5,
        maxLines: 25,
    },
};

let cachedTemplate = null;

/**
 * Memecah teks berdasarkan newline (\n) dan batas lebar kertas
 */
function wrapText(ctx, text, maxWidth) {
    const lines = [];
    const paragraphs = String(text).replace(/\r\n/g, '\n').split('\n');

    for (const paragraph of paragraphs) {
        if (paragraph.trim() === '') {
            lines.push('');
            continue;
        }

        const words = paragraph.split(' ');
        let currentLine = '';

        for (const word of words) {
            const testLine = currentLine ? `${currentLine} ${word}` : word;
            if (ctx.measureText(testLine).width <= maxWidth) {
                currentLine = testLine;
            } else {
                if (currentLine) {
                    lines.push(currentLine);
                    currentLine = '';
                }

                // Pecah per karakter jika satu kata lebih lebar dari kertas
                if (ctx.measureText(word).width > maxWidth) {
                    let chunk = '';
                    for (const char of word) {
                        if (ctx.measureText(chunk + char).width > maxWidth && chunk) {
                            lines.push(chunk);
                            chunk = char;
                        } else {
                            chunk += char;
                        }
                    }
                    currentLine = chunk;
                } else {
                    currentLine = word;
                }
            }
        }
        if (currentLine) lines.push(currentLine);
    }

    return lines;
}

/**
 * Fallback lokal: menggambar kertas buku tulis bergaris secara native
 * jika file src/kertas/magernulis1.jpg tidak ditemukan
 */
function drawFallbackPaper(ctx, width, height, hari, tgl) {
    // Warna dasar kertas
    ctx.fillStyle = '#fdfbf7';
    ctx.fillRect(0, 0, width, height);

    // Bayangan lipatan kiri
    const grad = ctx.createLinearGradient(0, 0, 35, 0);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.12)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 35, height);

    // Garis header ganda
    ctx.strokeStyle = '#6b9bd2';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, 130);
    ctx.lineTo(width, 130);
    ctx.moveTo(0, 135);
    ctx.lineTo(width, 135);
    ctx.stroke();

    // Garis horizontal baris tulis
    ctx.strokeStyle = '#a8c6e8';
    ctx.lineWidth = 1;
    const startY = 172;
    const lineHeight = 32;
    for (let y = startY; y <= height - 45; y += lineHeight) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
    }

    // Garis margin merah vertikal
    ctx.strokeStyle = '#e58a8a';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(105, 0);
    ctx.lineTo(105, height);
    ctx.stroke();

    // Tulis Hari & Tanggal di pojok kanan atas
    ctx.fillStyle = '#1e222d';
    ctx.font = `24px "${fontFamily}"`;
    ctx.fillText(`Hari : ${hari}`, width - 250, 72);
    ctx.fillText(`Tgl  : ${tgl}`, width - 250, 106);

    return {
        x: 120,
        y: startY - 6,
        maxWidth: width - 160,
        lineHeight,
        maxLines: Math.floor((height - 45 - startY) / lineHeight) + 1,
        fontSize: 26,
    };
}

let handler = async (m, { conn, text, args, usedPrefix, command }) => {
    const teks = (text || (m.quoted && m.quoted.text) || args.join(' ')).trim();
    if (!teks) {
        throw `Masukkan teks yang ingin ditulis di buku!\n\nContoh:\n*${usedPrefix + command} Tugas Matematika Bab 3...*`;
    }

    try {
        await m.reply('Sedang menulis di kertas...');

        const now = new Date();
        const tgl = now.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta' });
        const hari = now.toLocaleDateString('id-ID', {
            weekday: 'long',
            timeZone: 'Asia/Jakarta',
        });

        let canvas, ctx, layout;

        if (fs.existsSync(inputPath)) {
            if (!cachedTemplate) {
                cachedTemplate = await loadImage(inputPath);
            }

            const { width, height, inkColor, day, date, body } = TEMPLATE_CONFIG;
            canvas = createCanvas(width, height);
            ctx = canvas.getContext('2d');
            ctx.drawImage(cachedTemplate, 0, 0, width, height);

            ctx.fillStyle = inkColor;
            ctx.textBaseline = 'alphabetic';

            // Hari & Tanggal
            ctx.font = `${day.size}px "${fontFamily}"`;
            ctx.fillText(hari, day.x, day.y);

            ctx.font = `${date.size}px "${fontFamily}"`;
            ctx.fillText(tgl, date.x, date.y);

            layout = {
                x: body.x,
                y: body.y,
                maxWidth: body.maxWidth,
                lineHeight: body.lineHeight,
                maxLines: body.maxLines,
                fontSize: body.size,
            };
        } else {
            // Jika magernulis1.jpg tidak ada, buat kertas buku otomatis
            canvas = createCanvas(800, 1100);
            ctx = canvas.getContext('2d');
            ctx.textBaseline = 'alphabetic';
            layout = drawFallbackPaper(ctx, 800, 1100, hari, tgl);
        }

        // Tulis isi teks
        ctx.fillStyle = TEMPLATE_CONFIG.inkColor;
        ctx.font = `${layout.fontSize}px "${fontFamily}"`;

        const lines = wrapText(ctx, teks, layout.maxWidth);
        const totalLines = Math.min(lines.length, layout.maxLines);

        for (let i = 0; i < totalLines; i++) {
            ctx.fillText(lines[i], layout.x, layout.y + i * layout.lineHeight);
        }

        const buffer = await canvas.encode('jpeg', 90);
        const extraNote =
            lines.length > layout.maxLines
                ? `\n_(Teks terlalu panjang, terpotong di baris ke-${layout.maxLines})_`
                : '';

        await conn.sendFile(
            m.chat,
            buffer,
            'nulis.jpg',
            `✨ *Hasil Nulis di Buku:*\nHati-hati ketahuan guru :v${extraNote}`,
            m
        );
    } catch (e) {
        console.error('[nulis] Error:', e);
        const errMsg = e?.message || (typeof e === 'string' ? e : JSON.stringify(e));
        await m.reply(`Gagal menulis: ${errMsg}`);
    }
};

handler.help = ['nulis <teks>'];
handler.tags = ['tools'];
handler.command = /^nulis$/i;

export default handler;
