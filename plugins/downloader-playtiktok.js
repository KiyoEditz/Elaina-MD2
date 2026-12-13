const handler = async (m, { conn, args, usedPrefix, command }) => {
    if (!args[0]) return m.reply(`Masukkan query!\nContoh:\n${usedPrefix + command} haikyuu edit`);

    let query = args.join(' ');
    try {
        let res = await fetch(`https://apizell.web.id/download/tiktokplay?q=${encodeURIComponent(query)}`);
        let json = await res.json();

        if (!json.status || !json.data || !json.data.length) return m.reply('Video TikTok tidak ditemukan.');

        let vid = json.data[0];
        let caption = [
            '╭─ •  *🎵 TIKTOK PLAY*',
            `│ ◦ *Title:* ${vid.title}`,
            `│ ◦ *Author:* ${vid.author}`,
            `│ ◦ *Views:* ${vid.views?.toLocaleString?.() || vid.views}`,
            `│ ◦ *Description:* ${vid.desc || '-'}`,
            `│ ◦ *Link:* ${vid.url}`,
            '╰──── •'
        ].join('\n');

        await conn.sendMessage(m.chat, {
            video: { url: vid.url },
            caption
        }, { quoted: m });
    } catch (e) {
        console.error(e);
        m.reply('Terjadi kesalahan saat mengambil data TikTok.');
    }
};

handler.help = ['playtiktok <query>'];
handler.tags = ['downloader'];
handler.command = /^playtiktok$/i;

export default handler;
