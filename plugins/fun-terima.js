let handler = async (m, { conn, text }) => {
  let number = isNaN(text) ? text.split`@`[1] : text

  if(!text && !m.quoted) return conn.reply(m.chat, `*Berikan nomor, tag atau reply chat target.*`, m)
  if(text && (isNaN(number) || number.length > 15)) return conn.reply(m.chat, `*Nomor tidak valid.*`, m)
  let user
  try {
    if(m.mentionedJid?.[0]) {
      user = m.mentionedJid[0]
    } else if(text) {
      user = number + '@s.whatsapp.net'
    } else if(m.quoted?.sender) {
      user = m.quoted.sender
    }
  } catch (e) {}

  if(!user) return conn.reply(m.chat, `*Target atau Nomor tidak ditemukan, mungkin sudah keluar atau bukan anggota grup ini.*`, m)
  if(user === m.sender) return conn.reply(m.chat, `*Tidak bisa berpacaran dengan diri sendiri.*`, m)
  if(user === conn.user.jid) return conn.reply(m.chat, `*Tidak bisa berpacaran dengan bot.*`, m)
  if(!global.db.data.users[user]) return conn.reply(m.chat, `*Target tidak terdaftar di database.*`, m)

  if(global.db.data.users[user].pasangan != m.sender){
    conn.reply(m.chat,`*Maaf @${user.split('@')[0]} tidak sedang menembak anda*`,m,{contextInfo: {
      mentionedJid: [user]
    }})
  }else{
    global.db.data.users[m.sender].pasangan = user
    conn.reply(m.chat,`*Selamat anda resmi berpacaran dengan @${user.split('@')[0]}*\n\n*Semoga langgeng dan bahagia selalu @${user.split('@')[0]} ♡ @${m.sender.split('@')[0]} 🥳🥳*`,m,{contextInfo: {
      mentionedJid: [m.sender,user]
    }})
  }
}
handler.help = ['terima *@tag*']
handler.tags = ['fun']
handler.command = /^(terima)$/i
handler.group = true
handler.limit = false
handler.fail = null
export default handler
