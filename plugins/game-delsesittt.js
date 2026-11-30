let handler = async (m, { conn }) => {
    try {
        if (conn.game && Object.keys(conn.game).length > 0) {
            delete conn.game
            conn.reply(m.chat, `Berhasil delete session ttt`, m)
        } else {
            m.reply(`Session ttt🎮 tidak ada`)
        }
    } catch (e) {
        m.reply('rusak')
    }
}
//BY RIZXYU
handler.help = ['delttt']
handler.tags = ['game']
handler.command = /^(del(sesi)?ttt|dellsesitt)$/i
handler.limit = true

handler.register = true
handler.fail = null

export default handler;