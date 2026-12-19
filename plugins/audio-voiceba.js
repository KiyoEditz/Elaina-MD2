import axios from 'axios';
import WebSocket from 'ws';
import { convertSourceToWhatsAppOpus } from '../lib/converter.js';

async function translateToJa(text) {
	const res = await axios.get('https://translate.googleapis.com/translate_a/single', {
		params: { client: 'gtx', sl: 'auto', tl: 'ja', dt: 't', q: text },
		timeout: 10000,
	});
	return (res.data?.[0] || []).map((item) => item?.[0] || '').join('') || text;
}

class BlueArchive {
	generateSession() {
		return Math.random().toString(36).substring(2);
	}

	voice(text, model = 'Airi', speed = 1.2) {
		return new Promise((resolve, reject) => {
			try {
				if (!text || text.length >= 500) {
					return reject(new Error('Make sure to enter valid text, not exceeding 500 characters!'));
				}
				if (speed && (speed < 0.1 || speed > 2)) speed = 2;
				model = 'JP_' + model;
				const baseUrl = 'https://ori-muchim-bluearchivetts.hf.space/';
				const session_hash = this.generateSession();
				const socket = new WebSocket('wss://ori-muchim-bluearchivetts.hf.space/queue/join');

				socket.on('error', (err) => reject(err));
				socket.on('message', (data) => {
					const d = JSON.parse(data.toString('utf8'));
					switch (d.msg) {
						case 'send_hash':
							socket.send(JSON.stringify({ fn_index: 0, session_hash }));
							break;
						case 'send_data':
							socket.send(JSON.stringify({ fn_index: 0, session_hash, data: [text, model, Number(speed)] }));
							break;
						case 'estimation':
						case 'process_starts':
							break;
						case 'process_completed': {
							const o = d.output;
							const name = o?.data?.[1]?.name;
							socket.close();
							if (!name) return reject(new Error('Output audio kosong'));
							return resolve({
								text,
								model,
								speed,
								result: {
									duration: +o.duration.toFixed(2),
									path: name,
									url: baseUrl + 'file=' + name,
								},
							});
						}
						default:
							break;
					}
				});
			} catch (e) {
				return reject(new Error(`Error in voice process: ${e.message}`));
			}
		});
	}
}

let handler = async (m, { conn, text }) => {
	try {
		let [teks, char, sped] = (text || '').split('|');
		if (!teks || !char) return m.reply('> Example: .ttsba jawa|momoi');
		const suppVoice = [
			'airi', 'akane', 'akari', 'ako', 'aris', 'arona', 'aru', 'asuna', 'atsuko', 'ayane', 'azusa',
			'cherino', 'chihiro', 'chinatsu', 'chise', 'eimi', 'erica', 'fubuki', 'fuuka', 'hanae', 'hanako',
			'hare', 'haruka', 'haruna', 'hasumi', 'hibiki', 'hihumi', 'himari', 'hina', 'hinata', 'hiyori',
			'hoshino', 'iori', 'iroha', 'izumi', 'izuna', 'juri', 'kaede', 'karin', 'kayoko', 'kazusa',
			'kirino', 'koharu', 'kokona', 'kotama', 'kotori', 'main', 'maki', 'mari', 'marina', 'mashiro',
			'michiru', 'midori', 'miku', 'mimori', 'misaki', 'miyako', 'miyu', 'moe', 'momoi', 'momoka',
			'mutsuki', 'NP0013', 'natsu', 'neru', 'noa', 'nodoka', 'nonomi', 'pina', 'rin', 'saki', 'saori',
			'saya', 'sena', 'serika', 'serina', 'shigure', 'shimiko', 'shiroko', 'shizuko', 'shun',
			'ShunBaby', 'sora', 'sumire', 'suzumi', 'tomoe', 'tsubaki', 'tsurugi', 'ui', 'utaha', 'wakamo',
			'yoshimi', 'yuuka', 'yuzu', 'zunko',
		];
		const charKey = char.trim().toLowerCase();
		const found = suppVoice.find((c) => c.toLowerCase() === charKey);
		if (!found) {
			const txtVoice = suppVoice
				.map((name) => name.charAt(0).toUpperCase() + name.slice(1))
				.sort()
				.map((name) => `> - ${name}`)
				.join('\n');
			return m.reply(`*Char tidak ditemukan!*\nBerikut list char yang disupport:\n${txtVoice}`);
		}
		await m.reply('Wait....');
		const baClient = new BlueArchive();
		const translated = await translateToJa(teks.trim());
		const charName = found.charAt(0).toUpperCase() + found.slice(1);
		const ba = await baClient.voice(translated, charName, sped ? Number(sped) : 1);
		const vn = await convertSourceToWhatsAppOpus(ba.result.url);
		await conn.sendMessage(
			m.chat,
			{
				audio: vn.buffer,
				mimetype: vn.mimetype,
				ptt: true,
				seconds: vn.seconds,
				waveform: vn.waveform,
			},
			{ quoted: m }
		);
	} catch (err) {
		console.error(err);
		m.reply('> Yahh, error...');
	}
};

handler.help = ['ttsba <teks|char>'];
handler.tags = ['audio'];
handler.command = /^(ttsba)$/i;
handler.limit = true;
handler.register = true;

export default handler;
