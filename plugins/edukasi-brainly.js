// [NOTE] Plugin ini menggunakan API pihak ketiga (mfarels.my.id).
// Jika endpoint error/offline/limit, perbarui ke scraper lokal atau ganti endpoint alternatif.
let handler = async (m, { text }) => {
	if (!text) throw m.reply(`Masukkan textnya!\n\n*Contoh:* .brainly 5 dikali 5`);
	try {
		const apii2 = await fetch(`https://mfarels.my.id/api/brainly?q=${encodeURIComponent(text)}`, { signal: AbortSignal.timeout(15000) });
		const js2 = await apii2.json();
		m.reply(js2.result || js2.data?.data || 'Tidak ada hasil.');
	} catch {
		m.reply('Error: Server down!');
	}
};

handler.help = ['brainly <soal>'];
handler.tags = ['belajar'];
handler.command = /^brainly$/i;

export default handler;