// [NOTE] Plugin ini menggunakan API pihak ketiga (fastrestapis.fasturl.cloud).
// Jika endpoint error/offline/limit, perbarui ke scraper lokal atau ganti endpoint alternatif.
import axios from 'axios';
import uploadImage from '../lib/uploadImage.js';

const handler = async (m, { conn, text, command, usedPrefix }) => {
	const q = m.quoted ? m.quoted : m;
	const mime = (q.msg || q).mimetype || '';

	if (!/image/.test(mime)) {
		return m.reply('Kirim atau reply gambar yang akan dijadikan foto KTP dengan caption perintah!');
	}

	if (!text) {
		return m.reply(
			`Contoh:\n${usedPrefix + command} JawaBarat/Bandung/3275024509970001/Budi Santoso/Bandung, 25-09-1997/Laki-Laki/A/JL. SUDIRMAN NO. 123/05|08/RAWA BOBO/PASAR MINGGU/ISLAM/BELUM MENIKAH/PEGAWAI SWASTA/WNI/7 Minggu/26-09-1997/25-09-2023`
		);
	}

	try {
		await m.reply(global.wait || 'Proses...');

		const [
			provinsi,
			kota,
			nik,
			nama,
			ttl,
			jenisKelamin,
			golonganDarah,
			alamat,
			rtrw,
			kelDesa,
			kecamatan,
			agama,
			status,
			pekerjaan,
			kewarganegaraan,
			masaBerlaku,
			terbuat,
		] = text.split('/');

		const media = await q.download();
		const directLink = await uploadImage(media);

		const params = new URLSearchParams({
			provinsi: provinsi || '',
			kota: kota || '',
			nik: nik || '',
			nama: nama || '',
			ttl: ttl || '',
			jenisKelamin: jenisKelamin || '',
			golonganDarah: golonganDarah || '',
			alamat: alamat || '',
			rtRw: rtrw || '',
			kelDesa: kelDesa || '',
			kecamatan: kecamatan || '',
			agama: agama || '',
			status: status || '',
			pekerjaan: pekerjaan || '',
			kewarganegaraan: kewarganegaraan || '',
			masaBerlaku: masaBerlaku || '',
			terbuat: terbuat || '',
			pasPhoto: directLink,
		});

		const response = await axios.get(`https://fastrestapis.fasturl.cloud/maker/ktp?${params.toString()}`, {
			responseType: 'arraybuffer',
			timeout: 20000,
		});

		await conn.sendMessage(
			m.chat,
			{
				image: Buffer.from(response.data),
				caption: '✅ KTP jadi, jangan disalahgunakan ya!',
			},
			{ quoted: m }
		);
	} catch (e) {
		console.error(e);
		m.reply('Ada yang salah nih... pastiin formatnya udah bener ya!');
	}
};

handler.help = ['fakektp'];
handler.tags = ['maker'];
handler.command = /^fakektp$/i;
handler.limit = true;

export default handler;
