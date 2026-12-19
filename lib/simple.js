import path from 'path';
import fs from 'fs';
import util from 'util';
import { fileURLToPath } from 'url';
import chalk from 'chalk';
import PhoneNumber from 'awesome-phonenumber';
import { fileTypeFromBuffer } from 'file-type';

import store from './store.js';
import { convertToWhatsAppOpus, prepareWhatsAppAudio, ensureWhatsAppPlayableVideo } from './converter.js';
import { saveLidMapping } from './sqliteDatabase.js';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * @type {import('baileys')}
 */
import { makeWASocket as MakeWASocket,
	proto,
	delay,
	downloadContentFromMessage,
	jidDecode,
	areJidsSameUser,
	generateForwardMessageContent,
	generateWAMessageFromContent,
	generateWAMessage,
	generateMessageIDV2,
	getBinaryNodeChild,
	WAMessageStubType,
	extractMessageContent,
	prepareWAMessageMedia,
} from 'baileys';

export function makeWASocket(connectionOptions, options = {}) {
	/**
	 * @type {import('baileys').WASocket}
	 */
	let conn = MakeWASocket(connectionOptions);

	const OrigMsg = conn.sendMessage.bind(conn);
	const OrigRelay = typeof conn.relayMessage === 'function' ? conn.relayMessage.bind(conn) : null;
	const sentMessageIds = new Set();
	const trackSentId = (id) => {
		if (!id || typeof id !== 'string') return;
		sentMessageIds.add(id);
		if (sentMessageIds.size > 2000) {
			const first = sentMessageIds.values().next().value;
			if (first) sentMessageIds.delete(first);
		}
	};

	let sock = Object.defineProperties(conn, {
		_sentMessageIds: {
			value: sentMessageIds,
			enumerable: false,
		},
		_trackSentId: {
			value: trackSentId,
			enumerable: false,
		},
		chats: {
			value: { ...(options.chats || {}) },
			writable: true,
		},
		contacts: {
			value: { ...(options.contacts || {}) },
			writable: true,
		},
		isLid: {
			value: new Map(),
			writable: true,
		},
		isPn: {
			value: new Map(),
			writable: true,
		},
		registerLid: {
			value(lid, jid) {
				if (!lid || !jid) return;
				lid = conn.decodeJid(lid);
				jid = conn.decodeJid(jid);
				if (!lid || !jid) return;
				if (typeof lid !== 'string' || typeof jid !== 'string') return;
				if (!jid.includes('@') && !isNaN(jid)) jid += '@s.whatsapp.net';
				if (!lid.endsWith('@lid') || !jid.endsWith('@s.whatsapp.net')) return;

				if (!conn.isLid) conn.isLid = new Map();
				if (!conn.isPn) conn.isPn = new Map();

				conn.isLid.set(lid, jid);
				conn.isPn.set(jid, lid);

				if (global.db?.data) {
					if (!global.db.data.lid) global.db.data.lid = {};
					if (!global.db.data.lidReverse) global.db.data.lidReverse = {};
					global.db.data.lid[lid] = jid;
					global.db.data.lidReverse[jid] = lid;
				}
				if (global.db?.sqlite) {
					saveLidMapping(global.db.sqlite, lid, jid);
				}
			},
			enumerable: true,
		},
		sendMessage: {
			async value(jid, content, options = {}) {
				const text = content?.text || content?.caption || '';
				const messageId = options.messageId || generateMessageIDV2(conn.user?.id);
				trackSentId(messageId);

				const res = await OrigMsg(
					jid,
					{
						...content,
						mentions: content.mentions || conn.parseMention(text),
					},
					{
						...options,
						messageId,
						useCachedGroupMetadata: options.useCachedGroupMetadata || true,
					}
				);
				if (res?.key?.id) trackSentId(res.key.id);
				return res;
			},
		},
		...(OrigRelay
			? {
					relayMessage: {
						async value(jid, message, additionalOptions = {}) {
							if (additionalOptions?.messageId) trackSentId(additionalOptions.messageId);
							const msgId = await OrigRelay(jid, message, additionalOptions);
							if (typeof msgId === 'string') trackSentId(msgId);
							return msgId;
						},
					},
				}
			: {}),
		decodeJid: {
			value(jid) {
				if (!jid || typeof jid !== 'string') return (!nullish(jid) && jid) || null;
				return jid.decodeJid();
			},
		},
		readmore: {
			get() {
				return this._readmore ?? (global.readMore || String.fromCharCode(8206).repeat(4001));
			},
			set(val) {
				this._readmore = val;
			},
			enumerable: true,
			configurable: true,
		},
		scrapGame: {
			async value(api, name) {
				let i = 0;
				let scrap = [];
				let json = false;
				const scrapDir = path.resolve('./scrape');
				const scrapFile = path.join(scrapDir, `${name}.json`);
				if (!fs.existsSync(scrapDir)) fs.mkdirSync(scrapDir, { recursive: true });
				if (!fs.existsSync(scrapFile)) fs.writeFileSync(scrapFile, '[]');
				do {
					if (i >= 10) break;
					i++;
					let res = await fetch(api, { signal: AbortSignal.timeout(15000) });
					if (!res.ok) throw false;
					json = await res.json();
					scrap = JSON.parse(fs.readFileSync(scrapFile, 'utf8'));
					if (scrap.some((item) => JSON.stringify(item) === JSON.stringify(json))) {
						await new Promise((r) => setTimeout(r, 2000));
					} else {
						break;
					}
				} while (i < 10);
				if (json && !scrap.some((item) => JSON.stringify(item) === JSON.stringify(json))) {
					scrap.push(json);
					fs.writeFileSync(scrapFile, JSON.stringify(scrap));
				}
				return json;
			},
			enumerable: true,
		},
		preSudo: {
			async value(text, who, m, chatupdate = {}) {
				let messages = await generateWAMessage(
					m.chat,
					{ text, mentions: conn.parseMention(text) },
					{
						userJid: who,
						quoted: m.quoted && m.quoted.fakeObj,
					}
				);
				messages.key.fromMe = areJidsSameUser(who, conn.user.id);
				messages.key.id = m.key?.id || String(Date.now());
				messages.pushName = m.name || m.pushName || 'User';
				if (m.isGroup) messages.key.participant = messages.participant = who;
				let msg = {
					...chatupdate,
					messages: [proto.WebMessageInfo.fromObject(messages)].map((v) => ((v.conn = conn), v)),
					type: 'append',
				};
				return msg;
			},
			enumerable: true,
		},
		clockString: {
			value(ms) {
				let h = isNaN(ms) ? '--' : Math.floor(ms / 3600000);
				let m = isNaN(ms) ? '--' : Math.floor(ms / 60000) % 60;
				let s = isNaN(ms) ? '--' : Math.floor(ms / 1000) % 60;
				return [h, m, s].map((v) => v.toString().padStart(2, '0')).join(':');
			},
			enumerable: true,
		},
		profilePictureUrl: {
			async value(jid, type = 'image', query = 'url') {
				try {
					const result = await conn.query(
						{
							tag: 'iq',
							attrs: {
								target: jid,
								to: 's.whatsapp.net',
								type: 'get',
								xmlns: 'w:profile:picture',
							},
							content: [{ tag: 'picture', attrs: { type, query } }],
						},
						15000
					);
					const child = getBinaryNodeChild(result, 'picture');
					return child?.content || child?.attrs?.url;
				} catch {
					return query == 'buffer' ? fs.readFileSync(path.resolve(__dirname, '../media/avatar_contact.png')) : 'https://telegra.ph/file/24fa902ead26340f3df2c.png';
				}
			},
		},
		getJid: {
			value(sender) {
				if (!sender) return sender;
				if (typeof sender === 'object' && sender !== null) {
					sender = sender.id || sender.jid || sender.phoneNumber || sender.lid || '';
				}
				if (typeof sender !== 'string') return sender;
				sender = conn.decodeJid(sender);
				if (typeof sender !== 'string') return sender;

				if (!conn.isLid) conn.isLid = new Map();
				if (conn.isLid.has(sender)) return conn.isLid.get(sender);
				if (!sender.endsWith('@lid')) return sender;

				// 1. Cek LID bot sendiri
				if (conn.user) {
					const myLid = conn.decodeJid(conn.user.lid);
					const myJid = conn.decodeJid(conn.user.id || conn.user.jid);
					if (myLid && myJid && sender === myLid) {
						conn.registerLid(myLid, myJid);
						return myJid;
					}
				}

				// 2. Cek mapping tersimpan di database
				if (global.db?.data?.lid && global.db.data.lid[sender]) {
					const mapped = global.db.data.lid[sender];
					conn.registerLid(sender, mapped);
					return mapped;
				}

				// 3. Cari dari cache peserta grup
				for (const chat of Object.values(conn.chats || {})) {
					const participants = chat?.metadata?.participants || chat?.participants;
					if (!Array.isArray(participants)) continue;
					const user = participants.find((p) => {
						const pLid = p?.lid ? conn.decodeJid(p.lid) : null;
						const pId = p?.id ? conn.decodeJid(p.id) : null;
						return (pLid && pLid === sender) || (pId && pId === sender);
					});
					if (user) {
						let real = user.phoneNumber || user.jid || user.id;
						if (real) {
							real = conn.decodeJid(real);
							if (typeof real === 'string') {
								if (!real.includes('@')) real += '@s.whatsapp.net';
								if (real.endsWith('@s.whatsapp.net')) {
									conn.registerLid(sender, real);
									return real;
								}
							}
						}
					}
				}

				return sender;
			},
			enumerable: true,
		},
		getLid: {
			value(jid) {
				if (!jid) return '';
				if (typeof jid === 'object' && jid !== null) {
					jid = jid.id || jid.jid || jid.phoneNumber || jid.lid || '';
				}
				if (typeof jid !== 'string') return '';
				jid = conn.decodeJid(jid);
				if (typeof jid !== 'string') return '';
				if (jid.endsWith('@lid')) return jid;

				if (!conn.isPn) conn.isPn = new Map();
				if (conn.isPn.has(jid)) return conn.isPn.get(jid);

				if (global.db?.data?.lidReverse && global.db.data.lidReverse[jid]) {
					return global.db.data.lidReverse[jid];
				}

				// Cari dari cache peserta grup
				for (const chat of Object.values(conn.chats || {})) {
					const participants = chat?.metadata?.participants || chat?.participants;
					if (!Array.isArray(participants)) continue;
					const user = participants.find((p) => {
						let pJid = p?.phoneNumber || p?.jid || p?.id;
						if (pJid) {
							pJid = conn.decodeJid(pJid);
							if (!pJid.includes('@')) pJid += '@s.whatsapp.net';
							return pJid === jid;
						}
						return false;
					});
					if (user?.lid) {
						const lid = conn.decodeJid(user.lid);
						if (lid && lid.endsWith('@lid')) {
							conn.registerLid(lid, jid);
							return lid;
						}
					}
				}

				return '';
			},
			enumerable: true,
		},
		logger: {
			get() {
				let dates = new Date().toLocaleString('en-US', { timeZone: 'Asia/Jakarta' });
				return {
					info(...args) {
						console.log(chalk.bold.bgRgb(51, 204, 51)('INFO '), `[${chalk.rgb(255, 255, 255)(dates)}]:`, chalk.cyan(util.format(...args)));
					},
					error(...args) {
						console.log(chalk.bold.bgRgb(247, 38, 33)('ERROR '), `[${chalk.rgb(255, 255, 255)(new Date().toUTCString())}]:`, chalk.rgb(255, 38, 0)(util.format(...args)));
					},
					warn(...args) {
						console.log(chalk.bold.bgRgb(255, 153, 0)('WARNING '), `[${chalk.rgb(255, 255, 255)(new Date().toUTCString())}]:`, chalk.redBright(util.format(...args)));
					},
					trace(...args) {
						console.log(chalk.grey('TRACE '), `[${chalk.rgb(255, 255, 255)(new Date().toUTCString())}]:`, chalk.white(util.format(...args)));
					},
					debug(...args) {
						console.log(chalk.bold.bgRgb(66, 167, 245)('DEBUG '), `[${chalk.rgb(255, 255, 255)(new Date().toUTCString())}]:`, chalk.white(util.format(...args)));
					},
				};
			},
			enumerable: true,
		},
		getFile: {
			/**
			 * getBuffer hehe
			 * @param {fs.PathLike} PATH
			 * @param {Boolean} saveToFile
			 */
			async value(PATH, saveToFile = false) {
				let res, filename;
				const data = Buffer.isBuffer(PATH)
					? PATH
					: PATH instanceof ArrayBuffer
						? PATH.toBuffer()
						: /^data:.*?\/.*?;base64,/i.test(PATH)
							? Buffer.from(PATH.split`,`[1], 'base64')
							: /^https?:\/\//.test(PATH)
								? (res = Buffer.from(await (await fetch(PATH)).arrayBuffer()))
								: fs.existsSync(PATH)
									? ((filename = PATH), fs.readFileSync(PATH))
									: typeof PATH === 'string'
										? PATH
										: Buffer.alloc(0);
				if (!Buffer.isBuffer(data)) throw new TypeError('Result is not a buffer');
				const type = (await fileTypeFromBuffer(data)) || { mime: 'application/octet-stream', ext: '.bin' };
				if (data && saveToFile && !filename) ((filename = path.join(__dirname, '../tmp/' + new Date() * 1 + '.' + type.ext)), await fs.promises.writeFile(filename, data));
				return {
					res,
					filename,
					...type,
					data,
					deleteFile() {
						return filename && fs.promises.unlink(filename);
					},
				};
			},
			enumerable: true,
		},
		sendFile: {
			/**
			 * Send Media/File with Automatic Type Specifier
			 * @param {String} jid
			 * @param {String|Buffer} path
			 * @param {String} filename
			 * @param {String} caption
			 * @param {import('baileys').proto.WebMessageInfo} quoted
			 * @param {Boolean} ptt
			 * @param {Object} options
			 */
			async value(jid, path, filename = '', caption = '', quoted, ptt = false, options = {}) {
				let type = await conn.getFile(path, true);
				let { res, data: file, filename: pathFile } = type;
				if ((res && res.status !== 200) || file.length <= 65536) {
					try {
						throw {
							json: JSON.parse(file.toString()),
						};
					} catch (e) {
						if (e.json) throw e.json;
					}
				}
				const fileSize = fs.statSync(pathFile).size / 1024 / 1024;
				if (fileSize >= 100) throw new Error('File size is too big!');
				let opt = {};
				if (quoted) opt.quoted = quoted;
				if (!type) options.asDocument = true;
				let mtype = '',
					mimetype = options.mimetype || type.mime,
					vnMeta = null,
					audioMeta = null,
					videoMeta = null;
				const isPtt = Boolean(ptt || options.ptt);
				if (options.asDocument) {
					// Mode dokumen: kirim file 100% asli tanpa konversi / kompresi apa pun
					mtype = 'document';
				} else if (/webp/.test(type.mime) || (/image/.test(type.mime) && options.asSticker)) {
					mtype = 'sticker';
				} else if (/image/.test(type.mime) || (/webp/.test(type.mime) && options.asImage)) {
					mtype = 'image';
				} else if (isPtt && (/audio|video|ogg|opus/.test(type.mime) || /\.(mp3|ogg|oga|opus|wav|m4a|mp4|webm|aac|flac)$/i.test(filename || pathFile || ''))) {
					vnMeta = await convertToWhatsAppOpus(file);
					file = vnMeta.buffer;
					mtype = 'audio';
					mimetype = vnMeta.mimetype;
				} else if (/video/.test(type.mime)) {
					// Video inline WA: passthrough 100% asli bila sudah H.264 yuv420p + AAC (atau > 64 MB);
					// otomatis normalkan ke H.264 + AAC + faststart hanya jika VP9/AV1/HEVC/10-bit/Opus.
					videoMeta = await ensureWhatsAppPlayableVideo(pathFile, { replaceOriginal: false });
					if (videoMeta.transcoded) {
						pathFile = videoMeta.filePath;
						mimetype = 'video/mp4';
					}
					mtype = 'video';
				} else if (/audio/.test(type.mime)) {
					// Audio biasa: pertahankan file asli (passthrough bit-for-bit) untuk MP3/M4A/Opus valid,
					// perbaiki mimetype + seconds agar pasti bisa diputar; hanya konversi jika format tidak kompatibel.
					audioMeta = await prepareWhatsAppAudio(file);
					file = audioMeta.buffer;
					mtype = 'audio';
					mimetype = audioMeta.mimetype;
				} else {
					mtype = 'document';
				}

				delete options.asSticker;
				delete options.asLocation;
				delete options.asVideo;
				delete options.asDocument;
				delete options.asImage;

				let message = {
					...options,
					caption,
					ptt: isPtt && mtype === 'audio',
					[mtype]: vnMeta || (audioMeta && audioMeta.transcoded) ? file : { url: pathFile },
					mimetype,
					fileName: filename || pathFile.split('/').pop(),
					...(vnMeta ? { seconds: vnMeta.seconds, waveform: vnMeta.waveform } : {}),
					...(audioMeta ? { seconds: audioMeta.seconds } : {}),
				};
				/**
				 * @type {import('baileys').proto.WebMessageInfo}
				 */
				let m;
				try {
					m = await conn.sendMessage(jid, message, { ...opt, ...options });
				} catch (e) {
					console.error(e);
					m = null;
				} finally {
					if (!m) {
						const fallbackPayload = videoMeta?.transcoded ? fs.readFileSync(pathFile) : file;
						m = await conn.sendMessage(jid, { ...message, [mtype]: fallbackPayload }, { ...opt, ...options });
					}
					if (videoMeta?.transcoded && videoMeta.cleanup) videoMeta.cleanup();
					file = null; // releasing the memory
				}
				return m;
			},
			enumerable: true,
		},
		sendSticker: {
			async value(jid, filePath, m, options = {}) {
				const { data, mime } = await conn.getFile(filePath);
				if (data.length === 0) throw new TypeError('File tidak ditemukan');
				const exif = { packName: options.packname || global.stickpack, packPublish: options.packpublish || global.stickauth };
				const sticker = await (await import('./exif.js')).writeExif({ mimetype: mime, data }, exif);
				return conn.sendMessage(jid, { sticker }, { quoted: m, ephemeralExpiration: m?.expiration });
			},
		},
		sendMedia: {
			/**
			 * Send Media/File with Automatic Type Specifier
			 * @param {String} jid
			 * @param {String|Buffer} path
			 * @param {String} filename
			 * @param {String} caption
			 * @param {import('baileys').proto.WebMessageInfo} quoted
			 * @param {Boolean} ptt
			 * @param {Object} options
			 */
			async value(jid, path, quoted, options = {}) {
				let { mime, data } = await conn.getFile(path);
				let messageType = mime.split('/')[0];
				let pase = messageType.replace('application', 'document') || messageType;
				return conn.sendMessage(jid, { [`${pase}`]: data, mimetype: mime, ...options }, { quoted });
			},
		},
		sendAlbum: {
			async value(jid, medias = [], options = {}) {
				if (medias.length < 2) throw new Error('Album minimal berisi 2 media.');

				const media = [];

				for (const item of medias) {
					const url = typeof item === 'string' ? item : item.url;
					const caption = typeof item === 'object' ? item.caption : '';

					let file;
					try {
						file = await conn.getFile(url);
					} catch {
						continue;
					}

					const mime = file.mime;
					const data = file.data;
					if (!mime || !data) continue;

					const type = mime.split('/')[0];

					if (type === 'image') {
						media.push({
							image: data,
							caption,
						});
					} else if (type === 'video') {
						media.push({
							video: data,
							caption,
						});
					} else {
						continue;
					}
				}

				return conn.sendAlbumMessage(jid, media, options);
			},
		},
		sendAlbumMessage: {
			async value(jid, medias, options = {}) {
				const userJid = conn.user?.id;
				if (!Array.isArray(medias) || medias.length < 2) throw new Error('Album minimal berisi 2 media.');

				const delayTime = options.delay || 5000;
				delete options.delay;

				const album = await generateWAMessageFromContent(
					jid,
					{
						albumMessage: {
							expectedImageCount: medias.filter((m) => m.image).length,
							expectedVideoCount: medias.filter((m) => m.video).length,
							...options,
						},
					},
					{
						userJid,
						...options,
					}
				);

				await conn.relayMessage(jid, album.message, { messageId: album.key.id });

				for (const media of medias) {
					const content = media.image ? { image: media.image, ...media } : media.video ? { video: media.video, ...media } : null;

					if (!content) continue;

					const msg = await generateWAMessage(jid, content, {
						userJid,
						upload: (readStream, opts) => conn.waUploadToServer(readStream, opts),
						...options,
					});

					if (msg) {
						msg.message.messageContextInfo = {
							messageAssociation: {
								associationType: 1,
								parentMessageKey: album.key,
							},
						};
					}

					await conn.relayMessage(jid, msg.message, { messageId: msg.key.id });
					await delay(delayTime);
				}

				return album;
			},
		},
		sendButton: {
			async value(jid, content = {}, options = {}) {
				let header = {};

				let mime = null;
				if (content.image) mime = 'image';
				else if (content.video) mime = 'video';
				else if (content.document) mime = 'document';
				else if (content.audio) mime = 'audio';

				if (mime) {
					const media = await prepareWAMessageMedia({ [mime]: content[mime] }, { upload: conn.waUploadToServer });

					header = {
						hasMediaAttachment: true,
						[`${mime}Message`]: media[`${mime}Message`],
					};
				}

				const msg = generateWAMessageFromContent(
					jid,
					{
						interactiveMessage: {
							header: { title: content.title || '', ...header },
							body: { text: content.body || content.text || content.caption },
							footer: { text: content.footer },
							nativeFlowMessage: {
								buttons: content.buttons || [],
							},
						},
						...content,
					},
					options
				);

				await conn.relayMessage(jid, msg.message, {
					messageId: msg.key.id,
					additionalNodes: [
						{
							tag: 'biz',
							attrs: {},
							content: [
								{
									tag: 'interactive',
									attrs: { type: 'native_flow', v: '1' },
									content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }],
								},
							],
						},
					],
				});

				return msg;
			},
		},
		sendContact: {
			/**
			 * Send Contact
			 * @param {String} jid
			 * @param {String[][]|String[]} data
			 * @param {import('baileys').proto.WebMessageInfo} quoted
			 * @param {Object} options
			 */
			async value(jid, data, quoted, options) {
				if (!Array.isArray(data[0]) && typeof data[0] === 'string') data = [data];
				let contacts = [];
				for (let [number, name] of data) {
					number = number.replace(/[^0-9]/g, '');
					let njid = number + '@s.whatsapp.net';
					let biz = (await conn.getBusinessProfile(njid).catch((_) => null)) || {};
					let vcard = `
BEGIN:VCARD
VERSION:3.0
N:;${name.replace(/\n/g, '\\n')};;;
FN:${name.replace(/\n/g, '\\n')}
TEL;type=CELL;type=VOICE;waid=${number}:${PhoneNumber('+' + number).getNumber('international')}${
						biz.description
							? `
X-WA-BIZ-NAME:${(conn.chats[njid]?.vname || conn.getName(njid) || name).replace(/\n/, '\\n')}
X-WA-BIZ-DESCRIPTION:${biz.description.replace(/\n/g, '\\n')}
`.trim()
							: ''
					}
END:VCARD
        `.trim();
					contacts.push({ vcard, displayName: name });
				}
				return conn.sendMessage(
					jid,
					{
						...options,
						contacts: {
							...options,
							displayName: (contacts.length >= 2 ? `${contacts.length} kontak` : contacts[0].displayName) || null,
							contacts,
						},
					},
					{
						quoted,
						...options,
					}
				);
			},
			enumerable: true,
		},
		reply: {
			/**
			 * Reply to a message
			 * @param {String} jid
			 * @param {String|Buffer} text
			 * @param {import('baileys').proto.WebMessageInfo} quoted
			 * @param {Object} options
			 */
			value(jid, text = '', quoted, options = {}) {
				return Buffer.isBuffer(text)
					? conn.sendFile(jid, text, 'file', '', quoted, false, options)
					: conn.sendMessage(
							jid,
							{
								text,
								mentions: conn.parseMention(text),
								...options,
							},
							{
								quoted,
								...options,
							}
						);
			},
			enumerable: true,
		},
		adReply: {
			async value(jid, text, path, m, options = {}) {
				const { data } = await conn.getFile(path);
				return conn.sendMessage(
					jid,
					{
						text: text,
						contextInfo: {
							externalAdReply: {
								title: options.title || global.namebot,
								body: options.body || '',
								thumbnail: data,
								mediaType: 1,
								renderLargerThumbnail: options.large || true,
								thumbnailUrl: options.source || global.source,
								sourceUrl: options.source || global.source,
							},
						},
					},
					{ quoted: m }
				);
			},
		},
		cMod: {
			/**
			 * cMod
			 * @param {String} jid
			 * @param {import('baileys').proto.WebMessageInfo} message
			 * @param {String} text
			 * @param {String} sender
			 * @param {*} options
			 * @returns
			 */
			value(jid, message, text = '', sender = conn.user.jid, options = {}) {
				if (options.mentions && !Array.isArray(options.mentions)) options.mentions = [options.mentions];
				let copy = message.toJSON();
				delete copy.message.messageContextInfo;
				delete copy.message.senderKeyDistributionMessage;
				let mtype = Object.keys(copy.message)[0];
				let msg = copy.message;
				let content = msg[mtype];
				if (typeof content === 'string') msg[mtype] = text || content;
				else if (content.caption) content.caption = text || content.caption;
				else if (content.text) content.text = text || content.text;
				if (typeof content !== 'string') {
					msg[mtype] = { ...content, ...options };
					msg[mtype].contextInfo = { ...(content.contextInfo || {}), mentionedJid: options.mentions || content.contextInfo?.mentionedJid || [] };
				}
				if (copy.participant) sender = copy.participant = sender || copy.participant;
				else if (copy.key.participant) sender = copy.key.participant = sender || copy.key.participant;
				if (copy.key.remoteJid.includes('@s.whatsapp.net')) sender = sender || copy.key.remoteJid;
				else if (copy.key.remoteJid.includes('@broadcast')) sender = sender || copy.key.remoteJid;
				copy.key.remoteJid = jid;
				copy.key.fromMe = areJidsSameUser(sender, conn.user.id) || false;
				return proto.WebMessageInfo.create(copy);
			},
			enumerable: true,
		},
		copyNForward: {
			/**
			 * Exact Copy Forward
			 * @param {String} jid
			 * @param {import('baileys').proto.WebMessageInfo} message
			 * @param {Boolean|Number} forwardingScore
			 * @param {Object} options
			 */
			async value(jid, message, forwardingScore = true, options = {}) {
				let vtype;
				if (options.readViewOnce && message.message.viewOnceMessage?.message) {
					vtype = Object.keys(message.message.viewOnceMessage.message)[0];
					delete message.message.viewOnceMessage.message[vtype].viewOnce;
					message.message = proto.Message.create(JSON.parse(JSON.stringify(message.message.viewOnceMessage.message)));
					message.message[vtype].contextInfo = message.message.viewOnceMessage.contextInfo;
				}
				let mtype = Object.keys(message.message)[0];
				let m = generateForwardMessageContent(message, !!forwardingScore);
				let ctype = Object.keys(m)[0];
				if (forwardingScore && typeof forwardingScore === 'number' && forwardingScore > 1) m[ctype].contextInfo.forwardingScore += forwardingScore;
				m[ctype].contextInfo = { ...(message.message[mtype].contextInfo || {}), ...(m[ctype].contextInfo || {}) };
				m = generateWAMessageFromContent(jid, m, { ...options, userJid: conn.user.jid });
				await conn.relayMessage(jid, m.message, {
					messageId: m.key.id,
					additionalAttributes: { ...options },
				});
				return m;
			},
			enumerable: true,
		},
		downloadM: {
			/**
			 * Download media message
			 * @param {Object} m
			 * @param {String} type
			 * @param {fs.PathLike | fs.promises.FileHandle} saveToFile
			 * @returns {Promise<fs.PathLike | fs.promises.FileHandle | Buffer>}
			 */
			async value(m, type, saveToFile) {
				let filename;
				if (!m || !(m.url || m.directPath)) return Buffer.alloc(0);
				const stream = await downloadContentFromMessage(m, type);
				let buffer = Buffer.from([]);
				for await (const chunk of stream) {
					buffer = Buffer.concat([buffer, chunk]);
				}
				if (saveToFile) ({ filename } = await conn.getFile(buffer, true));
				return saveToFile && fs.existsSync(filename) ? filename : buffer;
			},
			enumerable: true,
		},
		downloadAndSaveMediaMessage: {
			/**
			 * Download media message and save to file
			 * @param {Object} message
			 * @param {String} filename
			 * @param {Boolean} attachExtension
			 * @returns {Promise<String>}
			 */
			async value(message, filename, attachExtension = true) {
				let buffer;
				if (message && typeof message.download === 'function') {
					buffer = await message.download(false);
				}
				if (!buffer || buffer.length === 0) {
					let quoted = message?.msg ? message.msg : message;
					let mime = (message?.msg || message)?.mimetype || '';
					let messageType = message?.mtype ? message.mtype.replace(/Message/gi, '') : mime.split('/')[0];
					if (message?.mediaMessage && message?.mediaType) {
						quoted = message.mediaMessage[message.mediaType];
						messageType = message.mediaType.replace(/Message/gi, '');
					} else if (quoted?.message) {
						const mtype = Object.keys(quoted.message)[0];
						quoted = quoted.message[mtype];
						messageType = mtype.replace(/Message/gi, '');
					}
					const stream = await downloadContentFromMessage(quoted, messageType);
					let chunks = [];
					for await (const chunk of stream) {
						chunks.push(chunk);
					}
					buffer = Buffer.concat(chunks);
				}
				let type = (await fileTypeFromBuffer(buffer)) || { ext: 'bin', mime: 'application/octet-stream' };
				let trueFileName = attachExtension
					? (filename.endsWith('.' + type.ext) ? filename : filename + '.' + type.ext)
					: filename;
				await fs.promises.writeFile(trueFileName, buffer);
				return trueFileName;
			},
			enumerable: true,
		},
		waitEvent: {
			/**
			 * waitEvent
			 * @param {*} eventName
			 * @param {Function} is
			 * @param {Number} maxTries
			 * @returns {Promise<any>}
			 */
			value(eventName, is = () => true, maxTries = 25) {
				return new Promise((resolve, reject) => {
					let tries = 0;
					let on = (...args) => {
						if (++tries > maxTries) reject(new Error('Max tries reached'));
						else if (is()) {
							conn.ev.off(eventName, on);
							resolve(...args);
						}
					};
					conn.ev.on(eventName, on);
				});
			},
			enumerable: true,
		},
		fakeReply: {
			value(jid, text = '', fakeJid = conn.user.jid, fakeText = '', fakeGroupJid, options = {}) {
				return conn.sendMessage(
					jid,
					{ text },
					{
						ephemeralExpiration: 86400,
						quoted: {
							key: {
								fromMe: fakeJid === conn.user.jid,
								participant: fakeJid,
								...(fakeGroupJid ? { remoteJid: fakeGroupJid } : {}),
							},
							message: { conversation: fakeText },
							...options,
						},
					}
				);
			},
			enumerable: true,
		},
		msToDate: {
			value(ms) {
				let d = isNaN(ms) ? '--' : Math.floor(ms / (3600000 * 24));
				let h = isNaN(ms) ? '--' : Math.floor((ms % 86400000) / 3600000);
				let m = isNaN(ms) ? '--' : Math.floor(ms / 60000) % 60;
				let s = isNaN(ms) ? '--' : Math.floor(ms / 1000) % 60;
				return `${d > 0 ? `${d} Hari, ` : ''}${h} Jam ${m} menit ${s} detik`;
			},
			enumerable: true,
		},
		delay: {
			value(ms) {
				return new Promise((resolve) => setTimeout(resolve, ms));
			},
			enumerable: true,
		},
		filter: {
			value(text) {
				let mati = ['q', 'w', 'r', 't', 'y', 'p', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'z', 'x', 'c', 'v', 'b', 'n', 'm'];
				if (/[aiueo][aiueo]([qwrtypsdfghjklzxcvbnm])?$/i.test(text)) return text.substring(text.length - 1);
				else {
					let res = Array.from(text).filter((v) => mati.includes(v));
					let resu = res[res.length - 1];
					for (let huruf of mati) {
						if (text.endsWith(huruf)) {
							resu = res[res.length - 2];
						}
					}
					let misah = text.split(resu);
					return resu + misah[misah.length - 1];
				}
			},
			enumerable: true,
		},
		join: {
			value(arr) {
				let construct = [];
				for (let i = 0; i < arr.length; i++) {
					construct = construct.concat(arr[i]);
				}
				return construct;
			},
			enumerable: true,
		},
		pickRandom: {
			value(list) {
				return list[Math.floor(list.length * Math.random())];
			},
			enumerable: true,
		},
		getBuffer: {
			async value(url, options = {}) {
				try {
					const res = await (await import('axios')).default({
						method: 'get',
						url,
						headers: {
							'DNT': 1,
							'Upgrade-Insecure-Request': 1,
						},
						...options,
						responseType: 'arraybuffer',
					});
					return Buffer.from(res.data);
				} catch (e) {
					console.error(`Error getBuffer: ${e}`);
					return Buffer.alloc(0);
				}
			},
			enumerable: true,
		},
		chatRead: {
			async value(jid, participant, messageID) {
				return await conn.sendReadReceipt(jid, participant, [messageID]);
			},
			enumerable: true,
		},
		saveName: {
			async value(id, name = '') {
				if (!id) return;
				id = conn.decodeJid(id);
				let isGroup = id.endsWith('@g.us');
				if (id in conn.contacts && conn.contacts[id][isGroup ? 'subject' : 'name'] && id in conn.chats) return;
				let metadata = {};
				if (isGroup) metadata = (await conn.groupMetadata(id).catch(() => ({}))) || {};
				let chat = { ...(conn.contacts[id] || {}), id, ...(isGroup ? { subject: metadata.subject, desc: metadata.desc } : { name }) };
				conn.contacts[id] = chat;
				conn.chats[id] = chat;
			},
			enumerable: true,
		},
		setBio: {
			async value(status) {
				return await conn.query({
					tag: 'iq',
					attrs: {
						to: 's.whatsapp.net',
						type: 'set',
						xmlns: 'status',
					},
					content: [
						{
							tag: 'status',
							attrs: {},
							content: Buffer.from(status, 'utf-8'),
						},
					],
				});
			},
			enumerable: true,
		},
		sendKontak: {
			value(...args) {
				return conn.sendContact(...args);
			},
			enumerable: true,
		},
		sendContactArrayS: {
			async value(jid, data, quoted, options = {}) {
				let contacts = [];
				for (let [number, name, isi, isi1, isi2, isi3, isi4, isi5] of data) {
					number = number.replace(/[^0-9]/g, '');
					let njid = number + '@s.whatsapp.net';
					let biz = (await conn.getBusinessProfile(njid).catch(() => ({}))) || {};
					let vcard = `
BEGIN:VCARD
VERSION:3.0
N:Sy;Bot;;;
FN:${name.replace(/\n/g, '\\n')}
item.ORG:${isi}
item1.TEL;waid=${number}:${PhoneNumber('+' + number).getNumber('international')}
item1.X-ABLabel:${isi1}
item2.EMAIL;type=INTERNET:${isi2}
item2.X-ABLabel:📧 Email
item3.ADR:;;${isi3};;;;
item3.X-ABADR:ac
item3.X-ABLabel:📍 Region
item4.URL:${isi4}
item4.X-ABLabel:Website
item5.X-ABLabel:${isi5}
END:VCARD`.trim();
					contacts.push({ vcard, displayName: name });
				}
				return await conn.sendMessage(
					jid,
					{
						contacts: {
							displayName: (contacts.length > 1 ? `2013 kontak` : contacts[0].displayName) || null,
							contacts,
						},
					},
					{ quoted, ...options }
				);
			},
			enumerable: true,
		},
		sendListM: {
			async value(jid, button, rows, quoted, options = {}) {
				const sections = [
					{
						title: button.title,
						rows: [...rows],
					},
				];
				const listMessage = {
					text: button.description,
					footer: button.footerText,
					mentions: await conn.parseMention(button.description),
					title: '',
					buttonText: button.buttonText,
					sections,
				};
				return conn.sendMessage(jid, listMessage, {
					quoted,
					...options,
				});
			},
			enumerable: true,
		},
		sendButtonDoc: {
			async value(jid, content, footerText, button1, id1, quoted, options = {}) {
				const buttons = [{ buttonId: id1, buttonText: { displayText: button1 }, type: 1 }];
				const buttonMessage = {
					document: { url: 'https://wa.me/6283196162908' },
					mimetype: global.doc || 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
					fileName: global.ucapan || 'Document',
					caption: content,
					footer: footerText,
					mentions: conn.parseMention(content + footerText),
					buttons: buttons,
					headerType: 1,
					...options,
				};
				return conn.sendMessage(jid, buttonMessage, { quoted, ...options });
			},
			enumerable: true,
		},
		sendButtonLoc: {
			async value(jid, buffer, content, footer, button1, row1, quoted, options = {}) {
				let type = await conn.getFile(buffer);
				let { data: file } = type;
				let buttons = [{ buttonId: row1, buttonText: { displayText: button1 }, type: 1 }];
				let buttonMessage = {
					location: { jpegThumbnail: file },
					caption: content,
					footer: footer,
					mentions: conn.parseMention(content + footer),
					buttons: buttons,
					headerType: 6,
					...options,
				};
				return conn.sendMessage(jid, buttonMessage, {
					quoted,
					upload: conn.waUploadToServer,
					...options,
				});
			},
			enumerable: true,
		},
		sendButtonImg: {
			async value(jid, buffer, contentText, footerText, amount, list = [], quoted, options = {}) {
				let type = await conn.getFile(buffer);
				let { data: file } = type;
				let buttons = [
					{ buttonId: list[1] || 'say', buttonText: { displayText: list[0] || 'Say' }, type: 1 },
					{ buttonId: list[3] || 'Hello', buttonText: { displayText: list[2] || 'Hello' }, type: 1 },
					{ buttonId: list[5] || 'world', buttonText: { displayText: list[4] || 'World' }, type: 1 },
				];
				buttons = amount == 1 ? buttons.slice(0, 1) : amount == 2 ? buttons.slice(0, 2) : buttons;
				const buttonMessage = {
					image: file,
					caption: contentText,
					footer: footerText,
					mentions: conn.parseMention(contentText + footerText),
					buttons: buttons,
					headerType: 4,
					...options,
				};
				return conn.sendMessage(jid, buttonMessage, { quoted, ...options });
			},
			enumerable: true,
		},
		sendButtonVid: {
			async value(jid, buffer, contentText, footerText, button1, id1, quoted, options = {}) {
				let type = await conn.getFile(buffer);
				let { data: file } = type;
				let buttons = [{ buttonId: id1, buttonText: { displayText: button1 }, type: 1 }];
				const buttonMessage = {
					video: file,
					caption: contentText,
					footer: footerText,
					mentions: conn.parseMention(contentText),
					buttons: buttons,
					headerType: 4,
					...options,
				};
				return conn.sendMessage(jid, buttonMessage, {
					quoted,
					...options,
				});
			},
			enumerable: true,
		},
		parseMention: {
			value(text) {
				if (!text) return [];

				const match = [...text.matchAll(/@([0-9]{5,16}|0)/g)].map((m) => m[1]);
				const out = new Set();

				for (const id of match) {
					if (id.length < 5) continue;

					// 1. Tag standar nomor HP -> id@s.whatsapp.net
					const pnJid = `${id}@s.whatsapp.net`;
					out.add(pnJid);

					// Jika user nomor ini memiliki LID yang tersimpan di sistem Dual-JID,
					// sertakan juga LID-nya ke array mentions agar client WhatsApp terbaru (LID-mode)
					// dan versi lama (PN-mode) sama-sama menerima tag dan notifikasi!
					const mappedLid = conn.getLid ? conn.getLid(pnJid) : null;
					if (mappedLid) out.add(mappedLid);

					// 2. Jika yang dimention adalah angka LID (misal @276974253666525)
					const possibleLid = `${id}@lid`;
					const resolvedPn = conn.getJid ? conn.getJid(possibleLid) : null;
					if (resolvedPn && resolvedPn !== possibleLid) {
						out.add(resolvedPn);
						out.add(possibleLid);
					}
				}

				return Array.from(out);
			},
			enumerable: true,
		},
		getName: {
			/**
			 * Get name from jid
			 * @param {String} jid
			 * @param {Boolean} withoutContact
			 */
			value(jid = '', withoutContact = false) {
				jid = conn.getJid(jid);
				withoutContact = conn.withoutContact || withoutContact;
				let v;

				if (jid.endsWith('@g.us')) {
					v = conn.chats[jid] || {};

					if (!(v.name || v.subject)) {
						v = (conn.chats[jid] || {}).metadata || {};
					}

					return v.name || v.subject || PhoneNumber('+' + jid.replace('@s.whatsapp.net', '')).getNumber('international');
				}

				v = jid === '0@s.whatsapp.net' ? { jid, vname: 'WhatsApp' } : areJidsSameUser(jid, conn.user?.jid) ? conn.user : conn.chats[jid] || {};
				const dbUser = global.db?.data?.users?.[jid];

				return (!withoutContact && v?.name) || v?.subject || v?.vname || v?.notify || v?.verifiedName || dbUser?.name || PhoneNumber('+' + jid.replace('@s.whatsapp.net', '')).getNumber('international');
			},
			enumerable: true,
		},

		loadMessage: {
			/**
			 *
			 * @param {String} messageID
			 * @returns {import('baileys').proto.WebMessageInfo}
			 */
			value(messageID) {
				return Object.entries(conn.chats)
					.filter(([_, { messages }]) => typeof messages === 'object')
					.find(([_, { messages }]) => Object.entries(messages).find(([k, v]) => k === messageID || v.key?.id === messageID))?.[1].messages?.[messageID];
			},
			enumerable: true,
		},
		sendGroupV4Invite: {
			/**
			 * sendGroupV4Invite
			 * @param {String} jid
			 * @param {*} participant
			 * @param {String} inviteCode
			 * @param {Number} inviteExpiration
			 * @param {String} groupName
			 * @param {String} caption
			 * @param {Buffer} jpegThumbnail
			 * @param {*} options
			 */
			async value(groupJid, participant, inviteCode, inviteExpiration, groupName, caption, jpegThumbnail, options = {}) {
				const msg = generateWAMessageFromContent(
					participant,
					{
						groupInviteMessage: {
							inviteCode,
							inviteExpiration: parseInt(inviteExpiration) || Date.now() + 3 * 86400000,
							groupJid,
							groupName,
							jpegThumbnail,
							caption,
						},
					},
					{
						userJid: conn.user.id,
						...options,
					}
				);

				await conn.relayMessage(participant, msg.message, {
					messageId: msg.key.id,
				});
				return msg;
			},
			enumerable: true,
		},
		insertAllGroup: {
			async value() {
				const groups = (await conn.groupFetchAllParticipating().catch((_) => null)) || {};
				for (const group in groups)
					conn.chats[group] = {
						...(conn.chats[group] || {}),
						id: group,
						subject: groups[group].subject,
						isChats: true,
						metadata: groups[group],
					};
				return conn.chats;
			},
		},
		pushMessage: {
			/**
			 * pushMessage
			 * @param {import('baileys').proto.WebMessageInfo[]} m
			 */
			async value(m) {
				if (!m) return;
				if (!Array.isArray(m)) m = [m];
				for (const message of m) {
					try {
						// if (!(message instanceof proto.WebMessageInfo)) continue // https://github.com/adiwajshing/Baileys/pull/696/commits/6a2cb5a4139d8eb0a75c4c4ea7ed52adc0aec20f
						if (!message) continue;
						//if (message.messageStubType && message.messageStubType != WAMessageStubType.CIPHERTEXT) conn.processMessageStubType(message).catch(console.error)
						const _mtype = Object.keys(message.message || {});
						const mtype =
							(!['senderKeyDistributionMessage', 'messageContextInfo'].includes(_mtype[0]) && _mtype[0]) ||
							(_mtype.length >= 3 && _mtype[1] !== 'messageContextInfo' && _mtype[1]) ||
							_mtype[_mtype.length - 1];
						const chat = conn.getJid(message.key.remoteJid || message.message?.senderKeyDistributionMessage?.groupId || '');
						if (message.message?.[mtype]?.contextInfo?.quotedMessage) {
							/**
							 * @type {import('baileys').proto.IContextInfo}
							 */
							let context = message.message[mtype].contextInfo;
							let participant = conn.getJid(context.participant);
							const remoteJid = conn.getJid(context.remoteJid || participant);
							/**
							 * @type {import('baileys').proto.IMessage}
							 *
							 */
							let quoted = message.message[mtype].contextInfo.quotedMessage;
							if (remoteJid && remoteJid !== 'status@broadcast' && quoted) {
								// let qMtype = Object.keys(quoted)[0]
								// if (qMtype == 'conversation') {
								// quoted.extendedTextMessage = { text: quoted[qMtype] }
								// delete quoted.conversation
								// qMtype = 'extendedTextMessage'
								// }
								//if (!quoted[qMtype].contextInfo) quoted[qMtype].contextInfo = {}
								//quoted[qMtype].contextInfo.mentionedJid = context.mentionedJid || quoted[qMtype].contextInfo.mentionedJid || []
								const isGroup = remoteJid.endsWith('g.us');
								if (isGroup && !participant) participant = remoteJid;
								const qM = {
									key: {
										remoteJid,
										fromMe: areJidsSameUser(conn.user.jid, remoteJid),
										id: context.stanzaId,
										participant,
									},
									message: JSON.parse(JSON.stringify(quoted)),
									...(isGroup ? { participant } : {}),
								};
								let qChats = conn.chats[participant];
								if (!qChats)
									qChats = conn.chats[participant] = {
										id: participant,
										isChats: !isGroup,
									};
								if (!qChats.messages) qChats.messages = {};
								if (!qChats.messages[context.stanzaId] && !qM.key.fromMe) qChats.messages[context.stanzaId] = qM;
								let qChatsMessages;
								if ((qChatsMessages = Object.entries(qChats.messages)).length > 40) qChats.messages = Object.fromEntries(qChatsMessages.slice(30, qChatsMessages.length)); // maybe avoid memory leak
							}
						}
						if (!chat || chat === 'status@broadcast') continue;
						const isGroup = chat.endsWith('@g.us');
						let chats = conn.chats[chat];
						if (!chats) {
							if (isGroup) await conn.insertAllGroup().catch(console.error);
							chats = conn.chats[chat] = {
								id: chat,
								isChats: true,
								...(conn.chats[chat] || {}),
							};
						}
						let metadata, sender;
						if (isGroup) {
							if (!chats.subject || !chats.metadata) {
								metadata = (await conn.groupMetadata(chat).catch((_) => ({}))) || {};
								if (!chats.subject) chats.subject = metadata.subject || '';
								if (!chats.metadata) chats.metadata = metadata;
							}
							sender = conn.getJid((message.key?.fromMe && conn.user.id) || message.participant || message.key?.participant || chat);
							if (sender !== chat) {
								let chats = conn.chats[sender];
								if (!chats)
									chats = conn.chats[sender] = {
										id: sender,
									};
								if (!chats.name) chats.name = message.pushName || chats.name || '';
							}
						} else if (!chats.name) chats.name = message.pushName || chats.name || '';
						if (['senderKeyDistributionMessage', 'messageContextInfo'].includes(mtype)) continue;
						chats.isChats = true;
						if (!chats.messages) chats.messages = {};
						const fromMe = message.key.fromMe || areJidsSameUser(sender || chat, conn.user.id);
						if (!['protocolMessage'].includes(mtype) && !fromMe && message.messageStubType != WAMessageStubType.CIPHERTEXT && message.message) {
							delete message.message.messageContextInfo;
							delete message.message.senderKeyDistributionMessage;
							chats.messages[message.key.id] = JSON.parse(JSON.stringify(message, null, 2));
							let chatsMessages;
							if ((chatsMessages = Object.entries(chats.messages)).length > 40) chats.messages = Object.fromEntries(chatsMessages.slice(30, chatsMessages.length));
						}
					} catch (e) {
						console.error(e);
					}
				}
			},
		},
		serializeM: {
			/**
			 * Serialize Message, so it easier to manipulate
			 * @param {import('baileys').proto.WebMessageInfo} m
			 */
			value(m) {
				return smsg(conn, m);
			},
		},
		...(typeof conn.setStatus !== 'function'
			? {
					setStatus: {
						/**
						 * setStatus bot
						 * @param {String} status
						 */
						value(status) {
							return conn.query({
								tag: 'iq',
								attrs: {
									to: 's.whatsapp.net',
									type: 'set',
									xmlns: 'status',
								},
								content: [
									{
										tag: 'status',
										attrs: {},
										content: Buffer.from(status, 'utf-8'),
									},
								],
							});
						},
						enumerable: true,
					},
				}
			: {}),
	});
	if (sock.user?.id) sock.user.jid = sock.decodeJid(sock.user.id);
	store.bind(sock);
	return sock;
}
/**
 * Serialize Message
 * @param {ReturnType<typeof makeWASocket>} conn
 * @param {import('baileys').proto.WebMessageInfo} m
 */
export function smsg(conn, m) {
	if (!m) return m;
	/**
	 * @type {import('baileys').proto.WebMessageInfo}
	 */
	let M = proto.WebMessageInfo;
	m = M.create(m);
	m.message = parseMessage(m.message);
	Object.defineProperty(m, 'conn', {
		enumerable: false,
		writable: true,
		value: conn,
	});
	let protocolMessageKey;
	if (m.message) {
		if (m.mtype == 'protocolMessage' && m.msg.key) {
			protocolMessageKey = m.msg.key;
			if (protocolMessageKey == 'status@broadcast') protocolMessageKey.remoteJid = m.chat;
			if (!protocolMessageKey.participant || protocolMessageKey.participant == 'status_me') protocolMessageKey.participant = m.sender;
			protocolMessageKey.fromMe = conn.decodeJid(protocolMessageKey.participant) === conn.decodeJid(conn.user.id);
			if (!protocolMessageKey.fromMe && protocolMessageKey.remoteJid === conn.decodeJid(conn.user.id)) protocolMessageKey.remoteJid = m.sender;
		}
		if (m.quoted) if (!m.quoted.mediaMessage) delete m.quoted.download;
	}
	if (!m.mediaMessage) delete m.download;

	try {
		if (protocolMessageKey && m.mtype == 'protocolMessage') conn.ev.emit('message.delete', protocolMessageKey);
	} catch (e) {
		console.error(e);
	}
	return m;
}

// https://github.com/Nurutomo/wabot-aq/issues/490
export function serialize() {
	const MediaType = ['imageMessage', 'videoMessage', 'audioMessage', 'stickerMessage', 'documentMessage'];
	// Deteksi pesan Baileys tanpa memblokir pengguna WhatsApp Desktop (3F... 22 char / 18 char)
	// maupun WhatsApp Web / Desktop WebView2 modern (3EB0... 22 char):
	// 1. ID pesan yang dikirim langsung oleh instance bot ini (conn._sentMessageIds).
	// 2. Format ID khusus Baileys lama / non-resmi (BAE5 16 char, 3EB0 12 char, 3EB0 40 char).
	// 3. Khusus m.quoted dari nomor bot sendiri (fromMe) dengan ID 3EB0 22 char (agar game-*-ans tetap jalan).
	const isLegacyBaileysId = (id) =>
		typeof id === 'string' &&
		((id.startsWith('BAE5') && id.length === 16) ||
			(id.startsWith('3EB0') && (id.length === 12 || id.length === 40)));

	const isBaileysId = (id, conn, { isQuoted = false, fromMe = false } = {}) => {
		if (typeof id !== 'string' || !id) return false;
		if (conn?._sentMessageIds?.has(id)) return true;
		if (isLegacyBaileysId(id)) return true;
		if (isQuoted && fromMe && id.startsWith('3EB0') && id.length === 22) return true;
		return false;
	};

	return Object.defineProperties(proto.WebMessageInfo.prototype, {
		conn: {
			value: undefined,
			enumerable: false,
			writable: true,
		},
		id: {
			get() {
				return this.key?.id;
			},
		},
		isBaileys: {
			get() {
				return isBaileysId(this.id, this.conn, { isQuoted: false, fromMe: this.fromMe });
			},
		},
		chat: {
			get() {
				const senderKeyDistributionMessage = this.message?.senderKeyDistributionMessage?.groupId;
				const rJid = this.key?.remoteJid;
				const rAlt = this.key?.remoteJidAlt;
				// Auto-capture Dual-JID pada Private Chat (remoteJid <-> remoteJidAlt)
				if (rJid && rAlt && this.conn?.registerLid) {
					const cleanR = this.conn.decodeJid(rJid);
					const cleanAlt = this.conn.decodeJid(rAlt);
					if (cleanR && cleanAlt) {
						if (cleanR.endsWith('@lid') && cleanAlt.endsWith('@s.whatsapp.net')) {
							this.conn.registerLid(cleanR, cleanAlt);
						} else if (cleanR.endsWith('@s.whatsapp.net') && cleanAlt.endsWith('@lid')) {
							this.conn.registerLid(cleanAlt, cleanR);
						}
					}
				}
				return this.conn.getJid(
					rAlt?.endsWith('@s.whatsapp.net')
						? rAlt
						: this.conn.getJid(rJid) || (senderKeyDistributionMessage && senderKeyDistributionMessage !== 'status@broadcast')
				);
			},
		},
		isGroup: {
			get() {
				return Boolean(this.chat && this.chat.endsWith('@g.us'));
			},
			enumerable: true,
		},
		sender: {
			get() {
				if (this.key?.fromMe && this.conn?.user) {
					return this.conn.decodeJid(this.conn.user.id || this.conn.user.jid);
				}

				const p = this.key?.participant || this.participant;
				const pAlt = this.key?.participantAlt;

				// Auto-Capture Dual Identity langsung dari paket pesan Baileys
				if (p && pAlt && this.conn?.registerLid) {
					const cleanP = this.conn.decodeJid(p);
					const cleanAlt = this.conn.decodeJid(pAlt);
					if (cleanP && cleanAlt) {
						if (cleanP.endsWith('@lid') && cleanAlt.endsWith('@s.whatsapp.net')) {
							this.conn.registerLid(cleanP, cleanAlt);
						} else if (cleanP.endsWith('@s.whatsapp.net') && cleanAlt.endsWith('@lid')) {
							this.conn.registerLid(cleanAlt, cleanP);
						}
					}
				}

				let candidate = (pAlt && pAlt.endsWith('@s.whatsapp.net')) ? pAlt : (p || pAlt);
				if (this.isGroup) {
					candidate = candidate || '';
				} else {
					candidate = candidate || this.chat;
				}

				return this.conn.getJid(candidate);
			},
			enumerable: true,
		},
		senderLid: {
			get() {
				const p = this.key?.participant || this.participant;
				const pAlt = this.key?.participantAlt;
				const rJid = this.key?.remoteJid;
				const rAlt = this.key?.remoteJidAlt;
				if (p && p.endsWith('@lid')) return this.conn.decodeJid(p);
				if (pAlt && pAlt.endsWith('@lid')) return this.conn.decodeJid(pAlt);
				if (!this.isGroup) {
					if (rJid && rJid.endsWith('@lid')) return this.conn.decodeJid(rJid);
					if (rAlt && rAlt.endsWith('@lid')) return this.conn.decodeJid(rAlt);
				}
				return this.conn?.getLid ? this.conn.getLid(this.sender) : '';
			},
			enumerable: true,
		},
		senderPn: {
			get() {
				return this.sender;
			},
			enumerable: true,
		},
		fromMe: {
			get() {
				return areJidsSameUser(this.conn?.user.jid, this.sender) || this.key?.fromMe || false;
			},
		},
		mtype: {
			get() {
				if (!this.message) return '';
				const type = Object.keys(this.message);
				return (
					(!['senderKeyDistributionMessage', 'messageContextInfo'].includes(type[0]) && type[0]) || // Sometimes message in the front
					(type.length >= 3 && type[1] !== 'messageContextInfo' && type[1]) || // Sometimes message in midle if mtype length is greater than or equal to 3
					type[type.length - 1]
				); // common case
			},
			enumerable: true,
		},
		msg: {
			get() {
				if (!this.message) return null;
				return parseMessage(this.message[this.mtype]);
			},
		},
		mediaMessage: {
			get() {
				if (!this.message) return null;
				const Message =
					(this.msg?.url || this.msg?.directPath
						? {
								...this.message,
							}
						: extractMessageContent(this.message)) || null;
				if (!Message) return null;
				const mtype = Object.keys(Message)[0];
				return MediaType.includes(mtype) ? Message : null;
			},
			enumerable: true,
		},
		mediaType: {
			get() {
				let message;
				if (!(message = this.mediaMessage)) return null;
				return Object.keys(message)[0];
			},
			enumerable: true,
		},
		quoted: {
			get() {
				/**
				 * @type {ReturnType<typeof makeWASocket>}
				 */
				const self = this;
				const msg = self.msg;
				const contextInfo = msg?.contextInfo;
				const quoted = parseMessage(contextInfo?.quotedMessage);
				if (!msg || !contextInfo || !quoted) return null;
				const type = Object.keys(quoted)[0];
				let q = quoted[type];
				const text = typeof q === 'string' ? q : q.text;
				return Object.defineProperties(JSON.parse(JSON.stringify(typeof q === 'string' ? { text: q } : q)), {
					mtype: {
						get() {
							return type;
						},
						enumerable: true,
					},
					mediaMessage: {
						get() {
							const Message = (q.url || q.directPath ? { ...quoted } : extractMessageContent(quoted)) || null;
							if (!Message) return null;
							const mtype = Object.keys(Message)[0];
							return MediaType.includes(mtype) ? Message : null;
						},
						enumerable: true,
					},
					mediaType: {
						get() {
							let message;
							if (!(message = this.mediaMessage)) return null;
							return Object.keys(message)[0];
						},
						enumerable: true,
					},
					id: {
						get() {
							return contextInfo.stanzaId;
						},
						enumerable: true,
					},
					chat: {
						get() {
							return self.conn.getJid(contextInfo.remoteJid || self.chat);
						},
						enumerable: true,
					},
					isBaileys: {
						get() {
							return isBaileysId(this.id, self.conn, { isQuoted: true, fromMe: this.fromMe });
						},
						enumerable: true,
					},
					sender: {
						get() {
							const p = contextInfo.participant;
							const pAlt = contextInfo.participantAlt;

							// Auto-Capture Dual Identity dari quoted message
							if (p && pAlt && self.conn?.registerLid) {
								const cleanP = self.conn.decodeJid(p);
								const cleanAlt = self.conn.decodeJid(pAlt);
								if (cleanP && cleanAlt) {
									if (cleanP.endsWith('@lid') && cleanAlt.endsWith('@s.whatsapp.net')) {
										self.conn.registerLid(cleanP, cleanAlt);
									} else if (cleanP.endsWith('@s.whatsapp.net') && cleanAlt.endsWith('@lid')) {
										self.conn.registerLid(cleanAlt, cleanP);
									}
								}
							}

							let candidate = (pAlt && pAlt.endsWith('@s.whatsapp.net')) ? pAlt : (p || pAlt);
							if (self.isGroup) {
								candidate = candidate || '';
							} else {
								candidate = candidate || this.chat;
							}

							return self.conn.getJid(candidate);
						},
						enumerable: true,
					},
					senderLid: {
						get() {
							const p = contextInfo.participant;
							const pAlt = contextInfo.participantAlt;
							if (p && p.endsWith('@lid')) return self.conn.decodeJid(p);
							if (pAlt && pAlt.endsWith('@lid')) return self.conn.decodeJid(pAlt);
							return self.conn?.getLid ? self.conn.getLid(this.sender) : '';
						},
						enumerable: true,
					},
					senderPn: {
						get() {
							return this.sender;
						},
						enumerable: true,
					},
					fromMe: {
						get() {
							return areJidsSameUser(this.sender, self.conn?.user.jid);
						},
						enumerable: true,
					},
					text: {
						get() {
							return text || this.caption || this.contentText || this.selectedDisplayText || '';
						},
						enumerable: true,
					},
					mentionedJid: {
						get() {
							let raw = q.contextInfo?.mentionedJid || self.getQuotedObj()?.mentionedJid || [];
							return raw.map((jid) => self.conn.getJid(jid));
						},
						enumerable: true,
					},
					name: {
						get() {
							const sender = this.sender;
							return sender ? self.conn?.getName(sender) : null;
						},
						enumerable: true,
					},
					vM: {
						get() {
							return proto.WebMessageInfo.create({
								key: {
									fromMe: this.fromMe,
									remoteJid: this.chat,
									id: this.id,
								},
								message: quoted,
								...(self.isGroup
									? {
											participant: this.sender,
										}
									: {}),
							});
						},
					},
					fakeObj: {
						get() {
							return this.vM;
						},
					},
					download: {
						value(saveToFile = false) {
							const mtype = this.mediaType;
							return self.conn?.downloadM(this.mediaMessage[mtype], mtype.replace(/message/i, ''), saveToFile);
						},
						enumerable: true,
						configurable: true,
					},
					reply: {
						/**
						 * Reply to quoted message
						 * @param {String|Object} text
						 * @param {String|false} chatId
						 * @param {Object} options
						 */
						value(text, chatId, options) {
							return self.conn?.reply(chatId ? chatId : this.chat, text, this.vM, options);
						},
						enumerable: true,
					},
					copy: {
						/**
						 * Copy quoted message
						 */
						value() {
							const M = proto.WebMessageInfo;
							return smsg(self.conn, M.create(M.toObject(this.vM)));
						},
						enumerable: true,
					},
					forward: {
						/**
						 * Forward quoted message
						 * @param {String} jid
						 *  @param {Boolean} forceForward
						 */
						value(jid, force = false, options) {
							return self.conn?.sendMessage(
								jid,
								{
									forward: this.vM,
									force,
									...options,
								},
								{
									...options,
								}
							);
						},
						enumerable: true,
					},
					copyNForward: {
						/**
						 * Exact Forward quoted message
						 * @param {String} jid
						 * @param {Boolean|Number} forceForward
						 * @param {Object} options
						 */
						value(jid, forceForward = false, options) {
							return self.conn?.copyNForward(jid, this.vM, forceForward, options);
						},
						enumerable: true,
					},
					cMod: {
						/**
						 * Modify quoted Message
						 * @param {String} jid
						 * @param {String} text
						 * @param {String} sender
						 * @param {Object} options
						 */
						value(jid, text = '', sender = this.sender, options = {}) {
							return self.conn?.cMod(jid, this.vM, text, sender, options);
						},
						enumerable: true,
					},
					delete: {
						/**
						 * Delete quoted message
						 */
						value() {
							return self.conn?.sendMessage(this.chat, {
								delete: this.vM.key,
							});
						},
						enumerable: true,
					},
				});
			},
			enumerable: true,
		},
		_text: {
			value: null,
			writable: true,
		},

		text: {
			get() {
				const msg = this.msg;
				const text = (typeof msg === 'string' ? msg : msg?.text) || msg?.caption || msg?.contentText || msg?.selectedDisplayText || msg?.hydratedTemplate?.hydratedContentText || '';
				if (typeof this._text === 'string') return this._text;
				return text;
			},

			set(str) {
				this._text = str;
			},

			enumerable: true,
		},

		mentionedJid: {
			get() {
				let raw = (this.msg?.contextInfo?.mentionedJid?.length && this.msg.contextInfo.mentionedJid) || [];
				return raw.map((jid) => this.conn.getJid(jid));
			},
			enumerable: true,
		},
		name: {
			get() {
				return (!nullish(this.pushName) && this.pushName) || this.conn?.getName(this.sender);
			},
			enumerable: true,
		},
		download: {
			value(saveToFile = false) {
				const mtype = this.mediaType;
				return this.conn?.downloadM(this.mediaMessage[mtype], mtype.replace(/message/i, ''), saveToFile);
			},
			enumerable: true,
			configurable: true,
		},
		reply: {
			value(text, chatId, options) {
				return this.conn?.reply(chatId ? chatId : this.chat, text, this, options);
			},
		},
		edit: {
			value(text, key) {
				return this.conn.sendMessage(this.chat, { text, edit: key });
			},
		},
		react: {
			value(emoji) {
				return this.conn.sendMessage(this.chat, {
					react: { text: emoji, key: this.key },
				});
			},
		},
		copy: {
			value() {
				const M = proto.WebMessageInfo;
				return smsg(this.conn, M.create(M.toObject(this)));
			},
			enumerable: true,
		},
		forward: {
			value(jid, force = false, options = {}) {
				return this.conn?.sendMessage(
					jid,
					{
						forward: this,
						force,
						...options,
					},
					{
						...options,
					}
				);
			},
			enumerable: true,
		},
		copyNForward: {
			value(jid, forceForward = false, options = {}) {
				return this.conn?.copyNForward(jid, this, forceForward, options);
			},
			enumerable: true,
		},
		cMod: {
			value(jid, text = '', sender = this.sender, options = {}) {
				return this.conn?.cMod(jid, this, text, sender, options);
			},
			enumerable: true,
		},
		getQuotedObj: {
			value() {
				if (!this.quoted.id) return null;
				const q = proto.WebMessageInfo.create(this.conn?.loadMessage(this.quoted.id) || this.quoted.vM);
				return smsg(this.conn, q);
			},
			enumerable: true,
		},
		getQuotedMessage: {
			get() {
				return this.getQuotedObj;
			},
		},
		delete: {
			value() {
				return this.conn?.sendMessage(this.chat, {
					delete: this.key,
				});
			},
			enumerable: true,
		},
	});
}

export function logic(check, inp, out) {
	if (inp.length !== out.length) throw new Error('Input and Output must have same length');
	for (let i in inp) if (util.isDeepStrictEqual(check, inp[i])) return out[i];
	return null;
}

function parseMessage(content) {
	content = extractMessageContent(content);
	if (content && content.viewOnceMessageV2Extension) {
		content = content.viewOnceMessageV2Extension.message;
	}
	if (content && content.protocolMessage && content.protocolMessage.type == 14) {
		let type = getContentType(content.protocolMessage);
		content = content.protocolMessage[type];
	}
	if (content && content.message) {
		let type = getContentType(content.message);
		content = content.message[type];
	}

	return content;
}

const getContentType = (content) => {
	if (content) {
		const keys = Object.keys(content);
		const key = keys.find((k) => (k === 'conversation' || k.endsWith('Message') || k.includes('V2') || k.includes('V3')) && k !== 'senderKeyDistributionMessage');
		return key;
	}
};

export function protoType() {
	Buffer.prototype.toArrayBuffer = function toArrayBufferV2() {
		const ab = new ArrayBuffer(this.length);
		const view = new Uint8Array(ab);
		for (let i = 0; i < this.length; ++i) {
			view[i] = this[i];
		}
		return ab;
	};
	/**
	 * @returns {ArrayBuffer}
	 */
	Buffer.prototype.toArrayBufferV2 = function toArrayBuffer() {
		return this.buffer.slice(this.byteOffset, this.byteOffset + this.byteLength);
	};
	/**
	 * @returns {Buffer}
	 */
	ArrayBuffer.prototype.toBuffer = function toBuffer() {
		return Buffer.from(new Uint8Array(this));
	};
	// /**
	//  * @returns {String}
	//  */
	// Buffer.prototype.toUtilFormat = ArrayBuffer.prototype.toUtilFormat = Object.prototype.toUtilFormat = Array.prototype.toUtilFormat = function toUtilFormat() {
	//     return util.format(this)
	// }
	Uint8Array.prototype.getFileType =
		ArrayBuffer.prototype.getFileType =
		Buffer.prototype.getFileType =
			async function getFileType() {
				return await fileTypeFromBuffer(this);
			};
	/**
	 * @returns {Boolean}
	 */
	String.prototype.isNumber = Number.prototype.isNumber = isNumber;
	/**
	 *
	 * @returns {String}
	 */
	String.prototype.capitalize = function capitalize() {
		return this.charAt(0).toUpperCase() + this.slice(1, this.length);
	};
	/**
	 * @returns {String}
	 */
	String.prototype.capitalizeV2 = function capitalizeV2() {
		const str = this.split(' ');
		return str.map((v) => v.capitalize()).join(' ');
	};
	String.prototype.decodeJid = function decodeJid() {
		if (/:\d+@/gi.test(this)) {
			const decode = jidDecode(this) || {};
			return ((decode.user && decode.server && decode.user + '@' + decode.server) || this).trim();
		} else return this.trim();
	};
	/**
	 * number must be milliseconds
	 * @returns {string}
	 */
	Number.prototype.toTimeString = function toTimeString() {
		// const milliseconds = this % 1000
		const seconds = Math.floor((this / 1000) % 60);
		const minutes = Math.floor((this / (60 * 1000)) % 60);
		const hours = Math.floor((this / (60 * 60 * 1000)) % 24);
		const days = Math.floor(this / (24 * 60 * 60 * 1000));
		return ((days ? `${days} hari ` : '') + (hours ? `${hours} jam ` : '') + (minutes ? `${minutes} menit ` : '') + (seconds ? `${seconds} detik` : '')).trim();
	};
	Number.prototype.getRandom = String.prototype.getRandom = Array.prototype.getRandom = getRandom;
}

function isNumber() {
	const int = parseInt(this);
	return typeof int === 'number' && !isNaN(int);
}

function getRandom() {
	if (Array.isArray(this) || this instanceof String) return this[Math.floor(Math.random() * this.length)];
	return Math.floor(Math.random() * this);
}

/**
 * ??
 * @link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/Nullish_coalescing_operator
 * @returns {boolean}
 */
function nullish(args) {
	return !(args !== null && args !== undefined);
}
