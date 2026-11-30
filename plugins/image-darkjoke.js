// [NOTE] Plugin ini menggunakan API pihak ketiga (global.API(...)).
// Jika endpoint error/offline/limit, perbarui ke scraper lokal atau ganti endpoint alternatif.
let handler = async (m, { conn, usedPrefix, command }) => {
  let res = global.API('lolhuman', '/api/meme/darkjoke', '', 'apikey')
  m.reply('_Sedang mencari..._')
  await conn.sendFile(m.chat, res, 'ing.jpg', `(ﾉ◕ヮ◕)ﾉ*.✧ :v`, m)
}
handler.help = ['darkjoke']
handler.tags = ['imagerandom']
handler.command = /^darkjoke(s)?$/i

export default handler