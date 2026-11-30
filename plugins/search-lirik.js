import { lyrics } from '../lib/lyrics.js';

let handler = async (m, { conn, args, usedPrefix, command }) => {
  if (!args[0]) throw `Gunakan\n• contoh:\n*${usedPrefix}${command} NamaPenyanyi NamaLagu*\n*${usedPrefix}${command} one direction story of my life*`;

  try {
    const artistAndSong = args.join(' ');
    let searchResults = await lyrics.search(artistAndSong);

    if (!searchResults || searchResults.length === 0) {
      throw 'Lagu tidak ditemukan. Silakan coba lagi dengan kata kunci yang lebih spesifik.';
    }

    const selectedResult = searchResults[0]; // Ambil hasil pertama dari pencarian
    const songDetails = await lyrics.getLyrics(selectedResult.link);

    conn.reply(m.chat, `
🔹 *Judul*: ${selectedResult.title}
🔹 *Penyanyi*: ${selectedResult.artist}
🔹 *Album*: ${selectedResult.album}
🔹 *Tahun*: ${songDetails.year}
🔹 *URL*: ${selectedResult.link}

🎵 *Lirik*: 
${songDetails.lyrics}
    `.trim(), m);
  } catch (error) {
    console.error('Error:', error);
    conn.reply(m.chat, `Terjadi kesalahan saat memproses permintaan atau lirik tidak di temuka: ${error.message}`, m);
  }
};

handler.help = ['lirik'].map(v => v + ' <Apa>');
handler.tags = ['internet'];
handler.command = /^(lirik|lyrics|lyric)$/i;

export default handler;