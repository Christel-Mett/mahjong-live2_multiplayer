const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const dotenv = require('dotenv');
const nodemailer = require('nodemailer'); 
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const cookieParser = require('cookie-parser');
const { createChallenge } = require('altcha-lib');
const i18next = require('i18next');
const i18nextFsBackend = require('i18next-fs-backend');

// Eigene Module laden
const dbInterface = require('./dbInterface');
const userManager = require('./userManager');
const authController = require('./authController');
const lobbyController = require('./lobbyController');
const authMiddleware = require('./auth');
const matchmaking = require('./matchmakingCore');
const gameController = require('./gameController');
const { verifyCaptcha } = require('./captcha');
const easterEggs = require('./easterEggs');

dotenv.config();

i18next
    .use(i18nextFsBackend)
    .init({

        preload: ['de', 'en', 'da', 'fr', 'nl', 'cn', 'sv', 'es'],

        fallbackLng: 'de',
        backend: {
            loadPath: __dirname + '/language/{{lng}}/translation.json'
        }
    }, (err) => {
        if (err) console.error('i18next Server-Init-Fehler:', err);
        else console.log('i18next (Server) initialisiert.');
    });
const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Nodemailer Konfiguration
const transporter = nodemailer.createTransport({
    host: process.env.MAIL_HOST,
    //port: process.env.MAIL_PORT,
    port: parseInt(process.env.MAIL_PORT, 10),
    secure: true, 
    auth: {
        user: process.env.MAIL_USER,
        pass: process.env.MAIL_PASS
    },
tls: {
        rejectUnauthorized: false,
        minVersion: 'TLSv1.2',
        maxVersion: 'TLSv1.2',
        ciphers: 'HIGH:3DES:!aNULL'
    }    
});

app.use(express.json());
app.set('trust proxy', 1);
app.use(cookieParser());

app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            ...helmet.contentSecurityPolicy.getDefaultDirectives(),
            "script-src": [
                "'self'", 
                "'unsafe-inline'", 
                "'unsafe-eval'", 
                "https://cdnjs.cloudflare.com",
                "https://cdn.jsdelivr.net" 
            ],
            "script-src-attr": ["'unsafe-inline'"],
            "connect-src": ["'self'", "wss:", "ws:", "https:", "http:"],
            "img-src": ["'self'", "data:", "https:", "blob:"], 
            "style-src": ["'self'", "'unsafe-inline'"],
            "worker-src": ["'self'", "blob:"] 
        },
    },
    hsts: {
        maxAge: 31536000,
        includeSubDomains: true,
        preload: true
    },
    referrerPolicy: { 
        policy: "strict-origin-when-cross-origin" 
    },
    permissionsPolicy: {
        features: {
            camera: ["'none'"],
            microphone: ["'none'"],
            geolocation: ["'none'"],
            "interest-cohort": ["'none'"]
        },
    }
}));

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 Minuten
    max: 20, // max. 20 Versuche pro IP
    message: { success: false, message: 'Zu viele Anfragen. Bitte warte 15 Minuten.' }
});
const pageLimiter = rateLimit({
    windowMs: 1 * 60 * 1000, // 1 Minute
    max: 60, // max. 60 Seitenaufrufe pro IP
    message: { success: false, message: 'Zu viele Anfragen. Bitte kurz warten.' }
});
app.use('/set-session', loginLimiter);

// MySQL Store Konfiguration
const sessionStore = new MySQLStore({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    port: process.env.DB_PORT || 3306,
    clearExpired: true,
    checkExpirationInterval: 900000 // Alle 15 Min. abgelaufene Sessions löschen
});

const sessionMiddleware = session({
    key: 'mahjong_session',
    store: sessionStore,
    secret: process.env.SESSION_SECRET || 'mahjong_secret',
    resave: false,
    saveUninitialized: false,
    cookie: { 
        secure: true, // Nginx als Proxy, trust proxy ist gesetzt
        maxAge: 1000 * 60 * 60 * 24 // 1 Tag gültig
    }
});

app.use(sessionMiddleware);

app.use((req, res, next) => {
    if (!req.session.initialized) {
        req.session.initialized = true;
    }
    next();
});

io.engine.use(sessionMiddleware);

app.get('/csrf-token', (req, res) => {
    const token = crypto.randomBytes(32).toString('hex');
    req.session.csrfToken = token;
    res.json({ token });
});

// --- ADMIN: Aktive User ---
app.get('/admin/users', (req, res) => {
    const adminToken = req.headers['x-admin-token'];
    if (!adminToken || adminToken !== process.env.ADMIN_TOKEN) {
        return res.status(401).json({ success: false, message: 'Nicht autorisiert.' });
    }
    const users = userManager.getAllForDisplay();
    res.json({
        success: true,
        count: users.length,
        timestamp: new Date().toISOString(),
        users: users
    });
});

function csrfProtection(req, res, next) {
    const token = req.headers['x-csrf-token'];
    if (!token || token !== req.session.csrfToken) {
        return res.status(403).json({ success: false, message: 'CSRF-Token ungültig.' });
    }
    next();
}

// --- HTTP ROUTEN ---
app.get('/', pageLimiter, (req, res) => res.sendFile(__dirname + '/index.html'));
app.get('/index.html', pageLimiter, (req, res) => res.redirect(301, '/'));
//app.get('/index.html', pageLimiter, (req, res) => res.sendFile(__dirname + '/index.html'));
app.get('/verify', pageLimiter, authController.handleVerify);
app.get('/reset-password', pageLimiter, (req, res) => res.sendFile(__dirname + '/reset-password.html'));
app.get('/logout', pageLimiter, (req, res) => {
    req.session.destroy(() => {
        res.redirect('/');
    });
});

app.get('/altcha-challenge', pageLimiter, async (req, res) => {
    const challenge = await createChallenge({
        hmacKey: process.env.CAPTCHA_SECRET,
        maxNumber: 50000
    });
    res.json(challenge);
});


app.post('/set-session', csrfProtection, (req, res) => {
    if (!req.session.username) {
        return res.status(401).json({ success: false });
    }
    req.session.save((err) => {
        if (err) return res.status(500).json({ success: false });
        res.json({ success: true });
    });
});

app.get('/lobby', pageLimiter, authMiddleware, (req, res) => res.sendFile(__dirname + '/lobby.html'));
app.get('/lobby.html', pageLimiter, authMiddleware, (req, res) => res.sendFile(__dirname + '/lobby.html'));
app.get('/multi/', pageLimiter, authMiddleware, (req, res) => res.sendFile(__dirname + '/multi/index.html'));
app.get('/multi/index.html', pageLimiter, authMiddleware, (req, res) => res.sendFile(__dirname + '/multi/index.html'));
app.get('/auswahl/lobby-auswahl.html', pageLimiter, authMiddleware, (req, res) => res.sendFile(__dirname + '/auswahl/lobby-auswahl.html'));
app.get('/auswahl/index.html', pageLimiter, authMiddleware, (req, res) => res.sendFile(__dirname + '/auswahl/index.html'));
app.get('/auswahl/', pageLimiter, authMiddleware, (req, res) => res.sendFile(__dirname + '/auswahl/index.html'));

function sendLocalizedPage(basename) {
    return (req, res) => {
        const lang = req.cookies.lang || 'de';
        res.sendFile(`${__dirname}/language/${lang}/${basename}.html`, (err) => {
            if (err) {
                res.sendFile(`${__dirname}/language/de/${basename}.html`);
            }
        });
    };
}

app.get('/impressum.html', pageLimiter, sendLocalizedPage('impressum'));
app.get('/datenschutz.html', pageLimiter, sendLocalizedPage('datenschutz'));
app.get('/nutzung.html', pageLimiter, sendLocalizedPage('nutzung'));
app.get('/anleitung.html', pageLimiter, sendLocalizedPage('anleitung'));
app.get('/news.html', pageLimiter, sendLocalizedPage('news'));

app.get('/google2a21e9ee42e18ac7.html', pageLimiter, (req, res) => res.sendFile(__dirname + '/google2a21e9ee42e18ac7.html'));
app.get('/sitemap.xml', pageLimiter, (req, res) => res.sendFile(__dirname + '/sitemap.xml'));
app.use('/auswahl', express.static(__dirname + '/auswahl'));
app.use('/multi', express.static(__dirname + '/multi'));
app.use('/single', express.static(__dirname + '/single'));
app.use('/shared', express.static(__dirname + '/shared'));
app.use('/i18n.js', express.static(__dirname + '/i18n.js'));
app.use('/language', express.static(__dirname + '/language'));
app.use('/style.css', express.static(__dirname + '/style.css'));
app.use('/chat-module.js', express.static(__dirname + '/chat-module.js'));
app.use('/seasonalAnimations.js', express.static(__dirname + '/seasonalAnimations.js'));
app.use('/seasonalSchedule.js', express.static(__dirname + '/seasonalSchedule.js'));
app.get('/survey', pageLimiter, authMiddleware, (req, res) => res.sendFile(__dirname + '/survey.html'));

// --- SOCKET EVENTS ---
io.on('connection', (socket) => {
	 broadcastLayoutStats();
    const session = socket.request.session;
    const cookies = socket.handshake.headers.cookie || '';
    const match = cookies.match(/lang=([^;]+)/);
    socket.lang = match ? match[1] : 'de';

    socket.on('register_attempt', async (data) => {
	    const ok = await verifyCaptcha(data.captchaPayload);
	    if (!ok) return socket.emit('register_response', { success: false, message: 'Captcha-Prüfung fehlgeschlagen.' });
	    authController.handleRegister(socket, data, transporter);
	});
    socket.on('login_attempt', (data) => authController.handleLogin(socket, data, session));

    socket.on('forgot_password_attempt', (email) => authController.handleForgotPassword(socket, email, transporter));
    socket.on('reset_password_final', (data) => authController.handleResetFinal(socket, data));

    socket.on('join_lobby', () => {
        if (session.username) {
            lobbyController.handleLobbyJoin(socket, session.username);
        }
    });

    socket.on('send_chat_message', (text) => {
        lobbyController.handleChatMessage(io, socket, text);
    });
    
    socket.on('lobby_activity', () => {
        lobbyController.handleLobbyActivity(io, socket);
    });

    // Oster-Eiersuche in der Lobby
    socket.on('easter_ready', () => easterEggs.handleReady(socket));
    socket.on('easter_click', (data, ack) => easterEggs.handleClick(io, socket, data, ack));
    socket.on('easter_million_ack', () => easterEggs.handleMillionAck(socket));
    
    socket.on('send_room_chat_message', (text) => {
    const username = userManager.getUsernameBySocketId(socket.id);
    if (!username) return;

    // Spielraum des Sockets ermitteln
    const gameRoom = [...socket.rooms].find(r => r.startsWith('room_'));
    if (!gameRoom) return;

    const time = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    const messageData = { user: username, text: text, time: time };

    // Nachricht nur an den Spielraum senden
    io.to(gameRoom).emit('receive_room_chat_message', messageData);
});

    socket.on('get_leaderboard', () => {
        lobbyController.handleGetLeaderboard(socket);
    });
    
    socket.on('update_klarname', (klarname) => {
        const username = session.username;
        if (!username) return;

        dbInterface.updateKlarname(username, klarname, (err) => {
            if (err) {
                console.error('Fehler beim Speichern des Klarnamens:', err);
                return socket.emit('klarname_response', { success: false });
            }
            const gespeicherterWert = klarname && klarname.trim() !== '' ? klarname.trim() : null;
            socket.emit('klarname_response', { success: true, klarname: gespeicherterWert });
            // Userliste neu an alle senden, damit der neue Klarname sofort im Tooltip verfügbar ist
            lobbyController.broadcastUserList(io);
        });
    });
    
	socket.on('re-identify', (username) => {
	    if (!username) return;
	    
	    const currentUser = userManager.getUser(username);
	    if (currentUser && currentUser.location === 'ingame') {
	        userManager.addUser(username, socket.id, 'ingame');
	        lobbyController.broadcastUserList(socket.server);
	    } else {
	        lobbyController.handleLobbyJoin(socket, username);
	    }
	});
	
	socket.on('reconnect_user', (data) => {
    const username = data.username;
    if (!username) return;

    dbInterface.getUsersByNames([username], (err, results) => {
        if (err || !results || results.length === 0) return;

        const userData = results[0];
        userManager.addUser(username, socket.id, 'lobby');

        socket.emit('login_response', {
            success: true,
            username: userData.username,
            points: userData.mp_points,
            rang: userData.rang
        });

        lobbyController.broadcastUserList(io);
    });
});
	 
	socket.on('join_queue', () => {
	    const username = session.username;
	    if (!username) return;
	    dbInterface.getUsersByNames([username], (err, results) => {
	        if (err || !results || results.length === 0) return;
	        
	        const userData = results[0];
	        matchmaking.addToWaitingQueue({ 
	            socket, 
	            name: username, 
	            rank: userData.rang, 
	            points: userData.mp_points 
	        });
	        userManager.updateLocation(username, 'searching');
	        lobbyController.broadcastUserList(io);
	        console.log(`${username} wartet auf Gegner.`);
	            
	        
	    });
	});
	socket.on('join_layout_queue', ({layoutId}) => {
	    const username = session.username;
	    if (!username) return;
	    dbInterface.getUsersByNames([username], (err, results) => {
	        if (err || !results || results.length === 0) return;
	        
	        const userData = results[0];
	        matchmaking.addToLayoutQueue({ 
	            socket, 
	            name: username, 
	            rank: userData.rang, 
	            points: userData.mp_points, 
	            layoutId 
	        });
	        userManager.updateLocation(username, 'searching');
	        lobbyController.broadcastUserList(io);
	        broadcastLayoutUserList(layoutId);
	        console.log(`${username} wartet auf Layoutgegner: ${layoutId}.`);
	    });
	});
	
	socket.on('cancel_queue', () => {
	    matchmaking.removeFromQueues(socket.id);
	    userManager.updateLocation(session.username, 'lobby');
	    lobbyController.broadcastUserList(io);
	    console.log(`${session.username} hat die Gegnersuche abgebrochen.`);
	});
	socket.on('cancel_layout_queue', () => {
	    matchmaking.removeFromQueues(socket.id);
	    userManager.updateLocation(session.username, 'lobby');
	    lobbyController.broadcastUserList(io);
	    broadcastLayoutStats();
	    console.log(`${session.username} hat die Layoutgegnersuche abgebrochen.`);
	});
    
    socket.on('join_layout_room', (layoutId) => {
    socket.join(`layout_${layoutId}`);
    broadcastLayoutUserList(layoutId);
    broadcastLayoutStats();
	});
	
	socket.on('leave_layout_room', (layoutId) => {
	    socket.leave(`layout_${layoutId}`);
	    broadcastLayoutUserList(layoutId);
	    broadcastLayoutStats();
	});

    socket.on('joinRoom', (data) => {
        gameController.handleJoinRoom(socket, data);
        lobbyController.broadcastUserList(io); // Aktualisiert die Lobby-Anzeige bei Spielstart
    });

    socket.on('playerMove', (data) => gameController.handlePlayerMove(socket, data));

    socket.on('gameFinished', (data) => {
        gameController.handleGameFinished(io, socket, data);
        lobbyController.broadcastUserList(io); // Aktualisiert die Lobby-Anzeige bei Spielende
    });
    
    socket.on('leave_room', (data) => {
	    if (data.room && data.name) {
	        io.to(data.room).emit('room_system_message', `${data.name} hat den Raum verlassen.`);
	        console.log(`${data.name} hat den Spielraum verlassen und ist in die Lobby zurückgegangen.`);
	    }
	});

    socket.on('disconnect', (reason) => {
    	  matchmaking.removeFromQueues(socket.id);
        easterEggs.stopForSocket(socket.id);
        const username = userManager.getUsernameBySocketId(socket.id);
        console.log(`[disconnect] ${username || 'unbekannt'} (${socket.id}): ${reason}`);
        if (username) {
        gameController.cleanupPlayerGame(io, socket.id);
        gameController.handleGracePeriodLeave(socket.id);
            setTimeout(() => {
                const currentUser = userManager.getUser(username);
                if (currentUser && currentUser.socketId === socket.id) {
                    userManager.removeUser(username);
                    lobbyController.broadcastUserList(io);
                    console.log(`${username} wurde abgemeldet.`);
                }
            }, 5000);
        }
        broadcastLayoutStats();
    });
    require('./survey').handleSocket(socket);
});

const alleLayouts = [
    'arrow', 'balance', 'bug', 'chip', 'eagle', 'enterprise', 'flowers', 'future', 'garden', 'glade',
    'helios', 'inner_circle', 'km', 'mesh', 'rocket', 'the_door', 'time_tunnel'
];

// Merkt sich pro User den Layoutraum, aus dem er ins Spiel gegangen ist (für die Anzeige "im Spiel" im Raum-Overlay)
const ingameLayoutRoom = {};

function broadcastLayoutStats() {
    const stats = {};
    alleLayouts.forEach(layoutId => {
        const roomName = `layout_${layoutId}`;
        const room = io.sockets.adapter.rooms.get(roomName);
        stats[layoutId] = room ? room.size : 0;
    });
    io.emit('layout_stats_update', stats);
}

function broadcastLayoutUserList(layoutId) {
    const roomName = `layout_${layoutId}`;
    const room = io.sockets.adapter.rooms.get(roomName);

    // Spieler, die gerade im Raum sind
    const usernames = room
        ? Array.from(room)
            .map(id => userManager.getUsernameBySocketId(id))
            .filter(name => !!name)
        : [];

    // Spieler, die aus diesem Raum ins Spiel gegangen sind und noch spielen
    Object.keys(ingameLayoutRoom).forEach(name => {
        const u = userManager.getUser(name);
        if (!u || u.location !== 'ingame') {
            // Spiel beendet oder User nicht mehr da -> Merkeintrag entfernen
            delete ingameLayoutRoom[name];
        } else if (ingameLayoutRoom[name] === layoutId && !usernames.includes(name)) {
            usernames.push(name);
        }
    });

    if (usernames.length === 0) {
        io.to(roomName).emit('update_layout_userlist', []);
        return;
    }

    dbInterface.getUsersByNames(usernames, (err, results) => {
        if (err) return;
        const displayData = results.map(r => {
            const u = userManager.getUser(r.username);
            const location = u ? u.location : null;
            return {
                ...r,
                ingame: location === 'ingame',
                searching: location === 'searching',
                absent: location === 'absent'
            };
        });
        io.to(roomName).emit('update_layout_userlist', displayData);
    });
}

// Bei jeder Änderung der Hauptlobby-Liste auch alle Raumlisten neu senden
const originalBroadcastUserList = lobbyController.broadcastUserList;
lobbyController.broadcastUserList = (ioArg) => {
    originalBroadcastUserList(ioArg);
    alleLayouts.forEach(id => broadcastLayoutUserList(id));
};

function startMultiplayerGame(p1, p2, layout) {
    const roomId = `room_${p1.socket.id}_${p2.socket.id}`;
    const seed = Math.floor(Math.random() * 1000000);
    const startTime = Date.now() + 2000;

    p1.socket.join(roomId);
    p2.socket.join(roomId);
    p1.socket.leave('lobby'); // ← neu
	 p2.socket.leave('lobby'); // ← neu

    p1.socket.emit('match_found', {
        room: roomId,
        layout: layout,
        seed: seed,
        opponent: p2.name,
        startTime: startTime
    });

    p2.socket.emit('match_found', {
        room: roomId,
        layout: layout,
        seed: seed,
        opponent: p1.name,
        startTime: startTime
    });

    userManager.updateLocation(p1.name, 'ingame');
    userManager.updateLocation(p2.name, 'ingame');
    [p1, p2].forEach(p => { if (p.layoutId) ingameLayoutRoom[p.name] = p.layoutId; });
    console.log(`Match gefunden: ${p1.name} vs ${p2.name} auf Layoutspiel: ${layout}.`);

    
    // Manuelles Update der Userliste für alle, da sich der Status geändert hat
    lobbyController.broadcastUserList(io);
    new Set([p1.layoutId, p2.layoutId].filter(Boolean)).forEach(id => broadcastLayoutUserList(id));
}

setInterval(() => {
    const pair = matchmaking.findMatchInWaitingQueue();
    if (pair) startMultiplayerGame(pair[0], pair[1], matchmaking.getRandomLayout());
}, 2000);

setInterval(() => {
    const pair = matchmaking.findMatchInLayoutQueue();
    if (pair) {
        startMultiplayerGame(pair[0], pair[1], pair[0].layoutId || matchmaking.getRandomLayout());
        return;
    }
    const crossPair = matchmaking.findCrossQueueMatch();
    if (crossPair) {
        startMultiplayerGame(crossPair[0], crossPair[1], crossPair[0].layoutId || matchmaking.getRandomLayout());
    }
}, 2000);

// Einmaliger Aufruf beim Start
dbInterface.getMaxRang((err, results) => {
    if (!err && results && results.length > 0) {
        matchmaking.setGlobalMaxRang(results[0].max_rang);
    }
});

// Danach jede Minute wiederholen
setInterval(() => {
    dbInterface.getMaxRang((err, results) => {
        if (!err && results && results.length > 0) {
            matchmaking.setGlobalMaxRang(results[0].max_rang);
        }
    });
}, 60000);

const PORT = process.env.PORT || 3020;
server.listen(PORT, () => console.log(`Server läuft auf Port ${PORT}`));
