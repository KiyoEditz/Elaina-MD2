import { smsg } from './lib/simple.js';
import { format } from 'util';
import { fileURLToPath } from 'url';
import path from 'path';
import { unwatchFile, watchFile, existsSync, readFileSync } from 'fs';
import chalk from 'chalk';
import initDbData from './lib/database.js';
import printMessage from './lib/print.js';

let bootOwners = [];
try {
	if (existsSync('./lib/boot master.json')) {
		bootOwners = JSON.parse(readFileSync('./lib/boot master.json', 'utf8')).boot || [];
	}
} catch {}

/**
 * Handle messages upsert
 * @param {import('baileys').BaileysEventMap<unknown>['messages.upsert']} groupsUpdate
 */
export async function handler(chatUpdate) {
	if (!chatUpdate) return;
	this.pushMessage(chatUpdate.messages).catch(console.error);
	let m = chatUpdate.messages[chatUpdate.messages.length - 1];
	if (!m) return;
	if (global.db.data == null) await global.loadDatabase();
	try {
		// Cache pesan ViewOnce (maks 200 entri) untuk plugin tools-readviewonce.js sebelum WhatsApp menghapus mediaKey saat di-quote
		if (m?.key?.id && m?.message) {
			const rawMsg = m.message;
			const voInner =
				rawMsg.viewOnceMessage?.message ||
				rawMsg.viewOnceMessageV2?.message ||
				rawMsg.viewOnceMessageV2Extension?.message ||
				(rawMsg.imageMessage?.viewOnce ? { imageMessage: rawMsg.imageMessage } : null) ||
				(rawMsg.videoMessage?.viewOnce ? { videoMessage: rawMsg.videoMessage } : null) ||
				(rawMsg.audioMessage?.viewOnce ? { audioMessage: rawMsg.audioMessage } : null);
			if (voInner) {
				if (!global.__voCache) global.__voCache = new Map();
				global.__voCache.set(m.key.id, voInner);
				if (global.__voCache.size > 200) {
					const oldestKey = global.__voCache.keys().next().value;
					if (oldestKey) global.__voCache.delete(oldestKey);
				}
			}
		}

		m = smsg(this, m) || m;
		if (!m) return;
		m.exp = 0;
		m.limit = false;

		if (!m.sender || typeof m.sender !== 'string' || m.sender.endsWith('@broadcast') || m.sender.endsWith('@newsletter')) return;
		initDbData(m, this);

		if (typeof m.text !== 'string') m.text = '';

		const resolvedSender = (this.getJid ? this.getJid(m.sender) : m.sender) || m.sender;
		const botSettings = global.db.data.settings[this.user.jid] || {};
		const ownerNumbers = [...(global.owner || []).map((v) => (Array.isArray(v) ? v[0] : v)), ...bootOwners];
		const ownerJids = [conn.decodeJid(global.conn.user.id), ...ownerNumbers]
			.filter(Boolean)
			.map((v) => String(v).replace(/[^0-9]/g, '') + '@s.whatsapp.net');
		const isROwner = ownerJids.includes(resolvedSender) || ownerJids.includes(m.sender);
		const isOwner =
			isROwner ||
			(botSettings.owner && (botSettings.owner === resolvedSender || botSettings.owner === m.sender)) ||
			m.fromMe;
		const modJids = (global.mods || []).map((v) => String(v).replace(/[^0-9]/g, '') + '@s.whatsapp.net');
		const isMods = isOwner || modJids.includes(resolvedSender) || modJids.includes(m.sender);
		const senderData =
			global.db.data.users[resolvedSender] ||
			global.db.data.users[m.sender] ||
			(m.senderLid ? global.db.data.users[m.senderLid] : null);
		if (senderData && senderData.premiumTime > 0 && Date.now() >= senderData.premiumTime) {
			senderData.premiumTime = 0;
			senderData.premium = false;
		}
		const premJids = (global.prems || []).map((v) => String(v).replace(/[^0-9]/g, '') + '@s.whatsapp.net');
		const isUserPrem = Boolean(
			(senderData?.premium && (!senderData.premiumTime || senderData.premiumTime > Date.now())) ||
				senderData?.premiumTime > Date.now()
		);
		const isPrems =
			isROwner ||
			isUserPrem ||
			premJids.includes(resolvedSender) ||
			premJids.includes(m.sender);

		const ___dirname = path.join(path.dirname(fileURLToPath(import.meta.url)), './plugins');

		// Jalankan semua hook plugin.all di loop terpisah sebelum loop command utama (disamakan dengan Elaina-MD)
		for (let name in global.plugins) {
			let plugin = global.plugins[name];
			if (!plugin || plugin.disabled || typeof plugin.all !== 'function') continue;
			const __filename = path.join(___dirname, name);
			try {
				const allExtra = Object.assign(chatUpdate || {}, {
					isOwner,
					isROwner,
					chatUpdate,
					__dirname: ___dirname,
					__filename,
				});
				await plugin.all.call(this, m, allExtra);
			} catch (e) {
				if (typeof e === 'string') continue;
				console.error(e);
				for (let [jid] of global.owner.filter(([number, _, isDeveloper]) => isDeveloper && number)) {
					let data = (await conn.onWhatsApp(jid))[0] || {};
					if (data.exists) m.reply(`*Plugin:* ${name}\n*Sender:* ${m.sender}\n*Chat:* ${m.chat}\n*Command:* ${m.text}\n\n\`\`\`${format(e)}\`\`\``.trim(), data.jid);
				}
			}
		}

		if (botSettings.public === false && !isOwner && !m.fromMe) return;

		if (m.isBaileys) return;
		m.exp += Math.ceil(Math.random() * 10);

		let usedPrefix;
		let _user = global.db.data && global.db.data.users && global.db.data.users[m.sender];

		const groupMetadata = (m.isGroup ? (conn.chats[m.chat] || {}).metadata || (await this.groupMetadata(m.chat).catch((_) => null)) : {}) || {};
		const participants = (m.isGroup ? groupMetadata.participants : []) || [];
		if (m.isGroup && participants.length > 0 && this.registerLid) {
			for (const p of participants) {
				const real = p.phoneNumber || p.jid || p.id;
				if (p.lid && real) {
					this.registerLid(p.lid, real);
				}
			}
		}
		const user = (m.isGroup ? participants.find((u) => conn.getJid(u.id) === m.sender || (u.lid && u.lid === m.senderLid)) : {}) || {}; // User Data
		const bot = (m.isGroup ? participants.find((u) => conn.getJid(u.id) == this.user.jid || (u.lid && u.lid === this.user.lid)) : {}) || {}; // Your Data
		const isRAdmin = user?.admin == 'superadmin' || false;
		const isAdmin = isRAdmin || user?.admin == 'admin' || false; // Is User Admin?
		const isBotAdmin = bot?.admin || false; // Are you Admin?

		for (let name in global.plugins) {
			let plugin = global.plugins[name];
			if (!plugin) continue;
			if (plugin.disabled) continue;
			const __filename = path.join(___dirname, name);
			if (plugin.tags && plugin.tags.includes('admin') && !botSettings.restrict) {
				// global.dfail('restrict', m, this)
				continue;
			}
			const str2Regex = (str) => str.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&');
			let _prefix = plugin.customPrefix ? plugin.customPrefix : conn.prefix ? conn.prefix : global.prefix;
			let match = (
				_prefix instanceof RegExp // RegExp Mode?
					? [[_prefix.exec(m.text), _prefix]]
					: Array.isArray(_prefix) // Array?
						? _prefix.map((p) => {
							let re =
								p instanceof RegExp // RegExp in Array?
									? p
									: new RegExp(str2Regex(p));
							return [re.exec(m.text), re];
						})
						: typeof _prefix === 'string' // String?
							? [[new RegExp(str2Regex(_prefix)).exec(m.text), new RegExp(str2Regex(_prefix))]]
							: [[[], new RegExp()]]
			).find((p) => p[1]);
			if (typeof plugin.before === 'function') {
				if (
					await plugin.before.call(this, m, {
						match,
						conn: this,
						participants,
						groupMetadata,
						user,
						bot,
						isROwner,
						isOwner,
						isMods,
						isRAdmin,
						isAdmin,
						isBotAdmin,
						isPrems,
						chatUpdate,
						__dirname: ___dirname,
						__filename,
					})
				)
					continue;
			}
			if (typeof plugin !== 'function') continue;
			if ((usedPrefix = (match[0] || '')[0])) {
				let noPrefix = m.text.replace(usedPrefix, '');
				let [command, ...args] = noPrefix.trim().split` `.filter((v) => v);
				args = args || [];
				let _args = noPrefix.trim().split` `.slice(1);
				let text = _args.join` `;
				command = (command || '').toLowerCase();
				let fail = plugin.fail || global.dfail; // When failed
				let isAccept =
					plugin.command instanceof RegExp // RegExp Mode?
						? plugin.command.test(command)
						: Array.isArray(plugin.command) // Array?
							? plugin.command.some((cmd) =>
								cmd instanceof RegExp // RegExp in Array?
									? cmd.test(command)
									: cmd === command
							)
							: typeof plugin.command === 'string' // String?
								? plugin.command === command
								: false;

				if (!isAccept) continue;
				m.plugin = name;
				if (!isOwner && (m.chat in global.db.data.chats || m.sender in global.db.data.users)) {
					let chat = global.db.data.chats[m.chat];
					let userDb = global.db.data.users[m.sender];

					// Mode grup only: balas info seperti Elaina-MD (tetap izinkan .claim kode di PC)
					const isClaimKode = name === 'xp-daily.js' && /kode/i.test(text);
					if (!m.isGroup && !isPrems && !isClaimKode && (botSettings.groupOnly || botSettings.gconly)) {
						return m.reply('Saat ini bot sedang *mode grup* jadi hanya bisa digunakan digrup saja\n\n' + (global.group || ''));
					}

					const unbanChatExempt = ['main-delete.js', 'owner-unbanchat.js', 'group-bot-on-off.js', 'main-setting.js', 'group-info.js'];
					if (!unbanChatExempt.includes(name) && chat?.isBanned) {
						return m.reply(
							`_Bot telah dinonaktifkan untuk chat ${this.getName(m.chat)}_ ${this.readmore}\n\n${
								m.isGroup && isAdmin
									? `Silahkan aktifkan ketik ${usedPrefix}bot pada group`
									: m.isGroup
										? `Tunggu hingga admin mengaktifkan kembali`
										: `Silahkan aktifkan ketik ${usedPrefix}bot`
							}`,
							m.sender
						);
					}
					const unbanUserExempt = ['owner-unbanuser.js', 'owner-_unban.js', 'xp-profile.js', 'main-creator.js'];
					if (!unbanUserExempt.includes(name) && userDb?.banned) {
						const remaining = userDb.bannedtime > Date.now() ? `\nHitung mundur: ${this.msToDate(userDb.bannedtime - Date.now())}` : '';
						return m.reply(`*Kamu telah dibanned..*\n_Dikarenakan pelanggaran aturan Bot_${remaining}\n\nHubungi owner untuk membuka ban.`);
					}
					if (m.isGroup && chat && chat.game === false && plugin.tags && plugin.tags.includes('game')) {
						return m.reply(`Game sedang dimatikan untuk chat ini.\nSilahkan ketik *${usedPrefix}on game* atau *${usedPrefix}setting*`);
					}
				}

				if (m.isGroup) {
					let chat = global.db.data.chats[m.chat];
					if (chat) {
						if (chat.permanent || (chat.gcdate && chat.gcdate > Date.now())) {
							chat.init = true;
						}
						const allowedPlugins = [
							'owner-exec.js',
							'owner-exec2.js',
							'owner-expired.js',
							'owner-leavegc.js',
							'owner-banchat.js',
							'owner-unbanchat.js',
							'group-bot-on-off.js',
							'main-setting.js',
							'main-sewa.js',
							'group-redeem_use.js',
						];
						if (!allowedPlugins.includes(name) && !chat.init && !chat.isBanned && !isOwner) {
							let botNumber = (this.user?.jid || global.conn?.user?.jid || '').split('@')[0];
							return this.reply(
								m.chat,
								`Group ini belum diaktivasi\n*Dapatkan kode aktivasi* kemudian ketik ${usedPrefix}use _KODEREDEEMNYA_\n\n*Jika kamu belum punya kode, silahkan ketik _.claim kode_ di _chat pribadi_ untuk mendapatkan kode\nhttps://wa.me/${botNumber}?text=.claim+kode`,
								m
							);
						}
					}
				}
				if (plugin.rowner && plugin.owner && !(isROwner || isOwner)) {
					// Both Owner
					fail('owner', m, this);
					continue;
				}
				if (plugin.rowner && !isROwner) {
					// Real Owner
					fail('rowner', m, this);
					continue;
				}
				if (plugin.owner && !isOwner) {
					// Number Owner
					fail('owner', m, this);
					continue;
				}
				if (plugin.mods && !isMods) {
					// Moderator
					fail('mods', m, this);
					continue;
				}
				if (plugin.premium && !isPrems) {
					// Premium
					fail('premium', m, this);
					continue;
				}
				if (plugin.group && !m.isGroup) {
					// Group Only
					fail('group', m, this);
					continue;
				} else if (plugin.botAdmin && !isBotAdmin) {
					// You Admin
					fail('botAdmin', m, this);
					continue;
				} else if (plugin.admin && !isAdmin) {
					// User Admin
					fail('admin', m, this);
					continue;
				}
				if (plugin.private && m.isGroup) {
					// Private Chat Only
					fail('private', m, this);
					continue;
				}
				if (plugin.register == true && _user.registered == false) {
					// Butuh daftar?
					fail('unreg', m, this);
					continue;
				}
				m.isCommand = true;
				let xp = 'exp' in plugin ? parseInt(plugin.exp) : 17; // XP Earning per command
				if (xp > 200)
					m.reply('Ngecit -_-'); // Hehehe
				else m.exp += xp;
				if (!isPrems && plugin.limit && global.db.data.users[m.sender].limit < plugin.limit * 1) {
					this.reply(m.chat, `[❗] Limit anda habis, silahkan beli melalui *${usedPrefix}buy limit*`, m);
					continue; // Limit habis
				}
				if (plugin.level > _user.level) {
					this.reply(m.chat, `[💬] Diperlukan level ${plugin.level} untuk menggunakan perintah ini\n*Level mu:* ${_user.level} 📊`, m);
					continue; // If the level has not been reached
				}
				let extra = {
					match,
					usedPrefix,
					noPrefix,
					_args,
					args,
					command,
					text,
					conn: this,
					participants,
					groupMetadata,
					user,
					bot,
					isROwner,
					isOwner,
					isMods,
					isRAdmin,
					isAdmin,
					isBotAdmin,
					isPrems,
					chatUpdate,
					__dirname: ___dirname,
					__filename,
				};
				try {
					await plugin.call(this, m, extra);
					if (!isPrems) m.limit = m.limit || plugin.limit || false;
				} catch (e) {
					// Error occured
					m.error = e;
					console.error(e);
					if (e) {
						let text = format(e);
						const secretKeys = [
							...Object.values(global.APIKeys || {}),
							global.geminiKey,
							global.claudeKey,
							...(global.anthropicKeys || []),
							global.lann,
							global.lannYta,
							global.lannYtv,
							global.btc,
							global.lolkey,
							global.alya,
							global.gdriveKey,
							global.dlpanda,
							global.freeimageToken,
							global.ytCookies,
						].filter((k) => typeof k === 'string' && k.length >= 4);
						for (let key of secretKeys) {
							text = text.split(key).join('#HIDDEN#');
						}
						if (e.name)
							for (let [jid] of global.owner.filter(([number, _, isDeveloper]) => isDeveloper && number)) {
								let data = (await conn.onWhatsApp(jid))[0] || {};
								if (data.exists)
									m.reply(
										`*🗂️ Plugin:* ${m.plugin}\n*👤 Sender:* ${m.sender}\n*💬 Chat:* ${m.chat}\n*💻 Command:* ${usedPrefix}${command} ${args.join(' ')}\n📄 *Error Logs:*\n\n\`\`\`${text}\`\`\``.trim(),
										data.jid
									);
							}
						m.reply(text);
					}
				} finally {
					if (typeof plugin.after === 'function') {
						try {
							await plugin.after.call(this, m, extra);
						} catch (e) {
							console.error(e);
						}
					}
					if (m.limit) m.reply(+m.limit + ' Limit terpakai ✔️');
				}
				break;
			}
		}
	} catch (e) {
		console.error(e);
	} finally {
		let user,
			stats = global.db.data.stats;

		if (m) {
			if (m.sender && (user = global.db.data.users[m.sender])) {
				user.exp += Number(m.exp || 0);
				user.limit -= Number(m.limit || 0);
			}

			if (m.plugin) {
				const now = Date.now();

				stats[m.plugin] = {
					total: 0,
					success: 0,
					last: 0,
					lastSuccess: 0,
					...stats[m.plugin],
				};

				stats[m.plugin].total++;
				stats[m.plugin].last = now;

				if (!m.error) {
					stats[m.plugin].success++;
					stats[m.plugin].lastSuccess = now;
				}
			}
		}

		try {
			await printMessage(m, this);
		} catch (e) {
			console.log(m, m.quoted, e);
		}
		if (global.db.data.settings[this.user.jid]?.autoread) await conn.readMessages([m.key]);
	}
}

/**
 * Handle groups participants update
 * @param {import('baileys').BaileysEventMap<unknown>['group-participants.update']} groupsUpdate
 */
export async function participantsUpdate({ id, participants, action, simulate = false }) {
	// if (id in conn.chats) return // First login will spam
	if (this.isInit && !simulate) return;
	if (global.db.data == null) await loadDatabase();
	let chat = global.db.data.chats[id] || {};
	let text = '';
	const groupMetadata = (conn.chats[id] || {}).metadata || (await this.groupMetadata(id));
	switch (action) {
		case 'add':
		case 'remove':
			if (chat.welcome) {
				for (let rawUser of participants || []) {
					let userJid = typeof rawUser === 'object' && rawUser !== null ? rawUser.phoneNumber || rawUser.jid || rawUser.id || rawUser.lid : rawUser;
					let user = this.getJid(userJid);
					if (!user || typeof user !== 'string') continue;
					const tamnel = await this.profilePictureUrl(user, 'image', 'buffer');
					text = (action === 'add' ? chat.sWelcome || this.welcome || conn.welcome || 'Welcome, @user!' : chat.sBye || this.bye || conn.bye || 'Bye, @user!')
						.replace('@user', `@${user.split('@')[0]}`)
						.replace('@subject', this.getName(id))
						.replace('@desc', groupMetadata.desc || '');
					this.sendMessage(
						id,
						{
							text,
							contextInfo: {
								mentionedJid: [user],
								externalAdReply: {
									title: action == 'add' ? '💌 WELCOME' : '🐾 BYE',
									body: action == 'add' ? 'YAELAH BEBAN GROUP NAMBAH 1 :(' : 'BYE BEBAN! :)',
									mediaType: 1,
									previewType: 'PHOTO',
									renderLargerThumbnail: true,
									thumbnail: tamnel,
								},
							},
						},
						{
							ephemeralExpiration: groupMetadata.ephemeralDuration,
						}
					);
				}
			}
			break;
		case 'promote':
		case 'demote':
			for (let rawUser of participants || []) {
				let userJid = typeof rawUser === 'object' && rawUser !== null ? rawUser.phoneNumber || rawUser.jid || rawUser.id || rawUser.lid : rawUser;
				let user = this.getJid(userJid);
				if (!user || typeof user !== 'string') continue;
				text = (
					action === 'promote'
						? chat.sPromote || this.spromote || conn.spromote || '@user ```is now Admin```'
						: chat.sDemote || this.sdemote || conn.sdemote || '@user ```is no longer Admin```'
				)
					.replace('@user', '@' + user.split('@')[0])
					.replace('@subject', this.getName(id))
					.replace('@desc', groupMetadata.desc || '');
				if (chat.detect) this.sendMessage(id, { text, mentions: this.parseMention(text) });
			}
			break;
	}
}
/**
 * Handle groups update
 * @param {import('baileys').BaileysEventMap<unknown>['groups.update']} groupsUpdate
 */
export async function groupsUpdate(groupsUpdate) {
	if (this.isInit || !Array.isArray(groupsUpdate)) return;
	if (!this._groupStateCache) this._groupStateCache = new Map();

	for (const groupUpdate of groupsUpdate) {
		const id = groupUpdate?.id;
		if (!id) continue;

		// Baileys v7 memancarkan `groups.update` berisi full GroupMetadata snapshot saat
		// `groupFetchAllParticipating()` / reconnect / sinkronisasi berjalan.
		// Snapshot penuh selalu membawa `participants` / `creation` / `size` — BUKAN perubahan setting grup!
		const isFullSnapshot =
			Array.isArray(groupUpdate.participants) ||
			groupUpdate.creation !== undefined ||
			groupUpdate.size !== undefined;

		const prev = this._groupStateCache.get(id) || {};
		const nextState = {
			subject: groupUpdate.subject !== undefined ? groupUpdate.subject : prev.subject,
			desc: groupUpdate.desc !== undefined ? groupUpdate.desc : prev.desc,
			announce: groupUpdate.announce !== undefined ? groupUpdate.announce : prev.announce,
			restrict: groupUpdate.restrict !== undefined ? groupUpdate.restrict : prev.restrict,
		};
		this._groupStateCache.set(id, nextState);

		if (isFullSnapshot) continue;

		let chats = global.db.data?.chats?.[id];
		if (!chats?.detect) continue;

		const lines = [];
		if (groupUpdate.desc && groupUpdate.desc !== prev.desc) {
			lines.push((chats.sDesc || this.sDesc || conn.sDesc || '```Description has been changed to```\n@desc').replace('@desc', groupUpdate.desc));
		}
		if (groupUpdate.subject && groupUpdate.subject !== prev.subject) {
			lines.push((chats.sSubject || this.sSubject || conn.sSubject || '```Subject has been changed to```\n@subject').replace('@subject', groupUpdate.subject));
		}
		if (groupUpdate.icon) {
			lines.push((chats.sIcon || this.sIcon || conn.sIcon || '```Icon has been changed to```').replace('@icon', groupUpdate.icon));
		}
		if (groupUpdate.revoke) {
			lines.push((chats.sRevoke || this.sRevoke || conn.sRevoke || '```Group link has been changed to```\n@revoke').replace('@revoke', groupUpdate.revoke));
		}
		if (groupUpdate.announce === true && prev.announce !== true) {
			lines.push(chats.sAnnounceOn || this.sAnnounceOn || conn.sAnnounceOn || '```Group has been closed!```');
		} else if (groupUpdate.announce === false && prev.announce !== false) {
			lines.push(chats.sAnnounceOff || this.sAnnounceOff || conn.sAnnounceOff || '```Group has been open!```');
		}
		if (groupUpdate.restrict === true && prev.restrict !== true) {
			lines.push(chats.sRestrictOn || this.sRestrictOn || conn.sRestrictOn || '```Group edit info: only admin!```');
		} else if (groupUpdate.restrict === false && prev.restrict !== false) {
			lines.push(chats.sRestrictOff || this.sRestrictOff || conn.sRestrictOff || '```Group edit info: all participants!```');
		}

		const text = lines.join('\n');
		if (!text) continue;
		await this.sendMessage(id, { text, mentions: this.parseMention(text) }).catch(() => {});
	}
}

export async function deleteUpdate(message) {
	try {
		const { fromMe, id, participant } = message;
		if (fromMe) return;
		let msg = this.serializeM(this.loadMessage(id));
		if (!msg) return;
		let chat = global.db.data.chats[msg.chat];
		// chat.delete === true berarti pesan BOLEH dihapus (anti-delete MATI), disamakan dengan Elaina-MD
		if (!chat || chat.delete) return;
		await this.reply(
			msg.chat,
			`
Terdeteksi @${participant.split`@`[0]} telah menghapus pesan
Untuk mematikan fitur ini, ketik
*.off antidelete*
`.trim(),
			msg,
			{
				mentions: [participant],
			}
		);
		this.copyNForward(msg.chat, msg).catch((e) => console.log(e, msg));
	} catch (e) {
		console.error(e);
	}
}

global.dfail = (type, m, conn) => {
	let msg = {
		rowner: 'Only Developer - Command ini hanya untuk developer bot',
		owner: 'Only Owner - Command ini hanya untuk owner bot',
		mods: 'Only Moderator - Command ini hanya untuk moderator bot',
		premium: 'Only Premium - Command ini hanya untuk pengguna premium',
		group: 'Group Chat - Command ini hanya bisa dipakai di dalam grup',
		private: 'Private Chat - Command ini hanya bisa dipakai di private chat',
		admin: 'Only Admin - Command ini hanya untuk admin grup',
		botAdmin: 'Only Bot Admin - Command ini hanya bisa digunakan ketika bot menjadi admin',
		unreg: 'Silahkan daftar untuk menggunakan fitur ini dengan cara mengetik:\n\n*.daftar nama.umur*\n\nContoh: *.daftar Pak Tarom.16*',
		restrict: 'Restrict - Fitur restrict belum diaktifkan di chat ini',
	}[type];
	if (type == 'group') return conn.reply(m.chat, msg + '\n\nKetik #group', m);
	if (type == 'premium') return conn.reply(m.chat, msg + '\n\nKetik #premium', m);
	if (msg) return conn.reply(m.chat, msg, m);
};

let file = global.__filename(import.meta.url, true);
watchFile(file, async () => {
	unwatchFile(file);
	console.log(chalk.redBright("Update 'handler.js'"));
	if (global.reloadHandler) console.log(await global.reloadHandler());
});