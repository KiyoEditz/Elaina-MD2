export default function (m, conn) {
	try {
		const defaultUser = {
			name: m.name,
			jid: m.sender,
			lid: m.senderLid || '',
			premium: false,
			premiumTime: 0,
			banned: false,
			bannedtime: 0,
			limit: 10,
			exp: 0,
			level: 0,
			role: 'Beginner',
			skata: 0,
			suit: 0,
			pasangan: '',
			registered: false,
			age: -1,
			regTime: -1,
			unreg: 0,
			lastclaim: 0,
			lastclaim_code: 0,
			afk: -1,
			afkReason: '',
			autolevelup: false,
			useDocument: false,
			call: 0,
		};

		const defaultChat = {
			isBanned: false,
			antispam: false,
			spamWarnings: {},
			welcome: false,
			detect: true,
			sWelcome: '',
			sBye: '',
			sPromote: '',
			sDemote: '',
			delete: true,
			antiLink: false,
			viewonce: false,
			autodelvn: false,
			stiker: false,
			game: true,
			init: false,
			pc: 0,
			gcdate: 0,
			trial: 0,
			permanent: false,
			lastUse: 0,
			trialnotif: true,
		};

		const defaultSettings = {
			public: true,
			autoread: false,
			anticall: true,
			groupOnly: false,
			gconly: false,
			restrict: false,
			antitag: true,
			backup: false,
			backupDB: 0,
			status: 0,
			owner: false,
			autoresp: false,
			autoreact: true,
			anonymous: false,
		};

		// === USER ===
		// Pastikan sender bukan grup (@g.us), broadcast, atau newsletter
		if (m.sender && typeof m.sender === 'string' && !m.sender.endsWith('@g.us') && !m.sender.endsWith('@broadcast') && !m.sender.endsWith('@newsletter')) {
			const realJid = (conn?.getJid ? conn.getJid(m.sender) : m.sender) || m.sender;
			const lid = m.senderLid || (conn?.getLid ? conn.getLid(realJid) : '') || '';

			// Pastikan pemetaan dua arah LID <-> JID lama selalu tersimpan di RAM & SQLite lid_mappings
			if (lid && lid.endsWith('@lid') && realJid.endsWith('@s.whatsapp.net') && conn?.registerLid) {
				conn.registerLid(lid, realJid);
			}

			if (!global.db.data.users[realJid]) {
				global.db.data.users[realJid] = {
					...defaultUser,
					jid: realJid,
					lid: lid,
				};
			} else {
				const existing = global.db.data.users[realJid];
				if (!existing.lid && lid) {
					existing.lid = lid;
				}
				if (!existing.jid) {
					existing.jid = realJid;
				}
				global.db.data.users[realJid] = Object.assign({ ...defaultUser }, existing);
			}
		}

		// === CHAT (Group & Private Chat — disamakan dengan Elaina-MD) ===
		if (m.chat && typeof m.chat === 'string' && !m.chat.endsWith('@newsletter')) {
			if (!global.db.data.chats[m.chat]) {
				global.db.data.chats[m.chat] = {
					...defaultChat,
				};
			} else {
				global.db.data.chats[m.chat] = Object.assign({ ...defaultChat }, global.db.data.chats[m.chat]);
			}
		}

		// === SETTINGS ===
		const botJid = conn?.user?.jid;
		if (botJid) {
			if (!global.db.data.settings[botJid]) {
				global.db.data.settings[botJid] = {
					...defaultSettings,
				};
			} else {
				const merged = Object.assign({ ...defaultSettings }, global.db.data.settings[botJid]);
				// Pastikan groupOnly dan gconly selalu sinkron
				const gcMode = Boolean(merged.groupOnly || merged.gconly);
				merged.groupOnly = gcMode;
				merged.gconly = gcMode;
				global.db.data.settings[botJid] = merged;
			}

			// === SESSIONS (untuk fitur anonymous chat dll) ===
			if (!global.db.data.sessions) global.db.data.sessions = {};
			if (!global.db.data.sessions[botJid] || typeof global.db.data.sessions[botJid] !== 'object') {
				global.db.data.sessions[botJid] = { anonymous: {} };
			} else if (!('anonymous' in global.db.data.sessions[botJid])) {
				global.db.data.sessions[botJid].anonymous = {};
			}
		}
	} catch (e) {
		console.error(e);
	}
}
