// [NOTE] Plugin ini menggunakan API pihak ketiga (raw.githubusercontent.com).
// Jika endpoint error/offline/limit, perbarui ke dataset lokal atau ganti endpoint alternatif.
let timeout = 120000
let poin = 600
let handler = async (m, { conn, command, usedPrefix }) => {
    conn.game = conn.game ? conn.game : {}
    let id = 'tebaklagu-' + m.chat
    if (id in conn.game) return conn.reply(m.chat, 'Masih ada soal belum terjawab di chat ini', conn.game[id][0])
    let ress = await fetch('https://raw.githubusercontent.com/qisyana/scrape/main/tebaklagu.json', { signal: AbortSignal.timeout(15000) })
        let data = await ress.json()
        let json = data[Math.floor(Math.random() * data.length)]
    let caption = `
Artist: ${json.artis}

🕑Timeout ${(timeout / 1000).toFixed(2)} detik

💥Bonus: *${poin} XP*
Ketik *${usedPrefix}hlagu* untuk bantuan
`.trim()
    conn.game[id] = [
        await m.reply(caption),
        json, poin,
        setTimeout(() => {
            if (conn.game[id]) conn.reply(m.chat, `Waktu habis!\nJawabannya adalah *${json.judul}*`, conn.game[id][0])
            delete conn.game[id]
        }, timeout)
    ]
    await conn.sendFile(m.chat, json.lagu, 'tebaklagu.mp3', '', conn.game[id][0])
}
handler.help = ['tebaklagu']
handler.tags = ['game']
handler.command = /^tebaklagu$/i

handler.limit = true
handler.game = true

export default handler;