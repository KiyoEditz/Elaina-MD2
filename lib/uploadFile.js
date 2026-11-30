import { fileTypeFromBuffer } from 'file-type';

/**
 * Upload ephemeral file to file.io
 * Expired in 1 day, 100MB Max Filesize
 * @param {Buffer} buffer File Buffer
 * @returns {Promise<string>}
 */
const fileIO = async (buffer) => {
	const type = await fileTypeFromBuffer(buffer);
	const ext = type ? type.ext : 'bin';
	const form = new FormData();
	form.append('file', new Blob([buffer], { type: type?.mime || 'application/octet-stream' }), 'tmp.' + ext);
	const res = await fetch('https://file.io/?expires=1d', {
		method: 'POST',
		body: form,
		signal: AbortSignal.timeout(20000),
	});
	const json = await res.json();
	if (!json.success) throw json;
	return json.link;
};

/**
 * Upload file to storage.restfulapi.my.id
 * @param {Buffer|Buffer[]} inp File Buffer or Array of them
 * @returns {Promise<string|null|(string|null)[]>}
 */
const RESTfulAPI = async (inp) => {
	const form = new FormData();
	const buffers = Array.isArray(inp) ? inp : [inp];
	for (let i = 0; i < buffers.length; i++) {
		const buf = buffers[i];
		const type = await fileTypeFromBuffer(buf).catch(() => null);
		form.append('file', new Blob([buf], { type: type?.mime || 'application/octet-stream' }), `file${i}.${type?.ext || 'bin'}`);
	}
	const res = await fetch('https://storage.restfulapi.my.id/upload', {
		method: 'POST',
		body: form,
		signal: AbortSignal.timeout(20000),
	});
	const text = await res.text();
	try {
		const json = JSON.parse(text);
		if (!Array.isArray(inp)) return json.files[0].url;
		return json.files.map((r) => r.url);
	} catch {
		throw text;
	}
};

/**
 * Upload file to Uguu.se as fallback
 * @param {Buffer} buffer
 * @returns {Promise<string>}
 */
const Uguu = async (buffer) => {
	const type = await fileTypeFromBuffer(buffer);
	const ext = type ? type.ext : 'bin';
	const form = new FormData();
	form.append('files[]', new Blob([Buffer.from(buffer)], { type: type?.mime || 'application/octet-stream' }), 'file.' + ext);
	const res = await fetch('https://uguu.se/upload.php', {
		method: 'POST',
		body: form,
		signal: AbortSignal.timeout(20000),
	});
	const json = await res.json();
	if (json?.files?.[0]?.url) return json.files[0].url;
	throw new Error('Upload to Uguu failed');
};

/**
 * Upload file with fallbacks
 * @param {Buffer|Buffer[]} inp
 * @returns {Promise<string|null|(string|null)[]>}
 */
async function uploadFile(inp) {
	let err = false;
	for (let upload of [Uguu, RESTfulAPI, fileIO]) {
		try {
			return await upload(inp);
		} catch (e) {
			err = e;
		}
	}
	if (err) throw err;
}

uploadFile.fileIO = fileIO;
uploadFile.RESTfulAPI = RESTfulAPI;
uploadFile.Uguu = Uguu;

export { fileIO, RESTfulAPI, Uguu };
export default uploadFile;
