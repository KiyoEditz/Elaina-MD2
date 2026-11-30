import fs from 'fs';
import path from 'path';

let handler = async (m, { usedPrefix, command, text, __dirname }) => {
	let ar = Object.keys(global.plugins);
	let ar1 = ar.map((v) => v.replace('.js', ''));
	if (!text) throw `uhm.. where the text?\n\nexample:\n${usedPrefix + command} main-menu`;
	let cleanName = path.basename(text).replace(/\.js$/i, '');
	if (!ar1.includes(cleanName)) return m.reply(`*🗃️ NOT FOUND!*\n==================================\n\n${ar1.map((v) => ' ' + v).join('\n')}`);
	const filePath = path.join(__dirname, `${cleanName}.js`);
	if (!fs.existsSync(filePath)) throw `File plugins/${cleanName}.js tidak ditemukan.`;
	m.reply(fs.readFileSync(filePath, 'utf8'));
};
handler.help = ['getplugin'].map((v) => v + ' <text>');
handler.tags = ['owner'];
handler.command = /^(getplugin|gp)$/i;
handler.owner = true;

export default handler;
