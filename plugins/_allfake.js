import fs from 'fs';
let waifu = [];
try {
	waifu = JSON.parse(fs.readFileSync('./api/waifu.json', 'utf8'));
} catch {}

let logoBuffer = Buffer.alloc(0);
try {
	logoBuffer = fs.readFileSync('./src/logo.jpg');
} catch {}

global.fakeImgReply = {
	quoted: {
		key: {
			remoteJid: 'status@broadcast',
			participant: '0@s.whatsapp.net',
		},
		message: {
			imageMessage: {
				mimetype: 'image/jpeg',
				caption: '',
				jpegThumbnail: logoBuffer,
			},
		},
	},
};

global.ftroli = {
	key: { remoteJid: 'status@broadcast', participant: '0@s.whatsapp.net' },
	message: {
		orderMessage: {
			itemCount: 999999999999,
			status: 1,
			surface: 1,
			message: global.wm || '',
			orderTitle: global.wm || '',
			sellerJid: '0@s.whatsapp.net',
		},
	},
};

global.fkontak = {
	key: { participant: '0@s.whatsapp.net' },
	message: {
		contactMessage: {
			displayName: global.wm || '',
			vcard: 'BEGIN:VCARD\nVERSION:3.0\nN:XL;WhatsApp;;;\nFN:WhatsApp\nitem1.TEL;waid=0:0\nEND:VCARD',
			jpegThumbnail: logoBuffer,
			thumbnail: logoBuffer,
			sendEphemeral: true,
		},
	},
};

let handler = (m) => m;

handler.all = async function (m) {
	try {
		if (Array.isArray(waifu) && waifu.length > 0) {
			global.img = this.pickRandom(waifu);
		}
		global.doc = this.pickRandom([
			'application/vnd.ms-excel',
			'application/vnd.openxmlformats-officedocument.presentationml.presentation',
			'application/msword',
			'application/pdf',
		]);

		const _uptime = process.uptime() * 1000;
		global.u = this.clockString ? this.clockString(_uptime) : '';
		global.ephemeral = '86400';

		const ad = this.pickRandom([
			{ body: 'Follow IG Owner', sourceUrl: global.instagram || 'https://www.instagram.com/kiyoeditz' },
			{ body: 'GC BOT', sourceUrl: this.pickRandom(global.link || []) || global.source || '' },
		]);

		global.adReply = {
			contextInfo: {
				externalAdReply: {
					title: this.user?.name || global.namebot || 'Bot',
					thumbnail: logoBuffer,
					...ad,
				},
			},
		};

		global.fakeImgReply = {
			quoted: {
				key: {
					remoteJid: 'status@broadcast',
					participant: m?.sender || m?.quoted?.sender || '0@s.whatsapp.net',
				},
				message: {
					imageMessage: {
						mimetype: 'image/jpeg',
						caption: m?.text || m?.quoted?.text || '',
						jpegThumbnail: logoBuffer,
					},
				},
			},
		};

		global.ftroli = {
			key: { remoteJid: 'status@broadcast', participant: '0@s.whatsapp.net' },
			message: {
				orderMessage: {
					itemCount: 999999999999,
					status: 1,
					surface: 1,
					message: global.wm || '',
					orderTitle: global.wm || '',
					sellerJid: '0@s.whatsapp.net',
				},
			},
		};

		const senderNum = (m?.sender || '').split('@')[0];
		global.fkontak = {
			key: { participant: '0@s.whatsapp.net', ...(m?.chat ? { remoteJid: 'status@broadcast' } : {}) },
			message: {
				contactMessage: {
					displayName: global.wm || '',
					vcard: `BEGIN:VCARD\nVERSION:3.0\nN:XL;${global.wm || ''},;;;\nFN:${global.wm || ''},\nitem1.TEL;waid=${senderNum}:${senderNum}\nitem1.X-ABLabel:Ponsel\nEND:VCARD`,
					jpegThumbnail: logoBuffer,
					thumbnail: logoBuffer,
					sendEphemeral: true,
				},
			},
		};
	} catch (e) {
		console.error('[_allfake error]', e);
	}
};

export default handler;
