import axios from 'axios';

const ANILIST_GRAPHQL = 'https://graphql.anilist.co';

const SEARCH_QUERY = `
query ($search: String, $type: MediaType, $perPage: Int) {
  Page(page: 1, perPage: $perPage) {
    media(search: $search, type: $type, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
      id
      idMal
      type
      format
      status
      episodes
      chapters
      season
      seasonYear
      averageScore
      popularity
      siteUrl
      title {
        romaji
        english
        native
      }
      coverImage {
        large
      }
    }
  }
}
`;

const DETAIL_QUERY = `
query ($id: Int, $search: String, $type: MediaType) {
  Media(id: $id, search: $search, type: $type) {
    id
    idMal
    type
    format
    status
    description(asHtml: false)
    startDate { year month day }
    endDate { year month day }
    season
    seasonYear
    episodes
    duration
    chapters
    volumes
    countryOfOrigin
    isLicensed
    source
    hashtag
    trailer {
      id
      site
    }
    coverImage {
      extraLarge
      large
    }
    bannerImage
    genres
    synonyms
    averageScore
    meanScore
    popularity
    favourites
    trending
    isAdult
    siteUrl
    title {
      romaji
      english
      native
    }
    nextAiringEpisode {
      episode
      timeUntilAiring
      airingAt
    }
    studios {
      edges {
        isMain
        node {
          name
        }
      }
    }
    tags {
      name
      rank
      isMediaSpoiler
      isGeneralSpoiler
    }
    rankings {
      rank
      type
      context
      year
      season
      allTime
    }
    relations {
      edges {
        relationType(version: 2)
        node {
          id
          type
          format
          status
          title {
            romaji
            english
          }
        }
      }
    }
    characters(sort: [ROLE, RELEVANCE, ID], page: 1, perPage: 8) {
      edges {
        role
        node {
          name {
            full
          }
        }
        voiceActors(language: JAPANESE, sort: [RELEVANCE, ID]) {
          name {
            full
          }
        }
      }
    }
    staff(sort: [RELEVANCE, ID], page: 1, perPage: 8) {
      edges {
        role
        node {
          name {
            full
          }
        }
      }
    }
    stats {
      statusDistribution {
        status
        amount
      }
    }
    recommendations(sort: [RATING_DESC, ID], page: 1, perPage: 5) {
      nodes {
        rating
        mediaRecommendation {
          id
          format
          averageScore
          title {
            romaji
            english
          }
        }
      }
    }
    externalLinks {
      site
      url
      type
    }
  }
}
`;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

const FORMAT_LABEL = {
	TV: 'TV',
	TV_SHORT: 'TV Short',
	MOVIE: 'Movie',
	SPECIAL: 'Special',
	OVA: 'OVA',
	ONA: 'ONA',
	MUSIC: 'Music',
	MANGA: 'Manga',
	NOVEL: 'Light Novel',
	ONE_SHOT: 'One-shot',
};

const STATUS_LABEL = {
	FINISHED: 'Finished',
	RELEASING: 'Releasing',
	NOT_YET_RELEASED: 'Not Yet Released',
	CANCELLED: 'Cancelled',
	HIATUS: 'Hiatus',
};

const SEASON_LABEL = {
	WINTER: 'Winter',
	SPRING: 'Spring',
	SUMMER: 'Summer',
	FALL: 'Fall',
};

const SOURCE_LABEL = {
	ORIGINAL: 'Original',
	MANGA: 'Manga',
	LIGHT_NOVEL: 'Light Novel',
	VISUAL_NOVEL: 'Visual Novel',
	VIDEO_GAME: 'Video Game',
	OTHER: 'Other',
	NOVEL: 'Novel',
	DOUJINSHI: 'Doujinshi',
	ANIME: 'Anime',
	WEB_NOVEL: 'Web Novel',
	LIVE_ACTION: 'Live Action',
	GAME: 'Game',
	COMIC: 'Comic',
	MULTIMEDIA_PROJECT: 'Multimedia Project',
	PICTURE_BOOK: 'Picture Book',
};

const DIST_LABEL = {
	CURRENT: 'Current',
	PLANNING: 'Planning',
	COMPLETED: 'Completed',
	DROPPED: 'Dropped',
	PAUSED: 'Paused',
};

function fmtLabel(map, val) {
	if (!val) return '-';
	return map[val] || String(val).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function fmtDate(d) {
	if (!d || (!d.year && !d.month && !d.day)) return '-';
	const parts = [];
	if (d.day) parts.push(String(d.day));
	if (d.month && MONTHS[d.month - 1]) parts.push(MONTHS[d.month - 1]);
	if (d.year) parts.push(String(d.year));
	return parts.join(' ');
}

function fmtNum(n) {
	if (typeof n !== 'number' || !Number.isFinite(n)) return '-';
	return n.toLocaleString('id-ID');
}

function fmtCountdown(sec) {
	const s = Math.max(0, Number(sec) || 0);
	const d = Math.floor(s / 86400);
	const h = Math.floor((s % 86400) / 3600);
	const m = Math.floor((s % 3600) / 60);
	const parts = [];
	if (d) parts.push(`${d} hari`);
	if (h) parts.push(`${h} jam`);
	if (m || !parts.length) parts.push(`${m} menit`);
	return parts.join(' ');
}

function cleanDescription(raw) {
	if (!raw) return 'Tidak ada sinopsis.';
	return String(raw)
		.replace(/<br\s*\/?>/gi, '\n')
		.replace(/<\/?(?:i|em)>/gi, '_')
		.replace(/<\/?(?:b|strong)>/gi, '*')
		.replace(/<[^>]+>/g, '')
		.replace(/&quot;/g, '"')
		.replace(/&#039;|&apos;/g, "'")
		.replace(/&amp;/g, '&')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

function buildTrailerUrl(trailer) {
	if (!trailer?.id || !trailer?.site) return null;
	const site = String(trailer.site).toLowerCase();
	if (site === 'youtube') return `https://youtu.be/${trailer.id}`;
	if (site === 'dailymotion') return `https://www.dailymotion.com/video/${trailer.id}`;
	return null;
}

async function queryAniList(query, variables) {
	try {
		const { data } = await axios.post(
			ANILIST_GRAPHQL,
			{ query, variables },
			{
				headers: {
					'Content-Type': 'application/json',
					Accept: 'application/json',
					'User-Agent': 'Elaina-MD2/4.0 (AniList Plugin)',
				},
				timeout: 15000,
			}
		);
		if (data?.errors?.length && !data?.data) {
			throw new Error(data.errors[0].message || 'AniList GraphQL error');
		}
		return data?.data || null;
	} catch (err) {
		const apiErr = err?.response?.data?.errors?.[0]?.message;
		if (err?.response?.status === 404 || /Not Found/i.test(apiErr || '')) {
			return null;
		}
		if (err?.response?.status === 429) {
			throw new Error('AniList sedang rate-limit, coba lagi beberapa detik.');
		}
		throw new Error(apiErr || err?.message || 'Gagal menghubungi AniList API.');
	}
}

export async function searchAniList(query, type = 'ANIME', perPage = 10) {
	const data = await queryAniList(SEARCH_QUERY, {
		search: query,
		type: type || undefined,
		perPage,
	});
	return data?.Page?.media || [];
}

export async function detailAniList(input, forcedType = null) {
	const raw = String(input || '').trim();
	if (!raw) return null;

	// Deteksi URL AniList: https://anilist.co/anime/154587/... atau https://anilist.co/manga/12345/...
	const urlMatch = raw.match(/anilist\.co\/(anime|manga)\/(\d+)/i);
	if (urlMatch) {
		const urlType = urlMatch[1].toUpperCase();
		const id = Number(urlMatch[2]);
		const data = await queryAniList(DETAIL_QUERY, { id, type: urlType });
		return data?.Media || null;
	}

	// Deteksi ID numerik langsung
	if (/^\d+$/.test(raw)) {
		const id = Number(raw);
		const data = await queryAniList(DETAIL_QUERY, { id, type: forcedType || undefined });
		return data?.Media || null;
	}

	// Fallback: cari langsung berdasarkan judul
	const data = await queryAniList(DETAIL_QUERY, {
		search: raw,
		type: forcedType || 'ANIME',
	});
	return data?.Media || null;
}

export function formatSearchMessage(results, query, usedPrefix, typeLabel) {
	const p = usedPrefix || '.';
	const header = `╭──── 〔 ANILIST SEARCH (${typeLabel}) 〕 ─⬣\n ⬡ *Query* : ${query}\n ⬡ *Hasil* : ${results.length} ditemukan\n╰────────⬣\n`;
	const body = results
		.map((item, i) => {
			const romaji = item.title?.romaji || '-';
			const eng = item.title?.english && item.title.english !== romaji ? `\n   _${item.title.english}_` : '';
			const format = fmtLabel(FORMAT_LABEL, item.format);
			const status = fmtLabel(STATUS_LABEL, item.status);
			const score = item.averageScore ? `${item.averageScore}%` : '-';
			const season = item.season && item.seasonYear ? `${fmtLabel(SEASON_LABEL, item.season)} ${item.seasonYear}` : item.seasonYear || '-';
			const count =
				item.type === 'MANGA'
					? item.chapters
						? `${item.chapters} ch`
						: '?'
					: item.episodes
						? `${item.episodes} eps`
						: '?';
			return (
				`*${i + 1}. ${romaji}*${eng}\n` +
				`   • ID: \`${item.id}\` | ${format} | ${count} | ⭐ ${score}\n` +
				`   • Status: ${status} | Season: ${season}\n` +
				`   • Link: ${item.siteUrl}`
			);
		})
		.join('\n\n');

	const sampleId = results[0]?.id || '154587';
	const footer = `\n\n_Lihat detail lengkap dengan:_\n• \`${p}anilist detail ${sampleId}\``;
	return header + '\n' + body + footer;
}

export function formatDetailMessages(media) {
	const romaji = media.title?.romaji || '-';
	const english = media.title?.english || '-';
	const nativeTitle = media.title?.native || '-';
	const synonyms = Array.isArray(media.synonyms) && media.synonyms.length ? media.synonyms.join(', ') : '-';

	const studios = (media.studios?.edges || []).filter((e) => e.isMain).map((e) => e.node?.name).filter(Boolean);
	const producers = (media.studios?.edges || []).filter((e) => !e.isMain).map((e) => e.node?.name).filter(Boolean);
	const genres = Array.isArray(media.genres) && media.genres.length ? media.genres.join(', ') : '-';
	const tags = (media.tags || [])
		.filter((t) => !t.isMediaSpoiler && !t.isGeneralSpoiler)
		.slice(0, 10)
		.map((t) => `${t.name} (${t.rank}%)`);
	const trailerUrl = buildTrailerUrl(media.trailer);

	const seasonText =
		media.season && media.seasonYear
			? `${fmtLabel(SEASON_LABEL, media.season)} ${media.seasonYear}`
			: media.seasonYear
				? String(media.seasonYear)
				: '-';

	// === BAGIAN 1: METADATA LENGKAP ===
	const metaLines = [
		`╭──── 〔 ANILIST DETAIL 〕 ─⬣`,
		` *${romaji}*`,
		english !== '-' && english !== romaji ? ` _${english}_` : null,
		`╰────────⬣`,
		'',
		`*📋 METADATA*`,
		`• *ID AniList* : ${media.id}${media.idMal ? ` (MAL: ${media.idMal})` : ''}`,
		`• *Romaji* : ${romaji}`,
		`• *English* : ${english}`,
		`• *Native* : ${nativeTitle}`,
		synonyms !== '-' ? `• *Synonyms* : ${synonyms}` : null,
		media.nextAiringEpisode
			? `• *Airing* : Ep ${media.nextAiringEpisode.episode} dalam ${fmtCountdown(media.nextAiringEpisode.timeUntilAiring)}`
			: null,
		`• *Type / Format* : ${media.type || '-'} / ${fmtLabel(FORMAT_LABEL, media.format)}`,
		media.type === 'MANGA'
			? `• *Chapters / Volumes* : ${media.chapters ?? '?'} ch / ${media.volumes ?? '?'} vol`
			: `• *Episodes* : ${media.episodes ?? '?'}`,
		media.duration ? `• *Episode Duration* : ${media.duration} menit` : null,
		`• *Status* : ${fmtLabel(STATUS_LABEL, media.status)}`,
		`• *Start Date* : ${fmtDate(media.startDate)}`,
		`• *End Date* : ${fmtDate(media.endDate)}`,
		media.type !== 'MANGA' ? `• *Season* : ${seasonText}` : null,
		`• *Average Score* : ${media.averageScore != null ? `${media.averageScore}%` : '-'}`,
		`• *Mean Score* : ${media.meanScore != null ? `${media.meanScore}%` : '-'}`,
		`• *Popularity* : ${fmtNum(media.popularity)}`,
		`• *Favorites* : ${fmtNum(media.favourites)}`,
		studios.length ? `• *Studios* : ${studios.join(', ')}` : null,
		producers.length ? `• *Producers* : ${producers.join(', ')}` : null,
		`• *Source* : ${fmtLabel(SOURCE_LABEL, media.source)}`,
		`• *Country* : ${media.countryOfOrigin || '-'}`,
		media.hashtag ? `• *Hashtag* : ${media.hashtag}` : null,
		`• *18+ / Adult* : ${media.isAdult ? 'Ya' : 'Tidak'}`,
		`• *Genres* : ${genres}`,
		tags.length ? `• *Tags* : ${tags.join(', ')}` : null,
		trailerUrl ? `• *Trailer* : ${trailerUrl}` : null,
		`• *Link* : ${media.siteUrl || '-'}`,
	].filter((l) => l !== null);

	// === BAGIAN 2: OVERVIEW LENGKAP ===
	const overviewLines = [
		`*📖 OVERVIEW — SINOPSIS*`,
		cleanDescription(media.description),
	];

	// Rankings
	const rankings = (media.rankings || []).slice(0, 5);
	if (rankings.length) {
		overviewLines.push('', `*🏆 RANKINGS*`);
		for (const r of rankings) {
			const scope = r.allTime
				? 'All Time'
				: [r.season ? fmtLabel(SEASON_LABEL, r.season) : '', r.year || ''].filter(Boolean).join(' ');
			const label = r.context ? r.context.replace(/\b\w/g, (c) => c.toUpperCase()) : r.type;
			overviewLines.push(`• #${r.rank} ${label}${scope ? ` (${scope})` : ''}`);
		}
	}

	// Relations
	const relations = (media.relations?.edges || []).slice(0, 8);
	if (relations.length) {
		overviewLines.push('', `*🔗 RELATIONS*`);
		for (const e of relations) {
			const relType = fmtLabel({}, e.relationType);
			const relTitle = e.node?.title?.romaji || e.node?.title?.english || '-';
			const relFmt = fmtLabel(FORMAT_LABEL, e.node?.format);
			const relStatus = fmtLabel(STATUS_LABEL, e.node?.status);
			overviewLines.push(`• *${relType}*: ${relTitle} (${relFmt}, ${relStatus}) [ID: ${e.node?.id}]`);
		}
	}

	// Characters
	const chars = (media.characters?.edges || []).slice(0, 8);
	if (chars.length) {
		overviewLines.push('', `*👥 CHARACTERS*`);
		for (const c of chars) {
			const name = c.node?.name?.full || '-';
			const role = fmtLabel({}, c.role);
			const va = c.voiceActors?.[0]?.name?.full;
			overviewLines.push(`• ${name} (${role})${va ? ` — VA: ${va}` : ''}`);
		}
	}

	// Staff
	const staffList = (media.staff?.edges || []).slice(0, 8);
	if (staffList.length) {
		overviewLines.push('', `*🎬 STAFF*`);
		for (const s of staffList) {
			const name = s.node?.name?.full || '-';
			overviewLines.push(`• ${name} — ${s.role || '-'}`);
		}
	}

	// Status Distribution
	const dist = media.stats?.statusDistribution || [];
	if (dist.length) {
		const distStr = dist
			.map((d) => `${fmtLabel(DIST_LABEL, d.status)}: ${fmtNum(d.amount)}`)
			.join(' | ');
		overviewLines.push('', `*📊 STATUS DISTRIBUTION*`, distStr);
	}

	// Recommendations
	const recs = (media.recommendations?.nodes || [])
		.filter((n) => n?.mediaRecommendation)
		.slice(0, 5);
	if (recs.length) {
		overviewLines.push('', `*💡 RECOMMENDATIONS*`);
		for (const n of recs) {
			const rm = n.mediaRecommendation;
			const rTitle = rm.title?.romaji || rm.title?.english || '-';
			const rScore = rm.averageScore ? ` • ⭐ ${rm.averageScore}%` : '';
			const rRate = typeof n.rating === 'number' ? ` (+${n.rating})` : '';
			overviewLines.push(`• ${rTitle} [ID: ${rm.id}]${rScore}${rRate}`);
		}
	}

	// External & Streaming Links
	const extLinks = (media.externalLinks || []).slice(0, 8);
	if (extLinks.length) {
		overviewLines.push('', `*🌐 EXTERNAL & STREAMING LINKS*`);
		for (const l of extLinks) {
			overviewLines.push(`• ${l.site}: ${l.url}`);
		}
	}

	const metadataText = metaLines.join('\n');
	const overviewText = overviewLines.join('\n');
	const combined = `${metadataText}\n\n${overviewText}`;

	return {
		cover: media.coverImage?.extraLarge || media.coverImage?.large || null,
		metadataText,
		overviewText,
		combined,
	};
}

const handler = async (m, { conn, text, args, usedPrefix, command }) => {
	const p = usedPrefix || '.';
	const cmdLower = (command || 'anilist').toLowerCase();

	let action = '';
	let rest = '';

	if (cmdLower === 'anilistsearch') {
		action = 'search';
		rest = (text || '').trim();
	} else if (cmdLower === 'anilistdetail') {
		action = 'detail';
		rest = (text || '').trim();
	} else {
		const trimmed = (text || '').trim();
		// Mendukung format baru `.anilist search <query>` / `.anilist detail <id|url|judul>`
		// sekaligus kompatibel dengan format lama `search#query` / `detail#url`
		if (/^(search|detail)#/i.test(trimmed)) {
			const idx = trimmed.indexOf('#');
			action = trimmed.slice(0, idx).toLowerCase();
			rest = trimmed.slice(idx + 1).trim();
		} else {
			action = (args?.[0] || '').toLowerCase();
			rest = (args || []).slice(1).join(' ').trim();
		}
	}

	if (!action || !rest || !['search', 'detail'].includes(action)) {
		return m.reply(
			`╭──── 〔 ANILIST 〕 ─⬣\n` +
				`Gunakan perintah:\n` +
				`• \`${p}anilist search <judul>\` _(cari anime)_\n` +
				`• \`${p}anilist search manga <judul>\` _(cari manga)_\n` +
				`• \`${p}anilist detail <id | url | judul>\` _(metadata + overview lengkap)_\n\n` +
				`*Contoh:*\n` +
				`• \`${p}anilist search Frieren\`\n` +
				`• \`${p}anilist detail 154587\`\n` +
				`• \`${p}anilist detail https://anilist.co/anime/154587/Sousou-no-Frieren/\`\n` +
				`╰────────⬣`
		);
	}

	await conn.sendMessage(m.chat, { react: { text: '⏳', key: m.key } }).catch(() => {});

	try {
		if (action === 'search') {
			let mediaType = 'ANIME';
			let query = rest;
			if (/^(anime|manga)\s+/i.test(rest)) {
				const parts = rest.split(/\s+/);
				mediaType = parts[0].toUpperCase();
				query = parts.slice(1).join(' ').trim();
			}
			if (!query) {
				return m.reply(`Masukkan judul yang ingin dicari!\nContoh: \`${p}anilist search Frieren\``);
			}

			const results = await searchAniList(query, mediaType, 10);
			if (!results.length) {
				await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } }).catch(() => {});
				return m.reply(`Tidak ada hasil AniList untuk *${query}*.`);
			}

			const msg = formatSearchMessage(results, query, p, mediaType);
			await m.reply(msg);
			await conn.sendMessage(m.chat, { react: { text: '✔️', key: m.key } }).catch(() => {});
			return;
		}

		if (action === 'detail') {
			let forcedType = null;
			let target = rest;
			if (/^(anime|manga)\s+/i.test(rest)) {
				const parts = rest.split(/\s+/);
				forcedType = parts[0].toUpperCase();
				target = parts.slice(1).join(' ').trim();
			}

			const media = await detailAniList(target, forcedType);
			if (!media) {
				await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } }).catch(() => {});
				return m.reply(`Detail AniList tidak ditemukan untuk *${target}*.`);
			}

			const { cover, metadataText, overviewText, combined } = formatDetailMessages(media);

			// Jika gabungan <= 3800 karakter, kirim 1 pesan gambar+caption lengkap;
			// jika lebih panjang, kirim gambar+metadata lalu susul overview agar tidak terpotong WhatsApp.
			if (cover && combined.length <= 3800) {
				try {
					await conn.sendMessage(
						m.chat,
						{ image: { url: cover }, caption: combined },
						{ quoted: m }
					);
				} catch {
					await m.reply(combined);
				}
			} else if (cover) {
				try {
					await conn.sendMessage(
						m.chat,
						{ image: { url: cover }, caption: metadataText },
						{ quoted: m }
					);
					await m.reply(overviewText);
				} catch {
					await m.reply(metadataText);
					await m.reply(overviewText);
				}
			} else {
				await m.reply(combined);
			}

			await conn.sendMessage(m.chat, { react: { text: '✔️', key: m.key } }).catch(() => {});
		}
	} catch (err) {
		console.error('[anime-anilist]', err);
		await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } }).catch(() => {});
		m.reply(`Gagal mengambil data dari AniList!\n\n${err?.message || err}`);
	}
};

handler.help = ['anilist search <judul>', 'anilist detail <id|url|judul>'];
handler.command = /^(anilist|anilistsearch|anilistdetail)$/i;
handler.tags = ['anime'];

export default handler;
