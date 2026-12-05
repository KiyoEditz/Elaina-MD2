

import similarity from 'similarity';
const threshold = 0.72
let handler = m => m
handler.before = async function (m) {
    let id = m.chat
    if (!m.quoted || !m.quoted.fromMe || !m.quoted.isBaileys || !/Ketik.*tbhint/i.test(m.quoted.text)) return !0
    this.tebakbendera = this.tebakbendera ? this.tebakbendera : {}
    if (!(id in this.tebakbendera)) return m.reply('Soal itu telah berakhir')
    if (m.quoted.id == this.tebakbendera[id][0].id) {
        let json = JSON.parse(JSON.stringify(this.tebakbendera[id][1]))
        // m.reply(JSON.stringify(json, null, '\t'))
        if (m.text.toLowerCase() == json.name.toLowerCase().trim()) {
            global.db.data.users[m.sender].exp += this.tebakbendera[id][2]
            global.db.data.users[m.sender].limit += 1
            //global.db.data.users[m.sender].money += 100000
            // benar
            await this.sendFile(m.chat, './src/media/image/true.webp', 'true.webp', '', m, false, { asSticker: true })
      setTimeout(() => {
      this.reply(m.chat, `*+ 1.000 exp*\n*+ 1 Limit*`, m)
}, 3000)
            clearTimeout(this.tebakbendera[id][3])
            delete this.tebakbendera[id]
        } else if (similarity(m.text.toLowerCase(), json.name.toLowerCase().trim()) >= threshold) m.reply(`*Dikit Lagi!*`)
        else // salah
            await this.sendFile(m.chat, './src/media/image/false.webp', 'false.webp', '', m, false, { asSticker: true })
//conn.reply(m.chat, `*Salah!*`, m)
    }
    return !0
}
handler.exp = 0

export default handler;