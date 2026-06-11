// Memuat variabel lingkungan dari file .env
require('dotenv').config();

const { Client, GatewayIntentBits, REST, Routes, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const express = require('express');
const fsp = require('fs').promises; // Menggunakan fs.promises untuk menghindari callback hell

// ==========================================
// FUNGSI HELPER & DATABASE
// ==========================================

// Helper Database: Membaca file JSON
async function readDB(filename) {
    try {
        const data = await fsp.readFile(filename, 'utf8');
        return JSON.parse(data || '{}');
    } catch (err) {
        return {}; // Kembalikan objek kosong jika file tidak ada/gagal dibaca
    }
}

// Helper Database: Menulis ke file JSON
async function writeDB(filename, data) {
    try {
        await fsp.writeFile(filename, JSON.stringify(data, null, 4));
    } catch (err) {
        console.error(`[DB Error] Gagal menulis ke ${filename}:`, err);
    }
}

// Helper: Pencatatan Audit Log
async function saveLog(actor, guildId, action, details) {
    let adminName = 'Admin Tidak Dikenal';
    
    if (actor && actor.session && actor.session.user) {
        adminName = actor.session.user.global_name || actor.session.user.username;
    } else if (typeof actor === 'string') {
        adminName = actor;
    }

    const logEntry = {
        timestamp: new Date().toISOString(),
        admin: adminName,
        action: action,
        details: details
    };

    const db = await readDB('logs.json');
    if (!db[guildId]) db[guildId] = [];
    
    db[guildId].unshift(logEntry);
    if (db[guildId].length > 50) db[guildId].pop();
    
    await writeDB('logs.json', db);
}

// Helper: Merakit Progress Bar Teks untuk Embed Discord
function generatePollEmbed(question, options, totalVotes, isClosed = false) {
    let descriptionText = '';
    
    options.forEach((opt, idx) => {
        const percentage = totalVotes > 0 ? Math.round((opt.votes / totalVotes) * 100) : 0;
        const filledLength = Math.round(percentage / 10);
        const emptyLength = 10 - filledLength;
        const progressBar = '█'.repeat(filledLength) + '░'.repeat(emptyLength);
        
        descriptionText += `**${idx + 1}. ${opt.label}**\n\`${progressBar}\` ${percentage}% (${opt.votes} Suara)\n\n`;
    });

    return new EmbedBuilder()
        .setTitle(isClosed ? '🔒 Pemungutan Suara (DITUTUP)' : '📊 Pemungutan Suara (Polling)')
        .setDescription(`### ${question}\n\n${descriptionText}`)
        .setColor(isClosed ? '#ef4444' : '#ffffff')
        .setFooter({ text: `Total Hak Suara: ${totalVotes} | IIDB Voting System` });
}

// ==========================================
// 1. INISIALISASI EXPRESS (Backend Dashboard)
// ==========================================
const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.urlencoded({ extended: true }));
app.set('view engine', 'ejs');
app.use(express.static('public'));

// Route 1: Halaman Utama Web
app.get('/', (req, res) => {
    res.send(`
        <!DOCTYPE html>
        <html lang="id">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>IIDB - Login</title>
            <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;800&display=swap" rel="stylesheet">
            <style>
                body { background: #0b0f19; color: #f8fafc; font-family: 'Inter', sans-serif; display: flex; justify-content: center; align-items: center; height: 100vh; margin: 0; overflow: hidden; }
                .aurora-bg { position: absolute; width: 800px; height: 800px; background: radial-gradient(circle, rgba(59,130,246,0.15) 0%, rgba(168,85,247,0.15) 30%, transparent 70%); top: 50%; left: 50%; transform: translate(-50%, -50%); z-index: -1; filter: blur(60px); }
                .card { background: linear-gradient(#111827, #111827) padding-box, linear-gradient(135deg, #06b6d4, #3b82f6, #a855f7) border-box; border: 2px solid transparent; border-radius: 16px; padding: 40px; text-align: center; box-shadow: 0 20px 40px rgba(0,0,0,0.4); max-width: 400px; }
                .bot-logo { width: 110px; height: 110px; border-radius: 50%; object-fit: cover; border: 3px solid transparent; background: linear-gradient(#111827, #111827) padding-box, linear-gradient(135deg, #06b6d4, #a855f7) border-box; padding: 4px; margin-bottom: 15px; box-shadow: 0 10px 20px rgba(0,0,0,0.5); }
                .title { background: linear-gradient(135deg, #06b6d4, #a855f7); -webkit-background-clip: text; -webkit-text-fill-color: transparent; font-weight: 800; font-size: 22px; margin: 0 0 5px 0; }
                .subtitle { color: #94a3b8; font-size: 14px; margin-bottom: 30px; line-height: 1.5; }
                .btn { background: linear-gradient(135deg, #3b82f6, #a855f7); color: white; padding: 14px 28px; text-decoration: none; border-radius: 8px; font-weight: 600; display: inline-block; transition: all 0.3s; border: none; cursor: pointer; }
                .btn:hover { box-shadow: 0 0 20px rgba(168,85,247,0.4); transform: translateY(-2px); }
            </style>
        </head>
        <body>
            <div class="aurora-bg"></div>
            <div class="card">
                <img src="/IIDB_logo.jpg" alt="IIDB Logo" class="bot-logo">
                <h1 class="title">IIDB</h1>
                <p class="subtitle">Sistem manajemen server terintegrasi dengan teknologi otomasi dan moderasi tingkat lanjut.</p>
                <a href="/login" class="btn">Login with Discord</a>
            </div>
        </body>
        </html>
    `);
});

// Route 2: Redirect OAuth
app.get('/login', (req, res) => {
    res.redirect(process.env.DISCORD_OAUTH_URL);
});

// Route 3: Discord OAuth Callback
app.get('/auth/discord/callback', async (req, res) => {
    const code = req.query.code;
    if (!code) return res.send('Login dibatalkan atau gagal.');

    try {
        const params = new URLSearchParams({
            client_id: process.env.CLIENT_ID,
            client_secret: process.env.CLIENT_SECRET,
            grant_type: 'authorization_code',
            code: code,
            redirect_uri: 'http://localhost:3000/auth/discord/callback'
        });

        const tokenResponse = await fetch('https://discord.com/api/oauth2/token', {
            method: 'POST',
            body: params,
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
        });
        const { access_token: accessToken } = await tokenResponse.json();

        const [userResponse, guildsResponse] = await Promise.all([
            fetch('https://discord.com/api/users/@me', { headers: { authorization: `Bearer ${accessToken}` } }),
            fetch('https://discord.com/api/users/@me/guilds', { headers: { authorization: `Bearer ${accessToken}` } })
        ]);

        const userData = await userResponse.json();
        const guildsData = await guildsResponse.json();

        const adminGuilds = guildsData.filter(guild => guild.owner || (BigInt(guild.permissions) & BigInt(0x8)) === BigInt(0x8));
        const avatarUrl = `https://cdn.discordapp.com/avatars/${userData.id}/${userData.avatar}.png`;
        
        let guildsHtml = adminGuilds.length === 0 
            ? `<p style="color: #ef4444; font-size: 14px;">Tidak ada server dengan hak akses Administrator.</p>`
            : adminGuilds.map(guild => {
                const iconUrl = guild.icon 
                    ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png`
                    : `https://ui-avatars.com/api/?name=${encodeURIComponent(guild.name)}&background=1e293b&color=fff&size=128&font-size=0.4`;
                return `
                    <div style="background: linear-gradient(#1e293b, #1e293b) padding-box, linear-gradient(135deg, #3b82f6, #a855f7) border-box; border: 1px solid transparent; padding: 15px 20px; border-radius: 12px; margin-bottom: 15px; display: flex; align-items: center; justify-content: space-between;">
                        <div style="display: flex; align-items: center;">
                            <img src="${iconUrl}" style="width: 45px; height: 45px; border-radius: 50%; margin-right: 15px; border: 2px solid rgba(255,255,255,0.1);">
                            <span style="font-weight: 600; color: #f8fafc; font-size: 15px;">${guild.name}</span>
                        </div>
                        <a href="/dashboard/${guild.id}" style="background: #3b82f6; color: white; padding: 8px 16px; text-decoration: none; border-radius: 6px; font-size: 13px; font-weight: 600; transition: background 0.2s;">Kelola</a>
                    </div>
                `;
            }).join('');

        res.send(`
            <!DOCTYPE html>
            <html lang="id">
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <title>IIDB - Pilih Server</title>
                <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;800&display=swap" rel="stylesheet">
                <style>
                    body { background: #0b0f19; font-family: 'Inter', sans-serif; color: #f8fafc; margin: 0; padding: 40px 20px; min-height: 100vh; display: flex; justify-content: center; }
                    .aurora-bg { position: fixed; width: 600px; height: 600px; background: radial-gradient(circle, rgba(6,182,212,0.1) 0%, rgba(168,85,247,0.15) 40%, transparent 70%); top: 0; left: 50%; transform: translateX(-50%); z-index: -1; filter: blur(50px); }
                    .container { background: #111827; max-width: 500px; width: 100%; padding: 40px; border-radius: 16px; border: 1px solid rgba(255,255,255,0.05); box-shadow: 0 20px 40px rgba(0,0,0,0.3); text-align: center; align-self: center; }
                    .profile-img { border-radius: 50%; width: 90px; height: 90px; border: 3px solid transparent; background: linear-gradient(#111827, #111827) padding-box, linear-gradient(135deg, #06b6d4, #a855f7) border-box; padding: 3px; margin-bottom: 15px; }
                    .greeting { font-weight: 800; font-size: 24px; margin: 0 0 5px 0; background: linear-gradient(135deg, #06b6d4, #f8fafc); -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; }
                </style>
            </head>
            <body>
                <div class="aurora-bg"></div>
                <div class="container">
                    <img src="${avatarUrl}" class="profile-img" alt="Avatar">
                    <h2 class="greeting">Selamat datang, ${userData.global_name || userData.username}</h2>
                    <p style="font-size: 14px; color: #94a3b8; margin-bottom: 30px;">Pilih entitas server yang ingin Anda konfigurasikan:</p>
                    <div style="text-align: left;">
                        ${guildsHtml}
                    </div>
                </div>
            </body>
            </html>
        `);
    } catch (error) {
        console.error('Terjadi kesalahan:', error);
        res.send('Terjadi kesalahan internal pada server.');
    }
});

// Route 4: Dashboard Server
app.get('/dashboard/:guildId', async (req, res) => {
    const { guildId } = req.params;
    const guildInBot = client.guilds.cache.get(guildId);

    if (!guildInBot) {
        return res.send(`
            <div style="font-family: sans-serif; text-align: center; margin-top: 50px; background: #36393f; color: #dcddde; padding: 20px; min-height: 100vh;">
                <div style="background: #2f3136; max-width: 500px; margin: 0 auto; padding: 4px 20px 20px 20px; border-radius: 10px; border: 1px solid #ed4245;">
                    <h2 style="color: #ed4245; margin-top: 20px;">Bot Belum Masuk</h2>
                    <p>Bot Anda saat ini belum bergabung ke server ini. Silakan undang bot terlebih dahulu menggunakan tautan OAuth2 yang Anda buat di Developer Portal.</p>
                    <hr style="border: 0; height: 1px; background: #4f545c; margin: 20px 0;">
                    <a href="/login" style="color: #5865F2; text-decoration: none;">← Kembali ke Daftar Server</a>
                </div>
            </div>
        `);
    }

    try {
        let members = guildInBot.members.cache;
        if (members.size < guildInBot.memberCount) {
            try { members = await guildInBot.members.fetch(); } 
            catch (e) { console.warn('⚠️ [IIDB] Rate limit fetch member, menggunakan data cache.'); }
        }

        const humanMembers = members.filter(m => !m.user.bot).map(m => ({
            id: m.id,
            username: m.user.username,
            avatar: m.user.displayAvatarURL({ dynamic: true, size: 64 })
        }));

        const textChannels = guildInBot.channels.cache.filter(c => c.isTextBased()).sort((a, b) => a.rawPosition - b.rawPosition).map(c => ({ id: c.id, name: c.name }));
        const serverRoles = guildInBot.roles.cache.filter(r => r.name !== '@everyone' && !r.managed).map(r => ({ id: r.id, name: r.name }));

        // Baca semua DB secara paralel dan linier
        const [commandsDb, settingsDb, logsDb, pollsDb] = await Promise.all([
            readDB('commands.json'),
            readDB('settings.json'),
            readDB('logs.json'),
            readDB('polls.json')
        ]);

        res.render('panel', {
            serverName: guildInBot.name,
            memberCount: guildInBot.memberCount,
            serverIcon: guildInBot.iconURL({ size: 128 }) || `https://ui-avatars.com/api/?name=${encodeURIComponent(guildInBot.name)}&background=1e293b&color=fff&size=128&font-size=0.4`,
            guildId: guildId,
            members: humanMembers,
            customCommands: commandsDb,
            channels: textChannels,
            welcomeData: settingsDb[guildId] || {},
            roles: serverRoles,
            serverLogs: logsDb[guildId] || [],
            serverPolls: pollsDb[guildId] || {}
        });

    } catch (error) {
        console.error('Gagal mengambil detail server:', error);
        res.send('Gagal memuat data server dari Discord.');
    }   
});

// Route 5: Kirim Pesan Pengumuman
app.post('/api/send-message', async (req, res) => {
    const { guildId, channelId, embedTitle, embedColor, message } = req.body;
    if (!message || message.trim() === '') return res.send(`Pesan tidak boleh kosong. <a href="/dashboard/${guildId}">Kembali</a>`);

    try {
        const guild = client.guilds.cache.get(guildId);
        const targetChannel = guild?.channels.cache.get(channelId);
        if (!targetChannel) return res.send(`Channel tidak ditemukan. <a href="/dashboard/${guildId}">Kembali</a>`);

        const announceEmbed = new EmbedBuilder()
            .setTitle(embedTitle || '📢 Pengumuman')
            .setDescription(message)
            .setColor(embedColor || '#ffffff')
            .setTimestamp()
            .setFooter({ text: 'Disiarkan oleh IIDB Dashboard' });
        
        await targetChannel.send({ embeds: [announceEmbed] });
        await saveLog(req, guildId, 'Kirim Pengumuman', `Target Channel: #${targetChannel.name}`);

        res.send(`
            <!DOCTYPE html>
            <html lang="id">
            <head>
                <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;800&display=swap" rel="stylesheet">
                <style>
                    body { background: #0b0f19; font-family: 'Inter', sans-serif; color: #f8fafc; margin: 0; display: flex; justify-content: center; align-items: center; height: 100vh; overflow: hidden; }
                    .container { background: linear-gradient(#111827, #111827) padding-box, linear-gradient(135deg, #10b981, #3b82f6) border-box; border: 2px solid transparent; padding: 40px; border-radius: 16px; text-align: center; max-width: 400px; box-shadow: 0 20px 40px rgba(0,0,0,0.4); }
                    .btn { background: linear-gradient(135deg, #3b82f6, #a855f7); color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: 600; display: inline-block; margin-top: 20px; }
                </style>
            </head>
            <body>
                <div class="container">
                    <h2 style="color: #10b981; margin-top: 0;">Pesan Terkirim! 🚀</h2>
                    <p style="color: #94a3b8;">Pengumuman telah berhasil disiarkan ke <strong>#${targetChannel.name}</strong>.</p>
                    <a href="/dashboard/${guildId}" class="btn">Kembali ke Dashboard</a>
                </div>
            </body>
            </html>
        `);
    } catch (error) {
        console.error('Gagal mengirim pesan:', error);
        res.send(`Terjadi kesalahan sistem saat mencoba mengirim pesan. <a href="/dashboard/${guildId}">Kembali</a>`);
    }
});

// Route 6: Moderasi Terpadu Dinamis
app.post('/api/moderate', async (req, res) => {
    const { guildId, userId, action, reason, duration } = req.body;

    try {
        const guild = client.guilds.cache.get(guildId);
        const member = await guild?.members.fetch(userId);
        if (!member) return res.send('Member tidak ditemukan di server.');

        const formattedReason = `[IIDB Dashboard] Alasan: ${reason}`;

        switch (action) {
            case 'kick':
                await member.kick(formattedReason);
                break;
            case 'ban':
                await member.ban({ reason: formattedReason });
                break;
            case 'timeout':
                const durationMs = parseInt(duration) * 60 * 1000;
                if (isNaN(durationMs) || durationMs <= 0 || durationMs > 2419200000) {
                    return res.send(`Durasi tidak valid. Maks 40.320 menit (28 hari). <a href="/dashboard/${guildId}">Kembali</a>`);
                }
                await member.timeout(durationMs, formattedReason);
                break;
            case 'untimeout':
                await member.timeout(null, formattedReason);
                break;
            default:
                return res.send('Aksi moderasi tidak valid.');
        }

        await saveLog(req, guildId, `Moderasi (${action.toUpperCase()})`, `Target ID: ${userId} | Alasan: ${reason || 'Tidak ada'}`);
        res.redirect(`/dashboard/${guildId}`);

    } catch (error) {
        res.send(`
            <div style="font-family: sans-serif; text-align: center; margin-top: 50px; color: #dcddde;">
                <h2 style="color: #ed4245;">Gagal Mengeksekusi Aksi</h2>
                <p>Pastikan bot IIDB memiliki hak (Role) yang lebih tinggi posisinya daripada pengguna yang ingin dimoderasi.</p>
                <a href="/dashboard/${guildId}" style="color: #5865F2;">Kembali</a>
            </div>
        `);
    }
});

// Route 7: Menyimpan Custom Command
app.post('/api/add-command', async (req, res) => {
    const { guildId, commandName, commandReply } = req.body;
    const cleanCommand = commandName.toLowerCase().replace(/[^a-z0-9]/g, '');

    try {
        const db = await readDB('commands.json');
        db[cleanCommand] = commandReply;
        await writeDB('commands.json', db);

        const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
        await rest.post(
            Routes.applicationGuildCommands(process.env.CLIENT_ID, guildId),
            { body: { name: cleanCommand, description: 'Perintah otomatis dari IIDB Dashboard' } }
        );

        await saveLog(req, guildId, 'Tambah Command', `Membuat slash command /${cleanCommand}`);
        res.redirect(`/dashboard/${guildId}`);
    } catch (error) {
        console.error('Gagal menambahkan perintah:', error);
        res.send(`Gagal memproses perintah. <a href="/dashboard/${guildId}">Kembali</a>`);
    }
});

// Route 8: Menghapus Custom Command
app.post('/api/delete-command', async (req, res) => {
    const { guildId, commandName } = req.body;
    const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

    try {
        const commands = await rest.get(Routes.applicationGuildCommands(process.env.CLIENT_ID, guildId));
        const commandToDelete = commands.find(cmd => cmd.name === commandName);

        if (commandToDelete) {
            await rest.delete(Routes.applicationGuildCommand(process.env.CLIENT_ID, guildId, commandToDelete.id));
        }

        const db = await readDB('commands.json');
        delete db[commandName];
        await writeDB('commands.json', db);

        await saveLog(req, guildId, 'Hapus Command', `Menghapus slash command /${commandName}`);
        res.redirect(`/dashboard/${guildId}`);
    } catch (error) {
        res.send(`Terjadi kesalahan saat menghapus perintah. <a href="/dashboard/${guildId}">Kembali</a>`);
    }
});

// Route 9: Pengaturan Welcome Message
app.post('/api/save-welcome', async (req, res) => {
    const { guildId, channelId, welcomeMessage } = req.body;

    try {
        const db = await readDB('settings.json');
        if (!db[guildId]) db[guildId] = {};
        
        db[guildId].channelId = channelId;
        db[guildId].message = welcomeMessage;

        await writeDB('settings.json', db);
        await saveLog(req, guildId, 'Konfigurasi Sambutan', `Memperbarui sambutan di channel ID: ${channelId}`);
        
        res.redirect(`/dashboard/${guildId}`);
    } catch (error) {
        res.send('Gagal menyimpan pengaturan.');
    }
});

// Route 10: Menu Auto-Role Interaktif
app.post('/api/send-autorole', async (req, res) => {
    const { guildId, channelId, embedTitle, message, embedColor, role1, label1, role2, label2, role3, label3 } = req.body;

    try {
        const guild = client.guilds.cache.get(guildId);
        const targetChannel = guild?.channels.cache.get(channelId);
        if (!targetChannel) return res.send('Channel tidak ditemukan.');

        const roleEmbed = new EmbedBuilder()
            .setTitle(embedTitle || 'Menu Pengambilan Role')
            .setDescription(message || 'Silakan klik tombol di bawah ini untuk mendapatkan role.')
            .setColor(embedColor || '#ffffff')
            .setFooter({ text: 'IIDB Automated System' });

        const row = new ActionRowBuilder();
        if (role1 && label1) row.addComponents(new ButtonBuilder().setCustomId(`autorole_${role1}`).setLabel(label1).setStyle(ButtonStyle.Primary));
        if (role2 && label2) row.addComponents(new ButtonBuilder().setCustomId(`autorole_${role2}`).setLabel(label2).setStyle(ButtonStyle.Success));
        if (role3 && label3) row.addComponents(new ButtonBuilder().setCustomId(`autorole_${role3}`).setLabel(label3).setStyle(ButtonStyle.Danger));

        if (row.components.length === 0) return res.send(`Minimal atur satu Role dan satu Label. <a href="/dashboard/${guildId}">Kembali</a>`);

        await targetChannel.send({ embeds: [roleEmbed], components: [row] });
        await saveLog(req, guildId, 'Kirim Auto-Role', `Membuat menu role interaktif: "${embedTitle}"`);
        
        res.redirect(`/dashboard/${guildId}`);
    } catch (error) {
        res.send(`Gagal mengirim Auto-Role. <a href="/dashboard/${guildId}">Kembali</a>`);
    }
});

// Route 11: Membuat Polling
app.post('/api/create-poll', async (req, res) => {
    const { guildId, channelId, pollQuestion, option1, option2, option3, option4 } = req.body;

    try {
        const targetChannel = client.guilds.cache.get(guildId)?.channels.cache.get(channelId);
        if (!targetChannel) return res.send('Target channel tidak ditemukan.');

        let optionsArray = [{ label: option1, votes: 0 }, { label: option2, votes: 0 }];
        if (option3?.trim()) optionsArray.push({ label: option3, votes: 0 });
        if (option4?.trim()) optionsArray.push({ label: option4, votes: 0 });

        const embed = generatePollEmbed(pollQuestion, optionsArray, 0, false);
        const row = new ActionRowBuilder();
        optionsArray.forEach((opt, idx) => row.addComponents(new ButtonBuilder().setCustomId(`poll_action_${idx}`).setLabel(`${idx + 1}`).setStyle(ButtonStyle.Secondary)));

        const pollMessage = await targetChannel.send({ embeds: [embed], components: [row] });

        const db = await readDB('polls.json');
        if (!db[guildId]) db[guildId] = {};
        db[guildId][pollMessage.id] = { question: pollQuestion, options: optionsArray, voters: [], channelId: targetChannel.id, status: 'active' };

        await writeDB('polls.json', db);
        await saveLog(req, guildId, 'Buat Polling', `Topik: "${pollQuestion}"`);
        res.redirect(`/dashboard/${guildId}`);
    } catch (error) {
        res.send('Terjadi kendala sistem saat membuat polling.');
    }
});

// Route 12: Menutup Polling
app.post('/api/close-poll', async (req, res) => {
    const { guildId, messageId } = req.body;

    try {
        const db = await readDB('polls.json');
        const poll = db[guildId]?.[messageId];
        if (!poll) return res.redirect(`/dashboard/${guildId}`);

        poll.status = 'closed';
        
        try {
            const channel = client.guilds.cache.get(guildId)?.channels.cache.get(poll.channelId);
            if (channel) {
                const message = await channel.messages.fetch(messageId);
                const closedEmbed = generatePollEmbed(poll.question, poll.options, poll.voters.length, true);
                await message.edit({ embeds: [closedEmbed], components: [] });
            }
        } catch (e) { console.log('Pesan Discord mungkin sudah dihapus manual.'); }

        await writeDB('polls.json', db);
        await saveLog(req, guildId, 'Tutup Polling', `Menutup polling: "${poll.question}"`);
        res.redirect(`/dashboard/${guildId}`);
    } catch (error) {
        res.redirect(`/dashboard/${guildId}`);
    }
});

// Route 13: Menghapus Data Polling
app.post('/api/delete-poll', async (req, res) => {
    const { guildId, messageId } = req.body;

    try {
        const db = await readDB('polls.json');
        const poll = db[guildId]?.[messageId];
        if (!poll) return res.redirect(`/dashboard/${guildId}`);

        try {
            const channel = client.guilds.cache.get(guildId)?.channels.cache.get(poll.channelId);
            if (channel) {
                const message = await channel.messages.fetch(messageId);
                await message.delete();
            }
        } catch (e) { console.log('Pesan Discord tidak ditemukan/terhapus.'); }

        const pollQuestion = poll.question;
        delete db[guildId][messageId];
        
        await writeDB('polls.json', db);
        await saveLog(req, guildId, 'Hapus Polling', `Menghapus polling: "${pollQuestion}"`);
        res.redirect(`/dashboard/${guildId}`);
    } catch (error) {
        res.redirect(`/dashboard/${guildId}`);
    }
});

app.listen(PORT, () => console.log(`[WEB] Server Express berjalan di http://localhost:${PORT}`));


// ==========================================
// 2. INISIALISASI BOT DISCORD
// ==========================================
const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent]
});

client.once('clientReady', async () => {
    console.log(`[IIDB] Bot online dan siap digunakan!`);

    const builtinCommands = [
        new SlashCommandBuilder().setName('kick').setDescription('Keluarkan member').setDefaultMemberPermissions(PermissionFlagsBits.KickMembers).addUserOption(opt => opt.setName('target').setDescription('User').setRequired(true)).addStringOption(opt => opt.setName('alasan').setDescription('Alasan').setRequired(false)),
        new SlashCommandBuilder().setName('ban').setDescription('Ban permanen').setDefaultMemberPermissions(PermissionFlagsBits.BanMembers).addUserOption(opt => opt.setName('target').setDescription('User').setRequired(true)).addStringOption(opt => opt.setName('alasan').setDescription('Alasan').setRequired(false)),
        new SlashCommandBuilder().setName('timeout').setDescription('Bungkam sementara').setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers).addUserOption(opt => opt.setName('target').setDescription('User target').setRequired(true)).addIntegerOption(opt => opt.setName('durasi').setDescription('Menit').setRequired(true).setMinValue(1).setMaxValue(40320)).addStringOption(opt => opt.setName('alasan').setDescription('Alasan').setRequired(false)),
        new SlashCommandBuilder().setName('untimeout').setDescription('Cabut timeout').setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers).addUserOption(opt => opt.setName('target').setDescription('User target').setRequired(true)).addStringOption(opt => opt.setName('alasan').setDescription('Alasan').setRequired(false)),
    ];

    const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
    try {
        await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body: builtinCommands });
        console.log('[IIDB] Built-in Commands teregistrasi!');
    } catch (error) { console.error('Gagal registrasi:', error); }
});

client.on('messageCreate', (message) => {
    if (message.author.bot) return;
    if (message.content === '!ping') return message.reply('Pong! Bot dan backend terhubung 🚀');
});

client.on('interactionCreate', async interaction => {
    if (interaction.isButton() && interaction.customId.startsWith('autorole_')) {
        const roleId = interaction.customId.split('_')[1];
        const role = interaction.guild.roles.cache.get(roleId);
        if (!role) return interaction.reply({ content: 'Role sudah dihapus.', ephemeral: true });

        try {
            if (interaction.member.roles.cache.has(roleId)) {
                await interaction.member.roles.remove(roleId);
                await interaction.reply({ content: `✅ Melepaskan role **${role.name}**.`, ephemeral: true });
            } else {
                await interaction.member.roles.add(roleId);
                await interaction.reply({ content: `✅ Mendapatkan role **${role.name}**!`, ephemeral: true });
            }
        } catch (error) {
            await interaction.reply({ content: '❌ Gagal. Pastikan posisi role bot di atas role yang dipilih.', ephemeral: true });
        }
        return;
    }

    if (interaction.isButton() && interaction.customId.startsWith('poll_action_')) {
        const optionIndex = parseInt(interaction.customId.split('_')[2]);
        const messageId = interaction.message.id;
        const guildId = interaction.guild.id;
        const userId = interaction.user.id;

        const db = await readDB('polls.json');
        const activePoll = db[guildId]?.[messageId];
        
        if (!activePoll) return interaction.reply({ content: '❌ Polling kedaluwarsa.', ephemeral: true });
        if (activePoll.voters.includes(userId)) return interaction.reply({ content: '⚠️ Anda sudah memilih.', ephemeral: true });

        activePoll.voters.push(userId);
        activePoll.options[optionIndex].votes += 1;
        
        await writeDB('polls.json', db);
        const updatedEmbed = generatePollEmbed(activePoll.question, activePoll.options, activePoll.voters.length);
        
        try {
            await interaction.update({ embeds: [updatedEmbed] });
            await saveLog(interaction.user.tag, guildId, 'Hak Suara Masuk', `Message ID: ${messageId}`);
        } catch (e) {}
        return;
    }

    if (!interaction.isChatInputCommand()) return;
    const commandName = interaction.commandName;

    if (['kick', 'ban', 'timeout', 'untimeout'].includes(commandName)) {
        const targetUser = interaction.options.getUser('target');
        const reason = interaction.options.getString('alasan') || 'Tidak ada alasan';
        const formattedReason = `[In-App] Oleh ${interaction.user.tag}: ${reason}`;
        
        try {
            const member = await interaction.guild.members.fetch(targetUser.id);
            if (!member) return interaction.reply({ content: 'Member tidak ditemukan.', ephemeral: true });

            if (commandName === 'kick') {
                await member.kick(formattedReason);
                await saveLog(interaction.user.tag, interaction.guild.id, 'In-App (KICK)', `Target: ${targetUser.tag}`);
                return interaction.reply(`✅ Mengeluarkan **${targetUser.tag}**.`);
            } else if (commandName === 'ban') {
                await member.ban({ reason: formattedReason });
                await saveLog(interaction.user.tag, interaction.guild.id, 'In-App (BAN)', `Target: ${targetUser.tag}`);
                return interaction.reply(`✅ Mem-ban **${targetUser.tag}**.`);
            } else if (commandName === 'timeout') {
                const duration = interaction.options.getInteger('durasi');
                await member.timeout(duration * 60 * 1000, formattedReason);
                await saveLog(interaction.user.tag, interaction.guild.id, 'In-App (TIMEOUT)', `Target: ${targetUser.tag} | ${duration}m`);
                return interaction.reply(`✅ Men-timeout **${targetUser.tag}** (${duration}m).`);
            } else if (commandName === 'untimeout') {
                await member.timeout(null, formattedReason);
                await saveLog(interaction.user.tag, interaction.guild.id, 'In-App (UNTIMEOUT)', `Target: ${targetUser.tag}`);
                return interaction.reply(`✅ Mencabut timeout **${targetUser.tag}**.`);
            }
        } catch (error) {
            return interaction.reply({ content: '❌ Gagal. Cek posisi role bot.', ephemeral: true });
        }
    }

    const db = await readDB('commands.json');
    if (db[commandName]) interaction.reply(db[commandName]);
    else interaction.reply({ content: 'Perintah belum dikonfigurasi.', ephemeral: true });
});

client.on('guildMemberAdd', async (member) => {
    const db = await readDB('settings.json');
    const settings = db[member.guild.id];

    if (settings && settings.channelId && settings.message) {
        const channel = member.guild.channels.cache.get(settings.channelId);
        if (channel) {
            let finalMessage = settings.message.replace(/\[USER\]/g, `<@${member.id}>`).replace(/\[SERVER\]/g, member.guild.name);
            try { await channel.send(finalMessage); } catch (e) {}
        }
    }
});

client.login(process.env.DISCORD_TOKEN);