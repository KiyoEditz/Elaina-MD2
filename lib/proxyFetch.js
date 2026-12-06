import { fetch as undiciFetch, ProxyAgent } from 'undici';

const MAX_AGENT_CACHE = 32;
const agentCache = new Map();

export class ProxyFetchError extends Error {
	constructor(message, options = {}) {
		super(message);
		this.name = 'ProxyFetchError';
		this.status = options.status ?? null;
		this.statusText = options.statusText ?? '';
		this.body = options.body ?? '';
		this.usedProxy = options.usedProxy ?? null;
		this.maskedProxy = options.maskedProxy ?? null;
		this.isProxyError = Boolean(options.isProxyError);
		this.attempts = options.attempts ?? [];
		if (options.cause) this.cause = options.cause;
	}
}

/**
 * Normalisasi berbagai format input proxy menjadi URL valid untuk undici ProxyAgent:
 * - ip:port
 * - ip:port:user:pass
 * - user:pass@ip:port
 * - http://ip:port | http://user:pass@ip:port
 * - https://ip:port
 * - socks5://ip:port | socks5://user:pass@ip:port | socks5h://...
 */
export function normalizeProxyUrl(raw) {
	if (!raw || typeof raw !== 'string') return null;
	let value = raw.trim();
	if (!value) return null;

	// Normalisasi socks5h:// ke socks5:// karena undici Socks5ProxyAgent menerima socks5:// / socks://
	if (/^socks5h:\/\//i.test(value)) {
		value = value.replace(/^socks5h:\/\//i, 'socks5://');
	}

	if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
		// Format umum penyedia proxy: ip:port:username:password
		const fourPartMatch = value.match(/^([^:@/\s]+):(\d{1,5}):([^:@/\s]+):(.+)$/);
		if (fourPartMatch) {
			const [, host, port, user, pass] = fourPartMatch;
			value = `http://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}`;
		} else {
			// Format ip:port atau user:pass@ip:port atau [ipv6]:port
			value = `http://${value}`;
		}
	}

	let parsed;
	try {
		parsed = new URL(value);
	} catch {
		throw new ProxyFetchError(`Format proxy tidak valid: "${maskProxyUrl(raw)}". Gunakan format ip:port, http://ip:port, atau socks5://ip:port.`, {
			isProxyError: true,
		});
	}

	const allowedProtocols = new Set(['http:', 'https:', 'socks5:', 'socks:']);
	if (!allowedProtocols.has(parsed.protocol)) {
		throw new ProxyFetchError(
			`Protokol proxy "${parsed.protocol}" tidak didukung. Gunakan http://, https://, atau socks5://.`,
			{ isProxyError: true }
		);
	}

	if (!parsed.hostname) {
		throw new ProxyFetchError(`Host/IP proxy tidak valid: "${maskProxyUrl(raw)}".`, {
			isProxyError: true,
		});
	}

	return parsed.href.replace(/\/$/, '');
}

/**
 * Sembunyikan kredensial (username:password) saat menampilkan alamat proxy di log/chat.
 */
export function maskProxyUrl(proxyUrl) {
	if (!proxyUrl || typeof proxyUrl !== 'string') return 'direct';
	try {
		const raw = /^[a-z][a-z0-9+.-]*:\/\//i.test(proxyUrl.trim())
			? proxyUrl.trim()
			: `http://${proxyUrl.trim()}`;
		const u = new URL(raw);
		const auth = u.username || u.password ? '***@' : '';
		return `${u.protocol}//${auth}${u.host}`;
	} catch {
		return proxyUrl.replace(/\/\/[^@/\s]+@/, '//***@').replace(/^([^:]+:\d+):.+$/, '$1:***@');
	}
}

function parseProxyEntries(raw) {
	if (!raw) return [];
	const items = Array.isArray(raw) ? raw : String(raw).split(/[\n,;]+/);
	const result = [];
	const seen = new Set();

	for (const item of items) {
		const trimmed = String(item || '').trim();
		if (!trimmed) continue;
		const normalized = normalizeProxyUrl(trimmed);
		if (normalized && !seen.has(normalized)) {
			seen.add(normalized);
			result.push(normalized);
		}
	}
	return result;
}

/**
 * Resolve daftar proxy berdasarkan prioritas:
 * 1. explicitProxy (jika diberikan langsung lewat opsi)
 * 2. Proxy spesifik scope (misal NEKOPOI_PROXY / OTAKUDESU_PROXY)
 * 3. Proxy global scraper (SCRAPER_PROXY)
 * 4. Standard env proxy (HTTPS_PROXY / HTTP_PROXY)
 */
export function resolveProxyList(scope = '', explicitProxy = null) {
	if (explicitProxy) {
		return parseProxyEntries(explicitProxy);
	}

	const scopeKey = String(scope || '').toLowerCase();
	const scopeSpecific =
		scopeKey === 'nekopoi'
			? globalThis.nekopoiProxy || process.env.NEKOPOI_PROXY
			: scopeKey === 'otakudesu'
				? globalThis.otakudesuProxy || process.env.OTAKUDESU_PROXY
				: scopeKey === 'kusonime'
					? globalThis.kusonimeProxy || process.env.KUSONIME_PROXY
					: scopeKey === 'pinterest'
						? globalThis.pinterestProxy || process.env.PINTEREST_PROXY
						: '';

	if (scopeSpecific) {
		return parseProxyEntries(scopeSpecific);
	}

	const sharedProxy = globalThis.scraperProxy || process.env.SCRAPER_PROXY;
	if (sharedProxy) {
		return parseProxyEntries(sharedProxy);
	}

	const envProxy =
		process.env.HTTPS_PROXY ||
		process.env.https_proxy ||
		process.env.HTTP_PROXY ||
		process.env.http_proxy ||
		'';
	if (envProxy) {
		return parseProxyEntries(envProxy);
	}

	return [];
}

export function hasProxyConfigured(scope = '', explicitProxy = null) {
	try {
		return resolveProxyList(scope, explicitProxy).length > 0;
	} catch {
		return false;
	}
}

function getProxyDispatcher(normalizedProxyUrl) {
	const insecure = /^(1|true|yes)$/i.test(process.env.SCRAPER_PROXY_INSECURE || '');
	const cacheKey = `${normalizedProxyUrl}|insecure=${insecure}`;
	if (agentCache.has(cacheKey)) {
		return agentCache.get(cacheKey);
	}

	if (agentCache.size >= MAX_AGENT_CACHE) {
		const oldestKey = agentCache.keys().next().value;
		const oldestAgent = agentCache.get(oldestKey);
		agentCache.delete(oldestKey);
		oldestAgent?.close?.().catch(() => { });
	}

	const options = {
		uri: normalizedProxyUrl,
		connectTimeout: 15000,
	};
	if (insecure) {
		options.proxyTls = { rejectUnauthorized: false };
	}

	const agent = new ProxyAgent(options);
	agentCache.set(cacheKey, agent);
	return agent;
}

function describeNetworkError(err) {
	const cause = err?.cause;
	const code = typeof cause?.code === 'string' ? cause.code : typeof err?.code === 'string' ? err.code : '';
	const msg = cause?.message || err?.message || String(err);
	return code && !msg.includes(code) ? `${code}: ${msg}` : msg;
}

/**
 * Lakukan HTTP request dengan dukungan custom proxy (HTTP/HTTPS/SOCKS5) & failover otomatis.
 */
export async function proxyFetch(url, options = {}) {
	const {
		scope = '',
		proxy = null,
		headers = {},
		method = 'GET',
		body,
		redirect = 'follow',
		timeout = 20000,
		retryOn403 = true,
		fallbackDirect,
	} = options;

	const proxies = resolveProxyList(scope, proxy);
	const allowDirectFallback =
		typeof fallbackDirect === 'boolean'
			? fallbackDirect
			: Boolean(globalThis.scraperProxyFallbackDirect) ||
			/^(1|true|yes)$/i.test(process.env.SCRAPER_PROXY_FALLBACK_DIRECT || '');

	const targets = proxies.length > 0 ? [...proxies, ...(allowDirectFallback ? [null] : [])] : [null];
	const attempts = [];

	let lastBlockedResult = null;
	let lastError = null;

	for (let i = 0; i < targets.length; i++) {
		const targetProxy = targets[i];
		const masked = maskProxyUrl(targetProxy);
		const isLast = i === targets.length - 1;

		try {
			const fetchOpts = {
				method,
				headers,
				body,
				redirect,
				signal: AbortSignal.timeout(timeout),
			};

			if (targetProxy) {
				fetchOpts.dispatcher = getProxyDispatcher(targetProxy);
			}

			const response = await undiciFetch(url, fetchOpts);

			// Jika kena 403/407 dan masih ada proxy cadangan, coba proxy berikutnya
			if ((response.status === 403 || response.status === 407) && retryOn403 && !isLast) {
				const snippet = await response.text().catch(() => '');
				attempts.push({ proxy: masked, status: response.status });
				lastBlockedResult = { response, body: snippet, usedProxy: targetProxy, maskedProxy: masked };
				continue;
			}

			return {
				response,
				usedProxy: targetProxy,
				maskedProxy: masked,
				attempts,
			};
		} catch (err) {
			const detail = describeNetworkError(err);
			attempts.push({ proxy: masked, error: detail });
			lastError = err;

			if (!isLast) {
				continue;
			}
		}
	}

	if (lastBlockedResult) {
		return {
			...lastBlockedResult,
			attempts,
		};
	}

	const lastTarget = targets[targets.length - 1];
	const maskedLast = maskProxyUrl(lastTarget);
	const reason = describeNetworkError(lastError);

	if (proxies.length > 0) {
		throw new ProxyFetchError(
			`Gagal terhubung melalui proxy (${maskedLast}): ${reason}. Pastikan IP:Port, protokol (http/socks5), dan kredensial proxy aktif.`,
			{
				usedProxy: lastTarget,
				maskedProxy: maskedLast,
				isProxyError: true,
				attempts,
				cause: lastError,
			}
		);
	}

	throw new ProxyFetchError(`Gagal mengakses ${url}: ${reason}`, {
		usedProxy: null,
		maskedProxy: 'direct',
		isProxyError: false,
		attempts,
		cause: lastError,
	});
}

export async function fetchTextWithProxy(url, options = {}) {
	const res = await proxyFetch(url, options);
	const text = typeof res.body === 'string' ? res.body : await res.response.text();
	return {
		status: res.response.status,
		ok: res.response.ok,
		statusText: res.response.statusText,
		headers: res.response.headers,
		text,
		usedProxy: res.usedProxy,
		maskedProxy: res.maskedProxy,
		attempts: res.attempts,
	};
}

export async function fetchBufferWithProxy(url, options = {}) {
	const res = await proxyFetch(url, options);
	if (!res.response.ok) {
		const text = typeof res.body === 'string' ? res.body : await res.response.text().catch(() => '');
		throw new ProxyFetchError(
			formatProxyHttpError({
				status: res.response.status,
				statusText: res.response.statusText,
				body: text,
				context: options.context || new URL(url).hostname,
				envKey: options.envKey || 'SCRAPER_PROXY',
				usedProxy: res.usedProxy,
				maskedProxy: res.maskedProxy,
			}),
			{
				status: res.response.status,
				statusText: res.response.statusText,
				body: text,
				usedProxy: res.usedProxy,
				maskedProxy: res.maskedProxy,
			}
		);
	}
	const buffer = Buffer.from(await res.response.arrayBuffer());
	return {
		status: res.response.status,
		ok: res.response.ok,
		statusText: res.response.statusText,
		headers: res.response.headers,
		buffer,
		usedProxy: res.usedProxy,
		maskedProxy: res.maskedProxy,
		attempts: res.attempts,
	};
}

export function isInternetPositifHtml(html = '') {
	return typeof html === 'string' && /internet-positif|trustpositif|Internet Baik|aduankonten\.id/i.test(html);
}

export function isCloudflareChallenge(html = '') {
	if (typeof html !== 'string') return false;
	return (
		/<title>\s*(?:Just a moment|Attention Required!\s*\|\s*Cloudflare)/i.test(html) ||
		/id=["']cf-error-details["']|cf-browser-verification|Sorry,\s*you have been blocked/i.test(html)
	);
}

function isCloudflareErrorBody(html = '') {
	return (
		typeof html === 'string' &&
		(isCloudflareChallenge(html) || /cloudflare|attention required|just a moment|ray id/i.test(html))
	);
}

export function formatProxyHttpError({
	error = null,
	status = null,
	statusText = '',
	body = '',
	context = 'server target',
	envKey = 'SCRAPER_PROXY',
	usedProxy = null,
	maskedProxy = null,
} = {}) {
	if (error instanceof ProxyFetchError && error.isProxyError) {
		return error.message;
	}

	const httpStatus = status ?? error?.status ?? error?.response?.status ?? null;
	const html = body || error?.body || (typeof error?.response?.data === 'string' ? error.response.data : '');
	const proxyUsed = usedProxy ?? error?.usedProxy ?? null;
	const proxyLabel = maskedProxy || error?.maskedProxy || (proxyUsed ? maskProxyUrl(proxyUsed) : null);

	if (isInternetPositifHtml(html)) {
		return proxyUsed
			? `Akses ke ${context} melalui proxy (${proxyLabel}) diblokir oleh ISP/DNS (Internet Positif). Gunakan proxy dari ISP/negara lain.`
			: `Akses ke ${context} diblokir oleh ISP/DNS (Internet Positif). Gunakan DNS 1.1.1.1 / 8.8.8.8 atau atur ${envKey}=ip:port di .env.`;
	}

	if (httpStatus === 407) {
		return `Proxy (${proxyLabel || 'custom'}) memerlukan autentikasi (HTTP 407). Gunakan format http://user:pass@ip:port atau ip:port:user:pass.`;
	}

	if (httpStatus === 403 || httpStatus === 429 || (httpStatus === 503 && isCloudflareErrorBody(html))) {
		const isCf = isCloudflareErrorBody(html);
		if (proxyUsed) {
			return isCf
				? `HTTP ${httpStatus} (IP proxy ${proxyLabel} masih diblokir Cloudflare/WAF ${context}). Coba ganti dengan proxy residential/ISP lain.`
				: `HTTP ${httpStatus} saat mengakses ${context} melalui proxy (${proxyLabel}). Coba ganti ke proxy lain.`;
		}
		return isCf
			? `HTTP ${httpStatus} Forbidden (IP server/data center diblokir Cloudflare/WAF ${context}). Atur custom proxy di .env (${envKey}=ip:port atau SCRAPER_PROXY=ip:port).`
			: `HTTP ${httpStatus} Forbidden saat mengakses ${context} (kemungkinan IP server/data center diblokir). Atur custom proxy di .env (${envKey}=ip:port atau SCRAPER_PROXY=ip:port).`;
	}

	if (httpStatus === 404) {
		return `Halaman tidak ditemukan (404) di ${context}. Pastikan URL valid.`;
	}

	if (httpStatus) {
		return `HTTP ${httpStatus}${statusText ? ` ${statusText}` : ''} saat mengakses ${context}.`;
	}

	return error?.message || String(error || `Gagal mengakses ${context}.`);
}
