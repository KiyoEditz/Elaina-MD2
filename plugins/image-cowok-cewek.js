import axios from 'axios';

async function searchPinterest(query) {
	const url = `https://www.pinterest.com/resource/BaseSearchResource/get/?source_url=${encodeURIComponent('/search/pins/?q=' + query)}&data=${encodeURIComponent(JSON.stringify({ options: { query, scope: 'pins' }, context: {} }))}`;
	const { data } = await axios.get(url, {
		headers: {
			'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
			Accept: 'application/json',
		},
		timeout: 10000,
	});
	const results = data?.resource_response?.data?.results || [];
	return results.map((r) => r?.images?.orig?.url).filter(Boolean);
}

let handler = async (m, { conn, command }) => {
	const query = 'foto ' + command.replace('k', '');
	const res = await searchPinterest(query);
	if (!res.length) throw 'Tidak ada hasil ditemukan.';
	const pint = conn.pickRandom(res);
	await conn.sendFile(m.chat, pint, 'img.jpg', '', m);
};

handler.help = ['cowok', 'cewek'];
handler.tags = ['imagerandom'];
handler.command = /^(cowok?|cewek?|perempuan|gadis|model)$/i;

export default handler;
