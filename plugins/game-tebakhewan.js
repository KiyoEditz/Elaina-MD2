let timeout = 120000;
let poin = 1000;

const WIKI_UA = 'ElainaMD-Bot/1.0 (https://github.com/elaina-md; WhatsApp Bot)';

// Daftar 100+ hewan (nama jawaban Bahasa Indonesia -> judul artikel Wikipedia ID)
const ANIMAL_LIST = [
	['Harimau', 'Harimau'],
	['Singa', 'Singa'],
	['Gajah', 'Gajah'],
	['Jerapah', 'Jerapah'],
	['Komodo', 'Komodo'],
	['Orangutan', 'Orang_utan'],
	['Panda', 'Panda_raksasa'],
	['Penguin', 'Penguin'],
	['Kanguru', 'Kanguru'],
	['Koala', 'Koala'],
	['Zebra', 'Zebra'],
	['Kuda nil', 'Kuda_nil'],
	['Badak', 'Badak'],
	['Citah', 'Citah'],
	['Serigala', 'Serigala'],
	['Rubah', 'Rubah'],
	['Beruang kutub', 'Beruang_kutub'],
	['Beruang madu', 'Beruang_madu'],
	['Lumba-lumba', 'Lumba-lumba'],
	['Paus biru', 'Paus_biru'],
	['Orca', 'Paus_pembunuh'],
	['Hiu putih', 'Hiu_putih_besar'],
	['Gurita', 'Gurita'],
	['Ubur-ubur', 'Ubur-ubur'],
	['Penyu', 'Penyu'],
	['Buaya', 'Buaya'],
	['Bunglon', 'Bunglon'],
	['Iguana', 'Iguana'],
	['Elang', 'Elang'],
	['Burung hantu', 'Burung_hantu'],
	['Flamingo', 'Flamingo'],
	['Merak', 'Merak'],
	['Kasuari', 'Kasuari'],
	['Cenderawasih', 'Cenderawasih'],
	['Kakatua', 'Kakatua'],
	['Kelelawar', 'Kelelawar'],
	['Trenggiling', 'Trenggiling'],
	['Landak', 'Landak'],
	['Tupai', 'Tupai'],
	['Berang-berang', 'Berang-berang'],
	['Kapibara', 'Kapibara'],
	['Tapir', 'Tapir'],
	['Anoa', 'Anoa'],
	['Babirusa', 'Babirusa'],
	['Bekantan', 'Bekantan'],
	['Tarsius', 'Tarsius'],
	['Kuskus', 'Kuskus'],
	['Rusa', 'Rusa'],
	['Banteng', 'Banteng'],
	['Unta', 'Unta'],
	['Llama', 'Llama'],
	['Alpaka', 'Alpaka'],
	['Kambing', 'Kambing'],
	['Domba', 'Domba'],
	['Kerbau', 'Kerbau'],
	['Kuda', 'Kuda'],
	['Keledai', 'Keledai'],
	['Kucing', 'Kucing'],
	['Anjing', 'Anjing'],
	['Kelinci', 'Kelinci'],
	['Hamster', 'Hamster'],
	['Marmut', 'Marmut'],
	['Binturong', 'Binturong'],
	['Kukang', 'Kukang'],
	['Gorila', 'Gorila'],
	['Simpanse', 'Simpanse'],
	['Babun', 'Babun'],
	['Hiena', 'Hiena'],
	['Jaguar', 'Jaguar'],
	['Macan tutul', 'Macan_tutul'],
	['Puma', 'Puma'],
	['Lynx', 'Lynx'],
	['Rakun', 'Rakun'],
	['Sigung', 'Sigung'],
	['Meerkat', 'Meerkat'],
	['Platipus', 'Platipus'],
	['Ekidna', 'Ekidna'],
	['Wombat', 'Wombat'],
	['Armadillo', 'Armadillo'],
	['Kungkang', 'Kungkang'],
	['Kuda laut', 'Kuda_laut'],
	['Pari manta', 'Pari_manta'],
	['Piranha', 'Piranha'],
	['Belut listrik', 'Belut_listrik'],
	['Kepiting', 'Kepiting'],
	['Lobster', 'Lobster'],
	['Kalajengking', 'Kalajengking'],
	['Tarantula', 'Tarantula'],
	['Belalang sembah', 'Belalang_sembah'],
	['Capung', 'Capung'],
	['Kupu-kupu', 'Kupu-kupu'],
	['Lebah', 'Lebah'],
	['Kumbang badak', 'Kumbang_badak'],
	['Kura-kura', 'Kura-kura'],
	['Katak', 'Katak'],
	['Axolotl', 'Axolotl'],
	['Salamander', 'Salamander'],
	['Pelikan', 'Undan'],
	['Bangau', 'Bangau'],
	['Angsa', 'Angsa'],
	['Burung unta', 'Burung_unta'],
	['Kiwi', 'Kiwi_(burung)'],
	['Tukan', 'Tukan'],
	['Kolibri', 'Kolibri'],
	['Walrus', 'Walrus'],
	['Anjing laut', 'Anjing_laut'],
	['Singa laut', 'Singa_laut'],
	['Dugong', 'Duyung'],
	['Narwhal', 'Narwhal'],
	['Panda merah', 'Panda_merah'],
];

async function fetchRandomAnimal() {
	const pool = [...ANIMAL_LIST].sort(() => Math.random() - 0.5).slice(0, 8);

	for (const [title, slug] of pool) {
		try {
			const res = await fetch(
				`https://id.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(slug)}`,
				{
					headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' },
					signal: AbortSignal.timeout(10000),
				}
			);
			if (!res.ok) continue;
			const data = await res.json();
			const imgUrl = data?.thumbnail?.source || data?.originalimage?.source;
			if (!imgUrl || /\.(svg|ogv|webm)(\?|$)/i.test(imgUrl)) continue;

			// Unduh gambar dengan User-Agent resmi Wikimedia agar tidak kena 403
			const imgRes = await fetch(imgUrl, {
				headers: { 'User-Agent': WIKI_UA },
				signal: AbortSignal.timeout(15000),
			});
			if (!imgRes.ok) continue;
			const buffer = Buffer.from(await imgRes.arrayBuffer());
			if (!buffer.length) continue;

			return { title, url: imgUrl, buffer };
		} catch {
			// Coba hewan berikutnya
		}
	}

	return null;
}

let handler = async (m, { conn, command, usedPrefix }) => {
	conn.tebakhewan = conn.tebakhewan ? conn.tebakhewan : {};
	let id = m.chat;
	if (id in conn.tebakhewan) {
		conn.reply(m.chat, 'Masih ada soal belum terjawab di chat ini', conn.tebakhewan[id][0]);
		throw false;
	}

	const picked = await fetchRandomAnimal();
	if (!picked) {
		return m.reply('Gagal mengambil soal tebak hewan saat ini. Coba lagi beberapa saat.');
	}

	const json = { title: picked.title, url: picked.url };
	let caption = `*${command.toUpperCase()}*
hewan apakah ini?
Timeout *${(timeout / 1000).toFixed(2)} detik*
Ketik *${usedPrefix}hhew* untuk bantuan
Bonus: *${poin} XP*
	`.trim();

	conn.tebakhewan[id] = [
		await conn.sendFile(m.chat, picked.buffer, 'tebakhewan.jpg', caption, m),
		json,
		poin,
		setTimeout(() => {
			if (conn.tebakhewan[id]) {
				conn.reply(m.chat, `Waktu habis!\nJawabannya adalah *${json.title}*`, conn.tebakhewan[id][0]);
			}
			delete conn.tebakhewan[id];
		}, timeout),
	];
};

handler.help = ['tebakhewan'];
handler.tags = ['game'];
handler.command = ['tebakhewan'];
handler.game = true;
handler.group = true;

export default handler;
