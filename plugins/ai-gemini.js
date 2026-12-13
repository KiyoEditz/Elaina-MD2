import { GoogleGenerativeAI } from '@google/generative-ai';

let handler = async (m, { conn, args, usedPrefix, command }) => {
  let text;
  if (args.length >= 1) {
    text = args.join(' ');
  } else if (m.quoted && m.quoted.text) {
    text = m.quoted.text;
  } else {
    return m.reply(`• *Example:* ${usedPrefix + command} halo gemini`);
  }

  const apiKey = global.geminiKey || process.env.GEMINI_API_KEY || '';
  if (!apiKey) return m.reply('GEMINI_API_KEY belum diisi di file .env (ambil di https://aistudio.google.com/apikey)');
  const genAI = new GoogleGenerativeAI(apiKey);

  let q = m.quoted ? m.quoted : m;
  let mime = (q.msg || q).mimetype || '';

  await conn.sendMessage(m.chat, {
    react: { text: '🕒', key: m.key }
  });

  try {
    let responseText = '';
    let thumbUrl = 'https://telegra.ph/file/4bae3d5130aabcbe94588.jpg';

    const candidateModels = [
      'gemini-3.8-flash',
      'gemini-3.7-flash',
      'gemini-3.6-flash',
      'gemini-3.5-flash',
      'gemini-flash-latest',
      'gemini-2.5-flash',
      'gemini-1.5-flash'
    ];

    if (!mime) {
      // Mode teks: iterasi model yang didukung
      let lastErr;
      for (const mName of candidateModels) {
        try {
          const model = genAI.getGenerativeModel({ model: mName });
          const result = await model.generateContent(text);
          responseText = result.response.text();
          if (responseText) break;
        } catch (err) {
          lastErr = err;
        }
      }

      if (!responseText) throw (lastErr || new Error('Response kosong dari Gemini API.'));

      const caption = [
        '╭─ •  *✦ GEMINI AI ✦*',
        '│ _Google Generative AI_',
        '╰──── •',
        '',
        responseText.trim(),
        '',
        '🔗 _https://gemini.google.com_'
      ].join('\n');

      try {
        await conn.sendMessage(
          m.chat,
          {
            image: { url: thumbUrl },
            caption,
          },
          { quoted: m }
        );
      } catch (imgErr) {
        console.error('[ai-gemini] gagal kirim gambar, fallback ke teks:', imgErr);
        await conn.sendMessage(m.chat, { text: caption }, { quoted: m });
      }
    } else {
      // Mode gambar / vision
      if (!/image\/(png|jpe?g|webp)/.test(mime)) {
        throw 'Mohon reply atau kirim gambar (JPG/PNG/WebP) dengan teks!';
      }

      let media = await q.download();
      const imageBase64 = Buffer.from(media).toString('base64');
      const mimeType = mime.includes('webp') ? 'image/webp' : (mime || 'image/jpeg');

      const imagePart = {
        inlineData: {
          data: imageBase64,
          mimeType: mimeType
        }
      };

      // Model multimodal (teks + gambar): iterasi model
      let lastErr;
      for (const mName of candidateModels) {
        try {
          const model = genAI.getGenerativeModel({ model: mName });
          const result = await model.generateContent([imagePart, text]);
          responseText = result.response.text();
          if (responseText) break;
        } catch (err) {
          lastErr = err;
        }
      }

      if (!responseText) throw (lastErr || new Error('Response kosong dari Gemini Vision API.'));

      const caption = [
        '╭─ •  *✦ GEMINI VISION ✦*',
        '│ _Google Generative AI Multimodal_',
        '╰──── •',
        '',
        responseText.trim(),
        '',
        '🔗 _https://gemini.google.com_'
      ].join('\n');

      try {
        await conn.sendMessage(
          m.chat,
          {
            image: media,
            caption,
          },
          { quoted: m }
        );
      } catch {
        try {
          await conn.sendMessage(
            m.chat,
            {
              image: { url: thumbUrl },
              caption,
            },
            { quoted: m }
          );
        } catch (imgErr) {
          console.error('[ai-gemini] gagal kirim gambar vision, fallback ke teks:', imgErr);
          await conn.sendMessage(m.chat, { text: caption }, { quoted: m });
        }
      }
    }

    await conn.sendMessage(m.chat, {
      react: { text: '✅', key: m.key }
    });
  } catch (e) {
    console.error(e);
    await conn.sendMessage(m.chat, {
      react: { text: '❌', key: m.key }
    });

    let errMsg = e?.message || e;
    if (/API_KEY_IP_ADDRESS_BLOCKED/i.test(errMsg) || /violates this restriction/i.test(errMsg)) {
      m.reply(`*Google Gemini Error:* API Key yang digunakan dibatasi oleh pemiliknya (IP Address restriction).\n\nSilakan gunakan API Key Anda sendiri dari https://aistudio.google.com/ lalu tambahkan di config.js:\n\`global.geminiKey = 'AIzaSy...'\``);
    } else {
      m.reply(`Terjadi kesalahan saat memproses permintaan Gemini:\n\n${errMsg}`);
    }
  }
};

handler.help = ['gemini <teks>', 'gemini (reply foto) <teks>'];
handler.tags = ['ai', 'tools'];
handler.command = /^(gemini)$/i;
handler.limit = true;
handler.register = true;

export default handler;
