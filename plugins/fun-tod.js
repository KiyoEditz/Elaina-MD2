import { readFileSync as _fsReadFileSync } from 'fs';
const tod = JSON.parse(_fsReadFileSync(new URL('../src/tod.json', import.meta.url), 'utf8'));let handler = async (m, { conn, command }) => {
  let teks
  if (/truth/i.test(command)) teks = conn.pickRandom(tod.truth)
  else teks = conn.pickRandom(tod.dare)
  m.reply(teks)
}
handler.help = ['truth', 'dare']
handler.tags = ['fun']
handler.command = /^(truth|dare)$/i

export default handler