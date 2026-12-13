import { GoogleGenerativeAI } from '@google/generative-ai';

let handler = async (m, { conn, text, usedPrefix, command }) => {
	if (!text) {
		return m.reply(`Halo! Aku Elaina, asisten AI kamu ✨\nAda yang bisa kubantu?\n\n*Contoh:* ${usedPrefix + command} ceritakan tentang petualanganmu`);
	}

	await conn.sendMessage(m.chat, { react: { text: '✨', key: m.key } });

	try {
		const apiKey = global.geminiKey || process.env.GEMINI_API_KEY || '';
		if (!apiKey) throw new Error('GEMINI_API_KEY belum diisi di file .env');
		const genAI = new GoogleGenerativeAI(apiKey);

		const systemPrompt = `Kamu adalah Elaina, penyihir pengelana (The Wandering Witch) dan asisten AI terbaik. 
Karaktermu cerdas, anggun, sedikit narsis dengan cara yang menggemaskan, sopan, manis, dan suka membantu. 
Gunakan bahasa Indonesia yang santai, ekspresif, dan sesekali gunakan sentuhan penyihir atau emoji magis seperti ✨🪄.`;

		const candidateModels = [
			'gemini-3.8-flash',
			'gemini-3.7-flash',
			'gemini-3.6-flash',
			'gemini-3.5-flash',
			'gemini-flash-latest',
			'gemini-2.5-flash',
			'gemini-1.5-flash'
		];

		let response = '';
		let lastErr;
		for (const mName of candidateModels) {
			try {
				const model = genAI.getGenerativeModel({
					model: mName,
					systemInstruction: systemPrompt
				});
				const result = await model.generateContent(text);
				response = result.response.text();
				if (response) break;
			} catch (err) {
				lastErr = err;
			}
		}

		if (!response) throw (lastErr || new Error('Response kosong dari Elaina AI.'));

		const caption = [
			'╭─ •  *✦ ELAINA AI ASSISTANT ✦*',
			'│ _The Wandering Witch_',
			'╰──── •',
			'',
			response.trim(),
			'',
			'🔗 _https://github.com/KiyoEditz/Elaina-MD2_'
		].join('\n');

		try {
			await conn.sendMessage(
				m.chat,
				{
					image: { url: 'https://telegra.ph/file/cce9ab4551f7150f1970d.jpg' },
					caption,
				},
				{ quoted: m }
			);
		} catch (imgErr) {
			console.error('[ai-elaina] gagal kirim gambar, fallback ke teks:', imgErr);
			await conn.sendMessage(m.chat, { text: caption }, { quoted: m });
		}
	} catch (error) {
		console.error(error);
		m.reply(`Maaf ya, sihir Elaina sedang ada gangguan: ${error.message || error}`);
	}
};

handler.help = ['elaina <pertanyaan>', 'aielaina <pertanyaan>'];
handler.tags = ['ai', 'fun'];
handler.command = /^(elaina|aielaina)$/i;
handler.limit = false;

export default handler;
