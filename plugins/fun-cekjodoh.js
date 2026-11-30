let handler = async (m, { conn, text, mentionedJid, participants }) => {
    //let user1 = m.mentionedJid[0] ? m.mentionedJid[0] : m.quoted ? m.quoted.sender.replace(/[^0-9]/g, '') + '@s.whatsapp.net' : false;
    //let user2 = m.mentionedJid[1] ? m.mentionedJid[1] : false;
    //if (!user1 || !user2) {
    //    return conn.reply(m.chat, 'Tag dua nama atau satu tag dan satu kutipan!', m);
    //}
    const botJid = conn.getJid ? conn.getJid(conn.user?.jid) : conn.user?.jid;
    let members = participants
        .map(p => ({ ...p, resolvedId: conn.getJid ? conn.getJid(p.phoneNumber || p.id) : p.id }))
        .filter(p => p.resolvedId !== botJid && !p.admin);

    if (members.length < 2) {
        return conn.reply(m.chat, 'Minimal harus ada 2 anggota non-admin di grup!', m);
    }
    let [user1, user2] = pickRandom(members, 2);

    let jodohReasons = [
        "Kalian berdua memiliki kesamaan yang luar biasa dan saling melengkapi.",
        "Hubungan kalian penuh dengan pengertian dan saling mendukung.",
        "Kalian memiliki chemistry yang kuat dan akan saling melengkapi.",
        "Kalian saling memahami satu sama lain tanpa perlu banyak kata.",
        "Kalian berdua selalu menemukan cara untuk membuat satu sama lain tersenyum.",
        "Kalian memiliki tujuan hidup yang sama dan saling mendukung.",
        "Kalian berdua memiliki rasa hormat yang besar satu sama lain.",
        "Kalian bisa saling mengandalkan dalam situasi apapun.",
        "Kalian selalu merasa nyaman dan aman saat bersama.",
        "Kalian berdua selalu tahu bagaimana membuat satu sama lain bahagia.",
        "Kalian memiliki ketertarikan yang sama dan dapat menikmatinya bersama.",
        "Kalian bisa saling melengkapi dalam banyak hal.",
        "Kalian selalu saling mendukung dan memberi semangat.",
        "Kalian berdua memiliki cara yang unik dalam menunjukkan cinta.",
        "Kalian berbagi banyak kenangan indah bersama.",
        "Kalian selalu menemukan cara untuk menyelesaikan masalah bersama.",
        "Kalian saling mengerti dan menerima kekurangan satu sama lain."
    ];

    let tidakReasons = [
        "Meskipun kalian baik, tapi kalian berdua mungkin tidak cocok bersama.",
        "Kalian mungkin lebih baik sebagai teman daripada pasangan.",
        "Perbedaan kalian terlalu besar untuk diatasi dalam hubungan romantis.",
        "Kalian mungkin memiliki visi hidup yang berbeda.",
        "Terlalu banyak perbedaan yang membuat hubungan kalian sulit.",
        "Kalian mungkin sulit menemukan kesamaan dalam hal penting.",
        "Kalian cenderung sering bertengkar dan sulit berkompromi.",
        "Kalian mungkin kurang memiliki kesamaan dalam nilai dan prinsip.",
        "Kalian mungkin lebih bahagia jika bersama orang lain.",
        "Perbedaan kepribadian kalian mungkin sulit untuk dijembatani.",
        "Kalian mungkin sulit berkomunikasi secara efektif.",
        "Kalian mungkin kurang bisa saling memahami kebutuhan satu sama lain.",
        "Kalian mungkin lebih baik menjalani hidup masing-masing.",
        "Kalian mungkin kurang memiliki kompatibilitas dalam jangka panjang.",
        "Kalian mungkin kurang memiliki kesamaan dalam hal penting.",
        "Kalian mungkin sulit untuk sepakat dalam hal penting."
    ];

    let result = pickRandom(["JODOH", "TIDAK"])[0];
    let reason = (result === "JODOH" ? pickRandom(jodohReasons) : pickRandom(tidakReasons))[0];

    conn.reply(m.chat, `
⬣───「 *CEK JODOH* 」───⬣
⬡ Nama 1: @${user1.resolvedId.split`@`[0]}
⬡ Nama 2: @${user2.resolvedId.split`@`[0]}
⬡ Hasil: ${result}
⬡ Alasan: ${reason}
⬣────────────────⬣
`.trim(), m, { mentions: conn.parseMention ? conn.parseMention(`@${user1.resolvedId.split('@')[0]} @${user2.resolvedId.split('@')[0]}`) : [user1.resolvedId, user2.resolvedId] });
};

handler.help = ['cekjodoh']
handler.command = /^cekjodoh$/i
handler.tags = ['cekjodoh']

export default handler

//function pickRandom(list) {
//    return list[Math.floor(Math.random() * list.length)];
//}
function pickRandom(list, n = 1) {
    let result = [];
    for (let i = 0; i < n; i++) {
        let index = Math.floor(Math.random() * list.length);
        result.push(list.splice(index, 1)[0]);
    }
    return result;
}