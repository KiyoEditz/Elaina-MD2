import axios from 'axios';

let handler = async (m, { conn }) => {
	try {
		const res = await axios.get('https://raw.githubusercontent.com/iamriz7/kopel_/main/kopel.json', { timeout: 10000 });
		const list = res.data;
		if (!Array.isArray(list) || !list.length) throw new Error('Data PP Couple kosong.');
		const pick = list[Math.floor(Math.random() * list.length)];
		await conn.sendFile(m.chat, pick.male, 'ppcp-male.jpg', 'Male', m);
		await conn.sendFile(m.chat, pick.female, 'ppcp-female.jpg', 'Female', m);
	} catch (e) {
		throw `Gagal mengambil PP Couple: ${e.message || e}`;
	}
};

handler.help = ['ppcouple'];
handler.tags = ['internet'];
handler.command = /^(ppcp|ppcouple)$/i;

export default handler;
