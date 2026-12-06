import { fetchTextWithProxy } from '../lib/proxyFetch.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function fetchPinterestOnce(query, proxy = null, fallbackDirect = true) {
	// 1. Ambil cookie csrftoken terbaru dari halaman utama Pinterest
	const homeRes = await fetchTextWithProxy('https://www.pinterest.com/', {
		scope: 'pinterest',
		proxy,
		fallbackDirect,
		headers: {
			'User-Agent': UA,
			Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
			'Accept-Language': 'en-US,en;q=0.9',
		},
		timeout: 15000,
	});

	const setCookies = typeof homeRes.headers?.getSetCookie === 'function' ? homeRes.headers.getSetCookie() : [];
	const cookieHeader = setCookies.map((c) => c.split(';')[0].trim()).filter(Boolean).join('; ');
	const csrftoken = (cookieHeader.match(/csrftoken=([^;]+)/) || [])[1] || '';

	// 2. Panggil BaseSearchResource dengan header PWS yang dibutuhkan Pinterest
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
			},
			context: {},
		}),
		_: String(Date.now()),
	});

	const apiUrl = `https://www.pinterest.com/resource/BaseSearchResource/get/?${params.toString()}`;
	const apiRes = await fetchTextWithProxy(apiUrl, {
		scope: 'pinterest',
		proxy: homeRes.usedProxy || proxy,
		fallbackDirect,
		headers: {
			'User-Agent': UA,
			Accept: 'application/json, text/javascript, */*, q=0.01',
			'Accept-Language': 'en-US,en;q=0.9',
			Referer: `https://www.pinterest.com${sourceUrl}`,
			'X-Requested-With': 'XMLHttpRequest',
			'X-APP-VERSION': 'c056fb7',
			'X-Pinterest-AppState': 'active',
			'X-Pinterest-Source-Url': sourceUrl,
			'X-Pinterest-PWS-Handler': 'www/search/[scope].js',
			...(csrftoken ? { 'X-CSRFToken': csrftoken } : {}),
			...(cookieHeader ? { Cookie: cookieHeader } : {}),
		},
		timeout: 15000,
	});

	if (!apiRes.ok) {
		throw new Error(`HTTP ${apiRes.status} dari Pinterest`);
	}

	const json = JSON.parse(apiRes.text);
	const rawResults = json?.resource_response?.data?.results || [];

	return rawResults
		.filter((v) => v?.images?.orig?.url || v?.images?.['736x']?.url)
		.map((result) => ({
			upload_by: result.pinner?.username || 'Unknown',
			fullname: result.pinner?.full_name || '',
			followers: result.pinner?.follower_count || 0,
			caption: result.grid_title || result.description || '',
			image: result.images?.orig?.url || result.images?.['736x']?.url,
			source: `https://id.pinterest.com/pin/${result.id}`,
		}));
}

async function pinterest(query) {
	try {
		return await fetchPinterestOnce(query, null, true);
	} catch (err) {
		console.error('[PINTEREST2] Error:', err.message);
		return [];
	}
}

let handler = async (m, { conn, command, text, usedPrefix }) => {
	if (!text) return conn.reply(m.chat, `Mau cari gambar apa di Pinterest?\nContoh: ${usedPrefix + command} anime girl`, m);
	await conn.reply(m.chat, 'Bentar ya, sedang dicari...', m);

	try {
		let results = await pinterest(text.trim());
		if (!results || results.length === 0) {
			return m.reply('Gambar tidak ditemukan di Pinterest.');
		}

		let ult = results.slice(0, Math.min(5, results.length));
		let sent = 0;
		for (let item of ult) {
			try {
				await conn.sendFile(
					m.chat,
					item.image,
					'pinterest.jpg',
					`*P I N T E R E S T*\n\n◦ *Upload by:* ${item.upload_by}\n◦ *Caption:* ${item.caption || '-'}\n◦ *Link:* ${item.source}`,
					m
				);
				sent++;
			} catch (sendErr) {
				console.warn('[PINTEREST2] Gagal kirim 1 gambar:', sendErr.message);
			}
		}
		if (sent === 0) {
			return m.reply('Gagal mengirim gambar dari Pinterest.');
		}
	} catch (e) {
		console.error('[PINTEREST2] Error:', e);
		m.reply('Terjadi kesalahan saat mencari gambar Pinterest.');
	}
};

handler.help = ['pinterest2 <query>', 'pin2 <query>'];
handler.tags = ['downloader'];
handler.command = /^(pinterest2|pin2)$/i;
handler.limit = true;

export default handler;
