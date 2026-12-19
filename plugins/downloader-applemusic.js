// [NOTE] Plugin ini menggunakan API pihak ketiga (api.siputzx.my.id, velyn.biz.id).
// Jika endpoint error/offline/limit, perbarui ke scraper lokal atau ganti endpoint alternatif.
import { convertSourceToWhatsAppOpus } from '../lib/converter.js';
const handler = async (m, { conn, args, usedPrefix, command }) => {
    if (!args[0]) return m.reply(`Contoh:\n${usedPrefix + command} jakarta hari ini, 2`);

    let [query, jumlah] = args.join(' ').split(',');
    query = query?.trim();
    jumlah = parseInt(jumlah) || 1;

    if (!query) return m.reply(`Kamu belum kasih kata kunci.\nContoh:\n${usedPrefix + command} jakarta hari ini, 2`);

    try {
        let res = await fetch(`https://api.siputzx.my.id/api/s/applemusic?query=${encodeURIComponent(query)}&region=id`, { signal: AbortSignal.timeout(15000) });
        let json = await res.json();

        if (!json.status || !json.data?.result?.length) return m.reply('Tidak ditemukan.');

        let result = json.data.result.slice(0, jumlah);

        for (let item of result) {
            let link = item.link;
            if (!link) continue;

            let down = await fetch(`https://www.velyn.biz.id/api/downloader/applemusic?url=${encodeURIComponent(link)}`, { signal: AbortSignal.timeout(15000) });
            let downJson = await down.json();

            if (downJson?.status && downJson.data?.download_url) {
                let data = downJson.data;
                let caption = [
                    '╭─ •  *🍎 APPLE MUSIC*',
                    `│ ◦ *Title:* ${data.name}`,
                    `│ ◦ *Artist:* ${data.artist}`,
                    `│ ◦ *Album:* ${data.albumname}`,
                    `│ ◦ *Duration:* ${data.duration}`,
                    `│ ◦ *Link:* ${data.url}`,
                    '╰──── •'
                ].join('\n');

                let thumb = data.thumb || item.image;
                if (thumb) {
                    try {
                        await conn.sendMessage(m.chat, {
                            image: { url: thumb },
                            caption
                        }, { quoted: m });
                    } catch (imgErr) {
                        console.error('[applemusic] gagal kirim gambar, fallback ke teks:', imgErr);
                        await conn.sendMessage(m.chat, { text: caption }, { quoted: m });
                    }
                } else {
                    await conn.sendMessage(m.chat, { text: caption }, { quoted: m });
                }

                const vn = await convertSourceToWhatsAppOpus(data.download_url);
                await conn.sendMessage(m.chat, {
                    audio: vn.buffer,
                    mimetype: vn.mimetype,
                    ptt: true,
                    seconds: vn.seconds,
                    waveform: vn.waveform
                }, { quoted: m });
            } else {
                let teks = [
                    '╭─ •  *🍎 APPLE MUSIC*',
                    `│ ◦ *Title:* ${item.title}`,
                    `│ ◦ *Artist:* ${item.artist}`,
                    `│ ◦ *Link:* ${item.link}`,
                    '╰──── •'
                ].join('\n');
                if (item.image) {
                    try {
                        await conn.sendMessage(m.chat, {
                            image: { url: item.image },
                            caption: teks
                        }, { quoted: m });
                    } catch {
                        await m.reply(teks);
                    }
                } else {
                    await m.reply(teks);
                }
            }
        }
    } catch (e) {
        console.error(e);
        m.reply('Terjadi kesalahan saat mengambil data.');
    }
};

handler.help = ['applemusic <query>, <jumlah>'];
handler.tags = ['downloader'];
handler.command = /^applemusic$/i;

export default handler;
