// [NOTE] Plugin ini menggunakan API pihak ketiga (api.siputzx.my.id).
// Jika endpoint error/offline/limit, perbarui ke scraper lokal atau ganti endpoint alternatif.
import { ytIdRegex } from '../lib/y2mate.js';
import axios from 'axios';
import { tiktokdl } from 'tiktokdl';

const acc = 'Link accept';
const can_drop = 'Kamu bisa download link ini langsung tanpa harus menulis perintah!\nCukup langsung kirim link ke chat ini';

let handler = (m) => m;

handler.before = async function (m, { conn, isPrems, isOwner }) {
	const chat = global.db.data.chats[m.chat];
	const user = global.db.data.users[m.sender];
	if (!chat || !user || chat.isBanned || user.banned || m.isBaileys || !m.text) return;

	conn.autodl = conn.autodl || {};
	if (m.sender in conn.autodl) {
		delete conn.autodl[m.sender];
		return;
	}

	// TikTok auto-downloader
	if (/https?:\/\/(www\.|v(t|m)\.|t\.)?tiktok\.com/i.test(m.text)) {
		if (/^..?t(ik)?t(ok)?2? /i.test(m.text)) {
			return m.reply(can_drop);
		}
		try {
			const match = /https?:\/\/(www\.|v(t|m)\.|t\.)?tiktok\.com\/\S+/i.exec(m.text);
			if (!match) return;
			const link = match[0];
			await m.reply(acc);
			const tt = await tiktokdl(link);
			const { video, music } = tt || {};
			if (video) {
				await conn.sendFile(m.chat, video, Date.now() + '.mp4', '*TikTok Video Downloader*', m, null, {
					asDocument: user.useDocument || false,
				});
			}
			if (music) {
				await conn.sendFile(m.chat, music, Date.now() + '.mp3', '*TikTok Music Downloader*', m, null, {
					asDocument: user.useDocument || false,
				});
			}
			return true;
		} catch (e) {
			console.error('[_autodl tiktok error]', e.message);
		}
	}

	// Instagram auto-downloader
	if (/https?:\/\/(www\.)?instagram\.com\/(p|reel|tv)/i.test(m.text)) {
		if (/^..?(ig|instagram)2? /i.test(m.text)) {
			return m.reply(can_drop);
		}
		try {
			const match = /https?:\/\/(www\.)?instagram\.com\/(p|reel|tv)\/\S+/i.exec(m.text);
			if (!match) return;
			const link = match[0];
			await m.reply(acc);
			const ig = await fetch(global.API('alya', '/api/ig', { url: link }, 'apikey'), { signal: AbortSignal.timeout(15000) });
			const res = await ig.json();
			const vid = res?.data;
			if (!Array.isArray(vid) || !vid.length) return;

			await m.reply('_Sedang proses mengirim..._');
			for (const { type, url } of vid) {
				await conn.sendFile(m.chat, url, 'ig.' + (type === 'image' ? 'jpg' : 'mp4'), '', m, null, {
					asDocument: user.useDocument || false,
				});
			}
			return true;
		} catch (e) {
			console.error('[_autodl ig error]', e.message);
		}
	}

	// YouTube auto-downloader
	if (ytIdRegex.test(m.text)) {
		if (/^..?yt|^..?youtu/i.test(m.text)) {
			return m.reply(can_drop);
		}
		try {
			const urlMatch = m.text.match(/https?:\/\/\S+/i);
			if (!urlMatch) return;
			const ytUrl = urlMatch[0];
			const response = await axios.get(`https://api.siputzx.my.id/api/d/youtube?url=${encodeURIComponent(ytUrl)}`, { timeout: 15000 }).catch(() => null);
			const dlData = response?.data?.data;
			if (!dlData) return;

			const title = dlData.title || 'YouTube';
			const videoUrl = dlData.video || dlData.dl;
			const audioUrl = dlData.mp3;
			if (videoUrl) {
				await conn.sendFile(m.chat, videoUrl, `${title}.mp4`, `*${title}*`, m, null, {
					asDocument: !(isPrems || isOwner) ? false : Boolean(user.useDocument),
				});
			}
			if (audioUrl) {
				await conn.sendFile(m.chat, audioUrl, `${title}.mp3`, '', m, null, {
					asDocument: true,
				});
			}
			return true;
		} catch (e) {
			console.error('[_autodl yt error]', e.message);
		}
	}

	delete conn.autodl[m.sender];
	return;
};

export default handler;
