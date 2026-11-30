let handler = (m) => m;

handler.before = async function (m) {
	let user = global.db.data.users[m.sender];
	if (!user) return;
	if (user.premiumTime > 0 && Date.now() >= user.premiumTime) {
		user.premiumTime = 0;
		user.premium = false;
	}
};

export default handler;
