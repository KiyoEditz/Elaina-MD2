import { convertToWhatsAppAudio } from '../lib/converter.js';

function getFilterArgs(command) {
	if (/bass/i.test(command)) return ['-af', 'equalizer=f=94:width_type=o:width=2:g=30'];
	if (/blown/i.test(command)) return ['-af', 'acrusher=.1:1:64:0:log'];
	if (/deep/i.test(command)) return ['-af', 'atempo=4/4,asetrate=44500*2/3'];
	if (/earrape/i.test(command)) return ['-af', 'volume=12'];
	if (/fast/i.test(command)) return ['-af', 'atempo=1.63,asetrate=44100'];
	if (/fat/i.test(command)) return ['-af', 'atempo=1.6,asetrate=22100'];
	if (/nightcore/i.test(command)) return ['-af', 'atempo=1.06,asetrate=44100*1.25'];
	if (/reverse/i.test(command)) return ['-af', 'areverse'];
	if (/robot/i.test(command)) return ['-af', "afftfilt=real='hypot(re,im)*sin(0)':imag='hypot(re,im)*cos(0)':win_size=512:overlap=0.75"];
	if (/slow/i.test(command)) return ['-af', 'atempo=0.7,asetrate=44100'];
	if (/smooth/i.test(command)) return ['-af', 'lowpass=f=6000,acompressor=threshold=-18dB:ratio=3:attack=20:release=250'];
	if (/tupai|squirrel|chipmunk/i.test(command)) return ['-af', 'atempo=0.5,asetrate=65100'];
	return [];
}

let handler = async (m, { conn, usedPrefix, command }) => {
	let q = m.quoted ? m.quoted : m;
	let mime = (q.msg || q).mimetype || '';
	if (!/audio|video/i.test(mime)) {
		throw `Reply vn/audio yang ingin diubah dengan caption *${usedPrefix + command}*`;
	}

	let audio = await q.download();
	if (!audio) throw 'Gagal mengunduh audio.';

	const filterArgs = getFilterArgs(command);
	const out = await convertToWhatsAppAudio(audio, { filterArgs });

	await conn.sendMessage(
		m.chat,
		{
			audio: out.buffer,
			mimetype: out.mimetype,
			ptt: false,
			seconds: out.seconds,
			fileName: `${command}_${Date.now()}.mp3`,
		},
		{ quoted: m }
	);
};

handler.help = ['bass', 'blown', 'deep', 'earrape', 'fast', 'fat', 'nightcore', 'reverse', 'robot', 'slow', 'smooth', 'tupai'];
handler.tags = ['audio'];
handler.command = /^(bass|blown|deep|earrape|fas?t|nightcore|reverse|robot|slow|smooth|tupai|squirrel|chipmunk)$/i;

export default handler;
