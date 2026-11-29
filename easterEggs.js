// easterEggs.js
// Server-Logik der Oster-Eiersuche in der Lobby.
// Der Server entscheidet allein, wann welches Bild mit welcher Punktzahl
// erscheint. Der Client zeigt nur an und meldet Klicks mit der erhaltenen ID.

const crypto = require('crypto');
const millionChecker = require('./millionChecker');
const lobbyController = require('./lobbyController');

// ============================================================================
// EINSTELLUNGEN - hier in Ruhe feintunen
// ============================================================================
const SPAWN_WINDOW_MS = 60000;     // Zeitfenster (ms), in dem das nächste Bild zu einem zufälligen
                                   // Zeitpunkt erscheint. Beginnt beim Aufruf der Lobby und jedes Mal,
                                   // wenn ein Bild weg ist (angeklickt oder von selbst verschwunden).
const EGG_SIZE_MIN = 30;           // Kleinste Ei-Breite (px)  -> gibt die meisten Punkte
const EGG_SIZE_MAX = 100;          // Größte Ei-Breite (px)    -> gibt die wenigsten Punkte
const HARE_SIZE = 120;             // Breite des Osterhasen (px)
const EGG_IMAGE_COUNT = 5;         // Anzahl der Ei-Bilder (osterei_1.svg ... osterei_5.svg)
const HARE_CHANCE = 1 / 11;        // Wahrscheinlichkeit für den Hasen (Ei: 10/11)
const HARE_POINTS = 100;           // Punkte für den Osterhasen
const EGG_POINT_STEPS = [50, 40, 30, 20, 10]; // Punkte je Größenstufe, von klein nach groß
const DISPLAY_MS_MIN = 2000;       // Kürzeste Anzeigedauer (ms)
const DISPLAY_MS_MAX = 3000;       // Längste Anzeigedauer (ms)
const CLICK_TOLERANCE_MS = 1000;   // Zusätzliche Kulanz für die Verbindung (ms)

// Nur zum Testen: true = Eier erscheinen unabhängig vom Datum.
// Im Client muss dafür zusätzlich EASTER_TEST_MODE in seasonalSchedule.js auf true stehen.
const TEST_MODE = false;
// ============================================================================

// Pro Socket: socketId -> { socket, username, windowTimer, expireTimer, currentSpawnId }
const activeSockets = new Map();
// Ausgegebene, noch nicht eingelöste Bilder: id -> { username, socketId, points, expiresAt }
const pendingSpawns = new Map();
// Spieler, deren Millionen-Gag noch nicht vom Client bestätigt wurde
const pendingMillionGag = new Set();

// Berechnet den Ostersonntag (Gaußsche Osterformel, gregorianischer Kalender).
// Gleiche Formel wie in seasonalSchedule.js (Client).
function getEasterSunday(year) {
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const n = h + l - 7 * m + 114;
    return new Date(year, Math.floor(n / 31) - 1, (n % 31) + 1);
}

// Karfreitag 00:00:00 bis Ostermontag 23:59:59 (Serverzeit)
function isEasterPeriod(now = new Date()) {
    if (TEST_MODE) return true;
    const easter = getEasterSunday(now.getFullYear());
    const start = new Date(easter.getFullYear(), easter.getMonth(), easter.getDate() - 2, 0, 0, 0, 0);
    const end = new Date(easter.getFullYear(), easter.getMonth(), easter.getDate() + 1, 23, 59, 59, 999);
    return now >= start && now <= end;
}

function randomInt(min, max) {
    return min + Math.floor(Math.random() * (max - min + 1));
}

// Größenbereich in so viele gleich breite Stufen teilen, wie es Punktwerte gibt.
// Je kleiner das Ei, desto mehr Punkte.
function getEggPoints(size) {
    const steps = EGG_POINT_STEPS.length;
    const stepWidth = (EGG_SIZE_MAX - EGG_SIZE_MIN) / steps;
    const step = stepWidth > 0 ? Math.min(steps - 1, Math.floor((size - EGG_SIZE_MIN) / stepWidth)) : 0;
    return EGG_POINT_STEPS[step];
}

// Startet ein neues Zeitfenster: Das nächste Bild erscheint zu einem zufälligen
// Zeitpunkt innerhalb von SPAWN_WINDOW_MS (auch sofort, kein Mindestabstand).
function planWindow(socketId) {
    const state = activeSockets.get(socketId);
    if (!state) return;
    clearTimeout(state.windowTimer);
    clearTimeout(state.expireTimer);
    state.currentSpawnId = null;
    const delay = Math.floor(Math.random() * SPAWN_WINDOW_MS);
    state.windowTimer = setTimeout(() => spawnForSocket(socketId), delay);
}

function spawnForSocket(socketId) {
    const state = activeSockets.get(socketId);
    if (!state) return;
    const socket = state.socket;

    if (!socket.connected) {
        module.exports.stopForSocket(socketId);
        return;
    }
    // Nicht (mehr) in der Lobby oder außerhalb des Zeitraums: kein Bild,
    // im nächsten Fenster wird erneut geprüft
    if (!socket.rooms.has('lobby') || !isEasterPeriod()) {
        planWindow(socketId);
        return;
    }

    const isHare = Math.random() < HARE_CHANCE;
    const size = isHare ? HARE_SIZE : randomInt(EGG_SIZE_MIN, EGG_SIZE_MAX);
    const points = isHare ? HARE_POINTS : getEggPoints(size);
    const displayMs = randomInt(DISPLAY_MS_MIN, DISPLAY_MS_MAX);
    const id = crypto.randomUUID();

    pendingSpawns.set(id, {
        username: state.username,
        socketId: socketId,
        points: points,
        expiresAt: Date.now() + displayMs
    });
    // Nach Ablauf (inkl. Toleranz) automatisch verwerfen
    setTimeout(() => pendingSpawns.delete(id), displayMs + CLICK_TOLERANCE_MS + 1000);

    // Bild verschwindet von selbst -> neues Fenster beginnt
    state.currentSpawnId = id;
    state.expireTimer = setTimeout(() => planWindow(socketId), displayMs);

    socket.emit('easter_spawn', {
        id: id,
        type: isHare ? 'hare' : 'egg',
        image: isHare ? null : randomInt(1, EGG_IMAGE_COUNT),
        size: size,
        displayMs: displayMs
    });
}

module.exports = {
    // Client meldet: Oster-Animation ist bereit (Event 'easter_ready')
    handleReady: (socket) => {
        const username = socket.request.session && socket.request.session.username;
        if (!username) return;

        // Noch nicht bestätigter Millionen-Gag (z. B. nach Verbindungsabbruch) nachliefern
        if (pendingMillionGag.has(username)) {
            socket.emit('easter_million');
        }

        if (!isEasterPeriod()) return;

        module.exports.stopForSocket(socket.id);
        activeSockets.set(socket.id, { socket, username, windowTimer: null, expireTimer: null, currentSpawnId: null });
        // Erstes Bild zufällig innerhalb des ersten Fensters nach Aufruf der Lobby
        planWindow(socket.id);
    },

    // Klick auf ein Bild (Event 'easter_click'), Antwort per Acknowledgement
    handleClick: (io, socket, data, ack) => {
        const reply = (typeof ack === 'function') ? ack : () => {};
        const username = socket.request.session && socket.request.session.username;
        if (!username || !data || typeof data.id !== 'string') return reply({ ok: false });

        const entry = pendingSpawns.get(data.id);
        if (!entry || entry.username !== username || Date.now() > entry.expiresAt + CLICK_TOLERANCE_MS) {
            return reply({ ok: false });
        }
        // Sofort entwerten, damit ein zweiter Klick ins Leere läuft
        pendingSpawns.delete(data.id);

        // Angeklicktes Bild ist weg -> neues Fenster beginnt (nur wenn es das aktuelle Bild war)
        const state = activeSockets.get(entry.socketId);
        if (state && state.currentSpawnId === data.id) {
            planWindow(entry.socketId);
        }

        millionChecker.saveGameResult(username, entry.points, (err, result) => {
            if (err) {
                console.error('Fehler bei der Oster-Punktegutschrift:', err);
                return reply({ ok: false });
            }
            const millionCracked = !!(result && result.millionCracked);
            if (millionCracked) {
                pendingMillionGag.add(username);
            }
            reply({ ok: true, points: entry.points, millionCracked: millionCracked });

            // Platz in der Lobby-Userliste aktualisieren
            lobbyController.broadcastUserList(io);
        });
    },

    // Client bestätigt, dass der Millionen-Gag angezeigt wurde (Event 'easter_million_ack')
    handleMillionAck: (socket) => {
        const username = socket.request.session && socket.request.session.username;
        if (username) pendingMillionGag.delete(username);
    },

    // Timer eines Sockets stoppen (bei disconnect oder erneutem 'easter_ready')
    stopForSocket: (socketId) => {
        const state = activeSockets.get(socketId);
        if (!state) return;
        clearTimeout(state.windowTimer);
        clearTimeout(state.expireTimer);
        activeSockets.delete(socketId);
    }
};
