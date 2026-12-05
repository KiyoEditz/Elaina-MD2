let handler = m => m

let linkRegex = /chat.whatsapp.com\/([0-9A-Za-z]{20,24})/i
handler.before = async function (m, { user, bot, isOwner }) {
  if (!m.isGroup) return true
  if (m.isBaileys && m.fromMe) return true
  let chat = global.db.data.chats[m.chat]
  if (!chat?.antiLink) return true
  let isGroupLink = linkRegex.test(m.text || '')
  if (isGroupLink) {
    if (user?.admin || isOwner) return true
    await m.reply('_Link group terdeteksi.._\n\nGroup ini anti link!')
    if (bot?.admin) {
      await this.sendMessage(m.chat, { delete: m.key }).catch(() => {})
      if (global.opts?.['restrict'] || global.db.data.settings[this.user.jid]?.restrict) {
        await m.reply('_Kamu akan di kick.._')
        const target = m.key?.participant || m.senderLid || m.sender
        await this.groupParticipantsUpdate(m.chat, [target], 'remove').catch(() => {})
      }
    } else {
      await m.reply('_Group ini Anti link.._\n\nBot bukan admin, ga bisa kick :|')
    }
  }
  return true
}
export default handler