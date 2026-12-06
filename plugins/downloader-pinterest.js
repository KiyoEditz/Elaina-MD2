import { fetchTextWithProxy, fetchBufferWithProxy } from '../lib/proxyFetch.js';

const PINTEREST_HOST = 'https://id.pinterest.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * Muat cookies Pinterest dari .env melalui config.js (`global.pinCookies` / `process.env.PIN_COOKIES`).
 * Format: "csrftoken=...; _auth=1; _pinterest_sess=...; ..."
 */
function loadPinterestCookies() {
	const rawString =
		(typeof globalThis.pinCookies === 'string' && globalThis.pinCookies.trim()) ||
		process.env.PIN_COOKIES ||
		'';

	if (!rawString) {
		return { cookieHeader: '', csrftoken: '' };
	}

	const cookieMap = new Map();
	for (const pair of rawString.split(';')) {
		const idx = pair.indexOf('=');
		if (idx === -1) continue;
		const name = pair.slice(0, idx).trim();
		const value = pair.slice(idx + 1).trim();
		if (name) cookieMap.set(name, value);
	}

	if (cookieMap.size === 0) {
		return { cookieHeader: '', csrftoken: '' };
	}

	const cookieHeader = Array.from(cookieMap.entries())
		.map(([k, v]) => `${k}=${v}`)
		.join('; ');
	const csrftoken = cookieMap.get('csrftoken') || '';
	return { cookieHeader, csrftoken };
}

async function fetchFallbackCookies() {
	const homeRes = await fetchTextWithProxy(`${PINTEREST_HOST}/`, {
		scope: 'pinterest',
		fallbackDirect: true,
		headers: {
			'User-Agent': UA,
			Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
			'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
		},
		timeout: 15000,
	});
	const setCookies = typeof homeRes.headers?.getSetCookie === 'function' ? homeRes.headers.getSetCookie() : [];
	const cookieHeader = setCookies.map((c) => c.split(';')[0].trim()).filter(Boolean).join('; ');
	const csrftoken = (cookieHeader.match(/csrftoken=([^;]+)/) || [])[1] || '';
	return { cookieHeader, csrftoken, usedProxy: homeRes.usedProxy };
}

async function searchPinterest(query, limit = 5) {
	let { cookieHeader, csrftoken } = loadPinterestCookies();
	let usedProxy = null;

	if (!cookieHeader || !csrftoken) {
		const fallback = await fetchFallbackCookies();
		cookieHeader = cookieHeader || fallback.cookieHeader;
		csrftoken = csrftoken || fallback.csrftoken;
		usedProxy = fallback.usedProxy || null;
	}

	const sourceUrl = `/search/pins/?q=${encodeURIComponent(query)}`;
	const params = new URLSearchParams({
		source_url: sourceUrl,
		data: JSON.stringify({
			options: {
				article: '',
				appliedProductFilters: '---',
				price_max: null,
				price_min: null,
				query,
				scope: 'pins',
				auto_correction_disabled: '',
				top_pin_id: '',
				filters: '',
				page_size: Math.max(limit * 2, 15),
			},
			context: {},
		}),
		_: String(Date.now()),
	});

	const apiUrl = `${PINTEREST_HOST}/resource/BaseSearchResource/get/?${params.toString()}`;
	const apiRes = await fetchTextWithProxy(apiUrl, {
		scope: 'pinterest',
		proxy: usedProxy,
		fallbackDirect: true,
		headers: {
			'User-Agent': UA,
			Accept: 'application/json, text/javascript, */*, q=0.01',
			'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
			Referer: `${PINTEREST_HOST}${sourceUrl}`,
			'X-Requested-With': 'XMLHttpRequest',
			'X-APP-VERSION': 'c056fb7',
			'X-Pinterest-AppState': 'active',
			'X-Pinterest-Source-Url': sourceUrl,
			'X-Pinterest-PWS-Handler': 'www/search/[scope].js',
			...(csrftoken ? { 'X-CSRFToken': csrftoken } : {}),
			...(cookieHeader ? { Cookie: cookieHeader } : {}),
		},
		timeout: 20000,
	});

	if (!apiRes.ok) {
		throw new Error(`HTTP ${apiRes.status} dari Pinterest`);
	}

	const json = JSON.parse(apiRes.text);
	const rawResults = json?.resource_response?.data?.results || [];

	return rawResults
		.filter((v) => v?.images?.orig?.url || v?.images?.['736x']?.url)
		.map((result) => ({
			upload_by: result.pinner?.username || result.native_creator?.username || 'Unknown',
			fullname: result.pinner?.full_name || '',
			caption: result.grid_title || result.title || result.description || '',
			image: result.images?.orig?.url || result.images?.['736x']?.url,
			source: `${PINTEREST_HOST}/pin/${result.id}/`,
		}));
}

async function fetchPinImageBuffer(imageUrl) {
	const { buffer } = await fetchBufferWithProxy(imageUrl, {
		scope: 'pinterest',
		fallbackDirect: true,
		headers: {
			'User-Agent': UA,
			Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
			Referer: `${PINTEREST_HOST}/`,
		},
		timeout: 15000,
	});
	return buffer;
}

let handler = async (m, { conn, command, text, usedPrefix }) => {
	if (!text) {
		return conn.reply(
			m.chat,
			`Mau cari gambar apa di Pinterest?\nContoh:\n• ${usedPrefix + command} anime girl\n• ${usedPrefix + command} anime girl | 5`,
			m
		);
	}

	const [rawQuery, rawCount] = text.split('|').map((s) => s.trim());
	const query = rawQuery;
	if (!query) {
		return conn.reply(m.chat, `Masukkan kata kunci pencarian!\nContoh: ${usedPrefix + command} anime girl`, m);
	}

	const count = Math.min(Math.max(parseInt(rawCount, 10) || 5, 1), 10);

	await conn.reply(m.chat, 'Bentar ya, sedang mencari di Pinterest...', m);

	try {
		const results = await searchPinterest(query, count);
		if (!results || results.length === 0) {
			return m.reply(`Gambar tidak ditemukan di Pinterest untuk "${query}".`);
		}

		const selected = results.slice(0, Math.min(count, results.length));
		let sent = 0;

		for (const item of selected) {
			const caption =
				`*P I N T E R E S T*\n\n` +
				`◦ *Upload by:* ${item.upload_by}\n` +
				`◦ *Caption:* ${item.caption || '-'}\n` +
				`◦ *Link:* ${item.source}`;
			try {
				const imgBuffer = await fetchPinImageBuffer(item.image);
				await conn.sendMessage(m.chat, { image: imgBuffer, caption }, { quoted: m });
				sent++;
			} catch (sendErr) {
				console.warn('[PINTEREST] Gagal kirim 1 gambar:', sendErr.message);
			}
		}

		if (sent === 0) {
			return m.reply('Gagal mengunduh/mengirim gambar dari Pinterest.');
		}
	} catch (e) {
		console.error('[PINTEREST] Error:', e);
		return m.reply(`Terjadi kesalahan saat mencari gambar Pinterest: ${e.message || e}`);
	}
};

handler.help = ['pinterest <query>', 'pin <query> | <jumlah>'];
handler.tags = ['downloader', 'search', 'image'];
handler.command = /^(pinterest|pin|pinterest2|pin2)$/i;
handler.limit = true;

export default handler;
