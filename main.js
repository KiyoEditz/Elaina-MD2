//process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0';
import './config.js';

import { createRequire } from 'module'; // Bring in the ability to create the 'require' method
import path, { join } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
global.__filename = function filename(pathURL = import.meta.url, rmPrefix = process.platform !== 'win32') {
	return rmPrefix ? (/file:\/\/\//.test(pathURL) ? fileURLToPath(pathURL) : pathURL) : pathToFileURL(pathURL).toString();
};
global.__dirname = function dirname(pathURL) {
	return path.dirname(global.__filename(pathURL, true));
};
global.__require = function require(dir = import.meta.url) {
	return createRequire(dir);
};

import fs from 'fs';
import { spawn } from 'child_process';
import { tmpdir } from 'os';
import { format } from 'util';
import { parentPort } from 'worker_threads';
import { makeWASocket, protoType, serialize } from './lib/simple.js';
import chalk from 'chalk';
import pino from 'pino';
import syntaxerror from 'syntax-error';
import { initDatabase, loadDatabase as loadSqliteDatabase, saveDatabase as saveSqliteDatabase, migrateFromBackup } from './lib/sqliteDatabase.js';

import useSQLiteAuthState from './lib/useSQLite.js';

import { Browsers, fetchLatestWaWebVersion, jidNormalizedUser, makeCacheableSignalKeyStore } from 'baileys';

protoType();
serialize();

const __dirname = global.__dirname(import.meta.url);

global.opts = {};
global.timestamp = { start: new Date() };
global.prefix = new RegExp('^[' + (global.opts['prefix'] || '!+/#.') + ']');
global.db = {
	sqlite: null,
	data: null,
	async read() {
		global.loadDatabase();
		return global.db.data;
	},
	async write() {
		global.saveDatabase();
	},
};
global.DATABASE = global.db;

global.loadDatabase = function () {
	if (!global.db.sqlite) {
		global.db.sqlite = initDatabase('./data/database.db');
		// Jika database baru kosong dan ada backup lama, otomatis migrasikan
		migrateFromBackup(global.db.sqlite, './data/database_old_backup.db');
	}

	if (global.db.data !== null) return;

	try {
		global.db.data = {
			users: {},
			chats: {},
			settings: {},
			sessions: {},
			stats: {},
			msgs: {},
			menfess: {},
			sticker: {},
			chara: '',
			...(loadSqliteDatabase(global.db.sqlite) || {}),
		};
	} catch (e) {
		console.error('[DB] Gagal memuat database SQLite:', e);
		global.db.data = {
			users: {},
			chats: {},
			settings: {},
			sessions: {},
			stats: {},
			msgs: {},
			menfess: {},
			sticker: {},
			chara: '',
		};
	}
};
global.saveDatabase = function () {
	if (global.db?.sqlite && global.db?.data) {
		try {
			saveSqliteDatabase(global.db.sqlite, global.db.data);
		} catch (e) {
			console.error('[DB] Gagal menyimpan database SQLite:', e);
		}
	}
};
loadDatabase();

const { state, saveCreds, db: sessionDB } = await useSQLiteAuthState('sessions');
const { version, isLatest } = await fetchLatestWaWebVersion().catch(() => ({
	version: [2, 3000, 1048092860],
	isLatest: false,
}));
console.log(chalk.green(`Using WA Web v${version.join('.')}, isLatest: ${isLatest}`));
const connectionOptions = {
	auth: {
		creds: state.creds,
		keys: makeCacheableSignalKeyStore(state.keys, pino().child({ level: 'fatal', stream: 'store' })),
	},
	version,
	logger: pino({ level: 'silent' }),
	browser: Browsers.ubuntu('Edge'),
	generateHighQualityLinkPreview: true,
	syncFullHistory: false,
	shouldSyncHistoryMessage: () => false,
	markOnlineOnConnect: true,
	connectTimeoutMs: 60_000,
	keepAliveIntervalMs: 30_000,
	retryRequestDelayMs: 250,
	maxMsgRetryCount: 5,
	getMessage: async (key) => {
		if (key?.remoteJid) jidNormalizedUser(key.remoteJid);
		let msg = await (global.conn?.loadMessage ? global.conn.loadMessage(key.id) : null);
		return msg?.message || '';
	},
	cachedGroupMetadata: (jid) => global.conn?.chats?.[jid],
};

function syncDualJidCache(sock) {
	if (global.db?.data?.lid && sock?.isLid) {
		for (const [lid, jid] of Object.entries(global.db.data.lid)) {
			sock.isLid.set(lid, jid);
			if (sock.isPn) sock.isPn.set(jid, lid);
		}
	}
}

global.conn = makeWASocket(connectionOptions);
syncDualJidCache(global.conn);

let pairingRequested = false;
async function triggerPairingCode(sock) {
	if (pairingRequested || sock?.authState?.creds?.registered) return;
	let phoneNumber = global.pairingNumber ? global.pairingNumber.toString().replace(/[^0-9]/g, '') : '';
	if (phoneNumber.startsWith('0')) phoneNumber = '62' + phoneNumber.slice(1);
	if (!phoneNumber) {
		console.log(chalk.red('[PAIRING] global.pairingNumber belum diisi di config.js!'));
		return;
	}
	pairingRequested = true;
	console.log(chalk.bgWhite(chalk.blue('Generating code...')));
	const requestPairing = async (retry = 0) => {
		const activeConn = global.conn || sock;
		if (activeConn?.authState?.creds?.registered) return;
		try {
			let code = await activeConn.requestPairingCode(phoneNumber);
			code = code?.match(/.{1,4}/g)?.join('-') || code;
			console.log(chalk.black(chalk.bgGreen(`Your Pairing Code : `)), chalk.black(chalk.white(code)));
			console.log(chalk.cyan('Masukkan kode di WhatsApp > Perangkat Tertaut > Tautkan dengan nomor telepon.'));
		} catch (e) {
			if (retry < 5) {
				console.log(chalk.yellow(`Waiting for connection to be ready, retrying pairing code in 3s (${retry + 1}/5)...`));
				setTimeout(() => requestPairing(retry + 1), 3000);
			} else {
				pairingRequested = false;
				console.error('Failed to get pairing code:', e?.message || e);
			}
		}
	};
	setTimeout(() => requestPairing(), 2000);
}

if (!fs.existsSync('./tmp')) fs.mkdirSync('./tmp', { recursive: true });

if (global.db) {
	setInterval(() => {
		if (global.db.data && global.db.sqlite) {
			global.saveDatabase();
		}

		// Cross-platform tmp cleanup (files older than 10 minutes)
		try {
			const now = Date.now();
			for (const file of fs.readdirSync('./tmp')) {
				if (file === '.file' || file === '.gitkeep') continue;
				const full = join('./tmp', file);
				const stat = fs.statSync(full);
				if (stat.isFile() && now - stat.mtimeMs > 10 * 60 * 1000) {
					fs.unlinkSync(full);
				}
			}
		} catch {}
	}, 5000);
}

// Auto restart saat RAM penuh (dinonaktifkan di Windows) + batas cache conn.chats
const isWindows = process.platform === 'win32';
const ramCheck = setInterval(() => {
	const maxRam = global.ram_usage ?? (isWindows ? 0 : 1500 * 1024 * 1024);
	if (!isWindows && maxRam > 0) {
		const ramUsage = process.memoryUsage().rss;
		if (ramUsage >= maxRam) {
			console.log(chalk.red(`[RAM GUARD] Penggunaan RAM ${(ramUsage / 1024 / 1024).toFixed(1)} MB melewati batas ${(maxRam / 1024 / 1024).toFixed(0)} MB. Menyimpan DB & me-restart bot...`));
			clearInterval(ramCheck);
			if (global.db?.data && global.db?.sqlite) global.saveDatabase();
			if (parentPort) parentPort.postMessage('restart');
			else process.exit(1);
			return;
		}
	}

	// Batasi ukuran cache pesan & non-group chats di RAM agar tidak membengkak
	if (global.conn?.chats) {
		const chatEntries = Object.entries(global.conn.chats);
		for (const [, chatObj] of chatEntries) {
			if (chatObj?.messages && typeof chatObj.messages === 'object') {
				const msgs = Object.entries(chatObj.messages);
				if (msgs.length > 30) {
					chatObj.messages = Object.fromEntries(msgs.slice(-30));
				}
			}
		}
		if (chatEntries.length > 500) {
			const privateChats = chatEntries.filter(([jid]) => !jid.endsWith('@g.us'));
			const toRemove = privateChats.slice(0, Math.max(0, chatEntries.length - 500));
			for (const [jid] of toRemove) delete global.conn.chats[jid];
		}
	}
}, 60 * 1000);

async function connectionUpdate(update) {
	const { receivedPendingNotifications, connection, lastDisconnect, isOnline, qr } = update;

	if (connection === 'connecting') console.log(chalk.redBright('⚡ Mengaktifkan Bot, Mohon tunggu sebentar...'));

	// Minta pairing code hanya setelah WebSocket siap (event qr / connecting) agar tidak race condition
	if ((qr || connection === 'connecting') && !conn.authState.creds.registered && !pairingRequested) {
		triggerPairingCode(global.conn || conn);
	}

	if (connection === 'open') {
		pairingRequested = false;
		console.log(chalk.green('✅ Tersambung'));
		// Otomatis sinkronisasi peserta grup dan merge duplikat @lid ke nomor WhatsApp
		setTimeout(async () => {
			try {
				const { mergeLidUsers } = await import('./lib/lidMerge.js');
				await mergeLidUsers(conn);
			} catch (err) {
				console.error('[Dual-JID System Error]', err);
			}
		}, 5000);
	}

	if (isOnline === true) console.log(chalk.green('Status Aktif'));
	else if (isOnline === false) console.log(chalk.red('Status Mati'));

	if (receivedPendingNotifications) console.log(chalk.yellow('Menunggu Pesan Baru'));

	// if (connection === 'close') console.log(chalk.red('⏱️ Koneksi terputus & mencoba menyambung ulang...'))

	const output = lastDisconnect?.error?.output;
	if (output?.payload) {
		if (output.statusCode === 401) {
			const reason = output.payload?.message || lastDisconnect?.error?.message || 'Unauthorized';
			const wasRegistered = Boolean(conn.authState?.creds?.registered);
			console.log(chalk.red(`Session logged out (401: ${reason}). Recreate session...`));
			try {
				sessionDB?.close();
			} catch {}
			try {
				fs.rmSync('./sessions', { recursive: true, force: true });
			} catch {}
			if (!wasRegistered) {
				console.log(chalk.yellow('[PAIRING] Pairing ditolak/timeout oleh WhatsApp (401). Cek nomor di config.js, pastikan perangkat tertaut belum penuh (maks 4), atau tunggu beberapa detik lalu ketik "restart".'));
				return;
			}
			setTimeout(() => {
				if (parentPort) parentPort.postMessage('restart');
				else process.exit(1);
			}, 3000);
			return;
		} else if (output.statusCode === 403) {
			console.log(chalk.red('WhatsApp account banned :D'));
			process.exit(0);
		} else if (output.statusCode === 515) {
			console.log(chalk.yellow('Restart Required, Restarting....'));
		} else if (output.statusCode === 428) {
			console.log(chalk.yellow('Connection closed, Restarting....'));
		} else if (output.statusCode === 408) {
			console.log(chalk.yellow('Connection timed out, Restarting....'));
		} else {
			console.log(chalk.red(output.payload.message));
		}
		await global.reloadHandler(true);
	}

	if (!global.db.data) await global.loadDatabase();
}

// let strQuot = /(["'])(?:(?=(\\?))\2.)*?\1/

let isInit = true;
let handler = await import('./handler.js');
global.reloadHandler = async function (restatConn) {
	try {
		const Handler = await import(`./handler.js?update=${Date.now()}`).catch(console.error);
		if (Object.keys(Handler || {}).length) handler = Handler;
	} catch (e) {
		console.error(e);
	}
	if (restatConn) {
		const oldChats = global.conn.chats;
		try {
			global.conn.ws.close();
		} catch {}
		conn.ev.removeAllListeners();
		global.conn = makeWASocket(connectionOptions, { chats: oldChats });
		syncDualJidCache(global.conn);
		isInit = true;
	}
	if (!isInit) {
		conn.ev.off('messages.upsert', conn.handler);
		conn.ev.off('group-participants.update', conn.participantsUpdate);
		conn.ev.off('groups.update', conn.groupsUpdate);
		conn.ev.off('message.delete', conn.onDelete);
		conn.ev.off('connection.update', conn.connectionUpdate);
		conn.ev.off('creds.update', conn.credsUpdate);
		if (conn.onCall) conn.ev.off('call', conn.onCall);
	}

	conn.welcome =
		'✦━━━━━━[ *WELCOME* ]━━━━━━✦\n\n┏––––––━━━━━━━━•\n│⫹⫺ @subject\n┣━━━━━━━━┅┅┅\n│( 👋 Hallo @user)\n├[ *INTRO* ]—\n│ *Nama:* \n│ *Umur:* \n│ *Gender:*\n┗––––––━━┅┅┅\n\n––––––┅┅ *DESCRIPTION* ┅┅––––––\n@desc';
	conn.bye = '✦━━━━━━[ *GOOD BYE* ]━━━━━━✦\nSayonara *@user* 👋( ╹▽╹ )';
	conn.spromote = '@user sekarang admin!';
	conn.sdemote = '@user sekarang bukan admin!';
	conn.sDesc = 'Deskripsi telah diubah ke \n@desc';
	conn.sSubject = 'Judul grup telah diubah ke \n@subject';
	conn.sIcon = 'Icon grup telah diubah!';
	conn.sRevoke = 'Link group telah diubah ke \n@revoke';
	conn.handler = handler.handler.bind(global.conn);
	conn.participantsUpdate = handler.participantsUpdate.bind(global.conn);
	conn.groupsUpdate = handler.groupsUpdate.bind(global.conn);
	conn.onDelete = handler.deleteUpdate.bind(global.conn);
	conn.connectionUpdate = connectionUpdate.bind(global.conn);
	conn.credsUpdate = saveCreds.bind(global.conn);
	conn.onCall = async (calls) => {
		for (const call of calls) {
			const { id, from, status } = call;
			const settings = global.db.data?.settings?.[conn.user?.jid];
			if (status === 'offer' && settings?.anticall) {
				await conn.rejectCall(id, from);
				console.log('Menolak panggilan dari', from);
			}
		}
	};

	conn.ev.on('call', conn.onCall);
	conn.ev.on('messages.upsert', conn.handler);
	conn.ev.on('group-participants.update', conn.participantsUpdate);
	conn.ev.on('groups.update', conn.groupsUpdate);
	conn.ev.on('message.delete', conn.onDelete);
	conn.ev.on('connection.update', conn.connectionUpdate);
	conn.ev.on('creds.update', conn.credsUpdate);
	isInit = false;
	return true;
};

await global.reloadHandler();

const pluginFolder = global.__dirname(join(__dirname, './plugins/index'));
const pluginFilter = (filename) => /\.js$/.test(filename);
global.plugins = {};
async function filesInit() {
	for (let filename of fs.readdirSync(pluginFolder).filter(pluginFilter)) {
		try {
			let file = global.__filename(join(pluginFolder, filename));
			const module = await import(file);
			global.plugins[filename] = module.default || module;
		} catch (e) {
			conn.logger.error(`❌ Failed to load plugins ${filename}: ${e}`);
			delete global.plugins[filename];
		}
	}
}
filesInit()
	.then((_) => console.log(`Successfully Loaded ${Object.keys(global.plugins).length} Plugins`))
	.catch(console.error);

global.reload = async (_ev, filename) => {
	if (pluginFilter(filename)) {
		let dir = global.__filename(join(pluginFolder, filename), true);
		if (filename in global.plugins) {
			if (fs.existsSync(dir)) conn.logger.info(`re - require plugin '${filename}'`);
			else {
				conn.logger.warn(`deleted plugin '${filename}'`);
				return delete global.plugins[filename];
			}
		} else conn.logger.info(`requiring new plugin '${filename}'`);
		let err = syntaxerror(fs.readFileSync(dir), filename, {
			sourceType: 'module',
			allowAwaitOutsideFunction: true,
		});
		if (err) conn.logger.error(`syntax error while loading '${filename}'\n${format(err)}`);
		else
			try {
				const module = await import(`${global.__filename(dir)}?update=${Date.now()}`);
				global.plugins[filename] = module.default || module;
			} catch (e) {
				conn.logger.error(`error require plugin '${filename}\n${format(e)}'`);
			} finally {
				global.plugins = Object.fromEntries(Object.entries(global.plugins).sort(([a], [b]) => a.localeCompare(b)));
			}
	}
};
Object.freeze(global.reload);
fs.watch(pluginFolder, global.reload);

// Quick Test
async function _quickTest() {
	let test = await Promise.all(
		[
			spawn('ffmpeg'),
			spawn('ffprobe'),
			spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-filter_complex', 'color', '-frames:v', '1', '-f', 'webp', '-']),
			spawn('convert'),
			spawn('magick'),
			spawn('gm'),
			spawn('find', ['--version']),
		].map((p) => {
			return Promise.race([
				new Promise((resolve) => {
					p.on('close', (code) => {
						resolve(code !== 127);
					});
				}),
				new Promise((resolve) => {
					p.on('error', (_) => resolve(false));
				}),
			]);
		})
	);
	let [ffmpeg, ffprobe, ffmpegWebp, convert, magick, gm, find] = test;
	//console.log(test)
	let s = (global.support = {
		ffmpeg,
		ffprobe,
		ffmpegWebp,
		convert,
		magick,
		gm,
		find,
	});
	// require('./lib/sticker').support = s
	Object.freeze(global.support);

	if (!s.ffmpeg) conn.logger.warn('Please install ffmpeg for sending videos (apt install ffmpeg)');
	if (s.ffmpeg && !s.ffmpegWebp) conn.logger.warn('Stickers may not animated without libwebp on ffmpeg (--enable-ibwebp while compiling ffmpeg)');
	if (!s.convert && !s.magick && !s.gm) conn.logger.warn('Stickers may not work without imagemagick if libwebp on ffmpeg doesnt isntalled (apt install imagemagick)');
}

_quickTest()
	.then(() => conn.logger.info('☑️ Quick Test Done'))
	.catch(console.error);

let dbClosed = false;
function closeDB() {
	if (dbClosed) return;
	dbClosed = true;
	try {
		if (global.db?.sqlite && global.db?.data) {
			global.saveDatabase();
		}
		if (global.db?.sqlite) {
			global.db.sqlite.close();
		}
		if (sessionDB) {
			sessionDB.close();
		}
		console.log('Database closed');
	} catch (e) {
		console.error(e);
	}
}
process.on('uncaughtException', console.error);
process.on('exit', closeDB);
process.on('SIGINT', () => {
	closeDB();
	process.exit(0);
});
process.on('SIGTERM', () => {
	closeDB();
	process.exit(0);
});
