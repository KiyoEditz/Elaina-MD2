/**
 * @param {import('baileys').WASocket | import('baileys').WALegacySocket}
 */
function bind(conn) {
	if (!conn.chats) conn.chats = {};
	/**
	 *
	 * @param {import('baileys').Contact[]|{contacts:import('baileys').Contact[]}} contacts
	 * @returns
	 */
	function updateNameToDb(contacts) {
		if (!contacts) return;
		try {
			contacts = contacts.contacts || contacts;
			for (const contact of contacts) {
				const id = conn.decodeJid(contact.id);
				if (!id || id === 'status@broadcast') continue;
				let chats = conn.chats[id];
				if (!chats) chats = conn.chats[id] = { ...contact, id };
				conn.chats[id] = {
					...chats,
					...{
						...contact,
						id,
						...(id.endsWith('@g.us') ? { subject: contact.subject || contact.name || chats.subject || '' } : { name: contact.notify || contact.name || chats.name || chats.notify || '' }),
					},
				};
			}
		} catch (e) {
			console.error(e);
		}
	}
	conn.ev.on('contacts.upsert', updateNameToDb);
	conn.ev.on('groups.update', updateNameToDb);
	conn.ev.on('contacts.set', updateNameToDb);

	// Baileys v7.0.2: auto-capture pemetaan PN <-> LID baru langsung ke Dual-JID SQLite
	conn.ev.on('lid-mapping.update', (mapping) => {
		try {
			const list = Array.isArray(mapping) ? mapping : [mapping];
			for (const item of list) {
				if (item?.lid && item?.pn && conn.registerLid) {
					conn.registerLid(item.lid, item.pn);
				}
			}
		} catch (e) {
			console.error('[store lid-mapping.update error]', e);
		}
	});
	conn.ev.on('chats.set', async ({ chats }) => {
		try {
			for (let { id, name, readOnly } of chats) {
				id = conn.decodeJid(id);
				if (!id || id === 'status@broadcast') continue;
				const isGroup = id.endsWith('@g.us');
				let chats = conn.chats[id];
				if (!chats) chats = conn.chats[id] = { id };
				chats.isChats = !readOnly;
				if (name) chats[isGroup ? 'subject' : 'name'] = name;
				if (isGroup) {
					const metadata = await conn.groupMetadata(id).catch(() => null);
					if (name || metadata?.subject) chats.subject = name || metadata.subject;
					if (!metadata) continue;
					chats.metadata = metadata;
				}
			}
		} catch (e) {
			console.error(e);
		}
	});

	conn.ev.on('group-participants.update', async ({ id, participants, action }) => {
		if (!id) return;
		id = conn.decodeJid(id);
		if (id === 'status@broadcast') return;
		if (!(id in conn.chats)) conn.chats[id] = { id };
		let chat = conn.chats[id];
		chat.isChats = true;

		let metadata = chat.metadata;
		if (!metadata) {
			try {
				metadata = await conn.groupMetadata(id);
				chat.metadata = metadata;
				chat.subject = metadata.subject;
			} catch (e) {
				console.error('Gagal ambil metadata grup:', e);
			}
		}

		if (!metadata || !Array.isArray(metadata.participants)) return;

		const normId = (p) => (typeof p === 'object' && p !== null ? p.id || p.jid || p.phoneNumber || p.lid : p);

		switch (action) {
			case 'add':
			case 'revoked_membership_requests':
				for (const rawP of participants || []) {
					const pid = normId(rawP);
					if (!pid) continue;
					const pObj = typeof rawP === 'object' && rawP !== null ? rawP : { id: pid };
					if (!metadata.participants.find((x) => x.id === pid)) metadata.participants.push(pObj);
				}
				break;

			case 'promote':
			case 'demote':
				for (const rawP of participants || []) {
					const pid = normId(rawP);
					if (!pid) continue;
					const target = metadata.participants.find((x) => x.id === pid);
					if (target) target.admin = action === 'promote' ? 'admin' : null;
				}
				break;

			case 'remove': {
				const removedIds = new Set((participants || []).map(normId).filter(Boolean));
				metadata.participants = metadata.participants.filter((a) => !removedIds.has(a.id));
				break;
			}
		}
	});

	conn.ev.on('groups.update', (updates) => {
		for (const update of updates) {
			const id = conn.decodeJid(update.id);
			if (!id || id === 'status@broadcast') continue;
			const isGroup = id.endsWith('@g.us');
			if (!isGroup) continue;
			let chat = conn.chats[id];
			if (!chat) chat = conn.chats[id] = { id };
			chat.isChats = true;
			chat.metadata = {
				...(chat.metadata || {}),
				...update,
			};
			if (update.subject) chat.subject = update.subject;
		}
	});

	conn.ev.on('chats.upsert', (chatsUpsert) => {
		try {
			const list = Array.isArray(chatsUpsert) ? chatsUpsert : [chatsUpsert];
			for (const chat of list) {
				const id = conn.decodeJid(chat?.id);
				if (!id || id === 'status@broadcast') continue;
				conn.chats[id] = { ...(conn.chats[id] || {}), ...chat, id, isChats: true };
			}
		} catch (e) {
			console.error(e);
		}
	});

	conn.ev.on('presence.update', async ({ id, presences }) => {
		try {
			if (!presences || typeof presences !== 'object') return;
			const sender = Object.keys(presences)[0] || id;
			if (!sender || !presences[sender]) return;
			const _sender = conn.decodeJid(sender);
			const presence = presences[sender]?.lastKnownPresence || 'composing';
			let chats = conn.chats[_sender];
			if (!chats) chats = conn.chats[_sender] = { id: _sender };
			chats.presences = presence;
			if (id && id.endsWith('@g.us')) {
				if (!conn.chats[id]) conn.chats[id] = { id };
			}
		} catch (e) {
			console.error(e);
		}
	});
}

export default {
	bind,
};
