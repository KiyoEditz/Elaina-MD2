import { exec } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';

const execPromise = promisify(exec);

let handler = async (m, { text, isROwner }) => {
	await m.reply('⏳ _Sedang memeriksa pembaruan dari repository (git pull)..._');

	try {
		let { stdout, stderr } = await execPromise(`git pull ${text || ''}`);
		if (isROwner && typeof global.reload === 'function') {
			for (const file of fs.readdirSync('plugins').filter((f) => f.endsWith('.js'))) {
				await global.reload('', file).catch(() => {});
			}
		}
		let output = (stdout || stderr || 'Sudah berada di versi terbaru.').trim();
		m.reply(`*〔 HASIL UPDATE 〕*\n\n\`\`\`${output}\`\`\``);
	} catch (e) {
		console.error(e);
		m.reply(`❌ Gagal melakukan update:\n${e.message}`);
	}
};

handler.help = ['update'];
handler.tags = ['owner'];
handler.command = /^update$/i;
handler.rowner = true;

export default handler;
