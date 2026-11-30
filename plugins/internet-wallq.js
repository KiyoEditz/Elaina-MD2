// [NOTE] Plugin ini menggunakan API pihak ketiga (global.API(...)).
// Jika endpoint error/offline/limit, perbarui ke scraper lokal atau ganti endpoint alternatif.
// cewe yang ada di iklan royco bikin ange njing
// pdhl cuma iklan :v
let handler = async (m, { conn, text }) => {
  if (!text) throw 'Nyari apa?'
  let res = await fetch(global.API('https://wall.alphacoders.com/api2.0', '/get.php', {
    auth: '3e7756c85df54b78f934a284c11abe4e',
    method: 'search',
    term: text
  }))
  if (!res.ok) throw await res.text()
  let json = await res.json()
  let img = json.wallpapers[Math.floor(Math.random() * json.wallpapers.length)]
  await conn.sendFile(m.chat, img.url_image, 'wallpaper', 'Nih wallpaper!', m)
}
handler.help = ['wallpaperq <query>']
handler.tags = ['internet']
handler.command = /^wall(paper)?q?$/i
handler.limit = true

export default handler
