import similarity from '../lib/similarity.js';

let handler = (m) => m;

handler.before = async function (m, { match, isOwner }) {
	const chat = global.db.data?.chats?.[m.chat];
	const user = global.db.data?.users?.[m.sender];
	if (!isOwner && (chat?.isBanned || user?.banned)) return;
	if (m.isGroup && !isOwner && chat && !chat.init && !chat.permanent && !(chat.gcdate > Date.now())) return;
	let usedPrefix;
	if ((usedPrefix = (match?.[0] || '')[0])) {
		let noPrefix = m.text.replace(usedPrefix, '').trim();
		let cmd = noPrefix.split(/\s+/)[0]?.toLowerCase();
		if (!cmd || cmd.length < 2) return;

		let alias = Object.values(global.plugins)
			.filter((v) => v && v.help && !v.disabled)
			.flatMap((v) => (Array.isArray(v.help) ? v.help : [v.help]))
			.map((h) => String(h).split(/\s+/)[0].toLowerCase())
			.filter(Boolean);

		alias = [...new Set(alias)];
		if (alias.includes(cmd)) return;

		// Check if any plugin command regex already matches this command
		let isKnown = Object.values(global.plugins).some((plugin) => {
			if (!plugin || plugin.disabled || !plugin.command) return false;
			if (plugin.command instanceof RegExp) return plugin.command.test(cmd);
			if (Array.isArray(plugin.command)) return plugin.command.some((c) => (c instanceof RegExp ? c.test(cmd) : c === cmd));
			return plugin.command === cmd;
		});
		if (isKnown) return;

		let best = null;
		let bestScore = 0;
		for (const candidate of alias) {
			const score = similarity(cmd, candidate);
			if (score > bestScore) {
				bestScore = score;
				best = candidate;
			}
		}

		if (best && bestScore >= 0.65) {
			let pct = Math.round(bestScore * 100);
			let text = `• Halo Kak @${m.sender.split('@')[0]}, apakah maksud kamu *${usedPrefix + best}* ?\n\n ◦ Nama menu: *${usedPrefix + best}*\n ◦ Kemiripan: *${pct}%*`;
			await this.reply(m.chat, text, m, { mentions: [m.sender] });
		}
	}
};

export default handler;
