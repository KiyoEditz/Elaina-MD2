let handler = (m) => m;

handler.before = async function (m) {
	const resolvedSender = (this?.getJid ? this.getJid(m.sender) : m.sender) || m.sender;
	const user = global.db.data.users[resolvedSender] || global.db.data.users[m.sender];
	if (!user) return;
	if (user.premiumTime > 0 && Date.now() >= user.premiumTime) {
		user.premiumTime = 0;
		user.premium = false;
	}
};

export default handler;
