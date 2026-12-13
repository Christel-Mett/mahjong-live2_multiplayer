// seasonalSchedule.js
// Enthält ausschließlich die Zeitraum-Logik: welche Animation ist wann aktiv.
// Ruft dafür Funktionen aus seasonalAnimations.js auf, kennt aber selbst
// keine Animationsdetails.

// Berechnet den 1. Advent für ein gegebenes Jahr
function getFirstAdvent(year) {
    const dec24 = new Date(year, 11, 24); // 11 = Dezember
    const dayOfWeek = dec24.getDay();
    const daysToSubtract = dayOfWeek + 21;
    return new Date(year, 11, 24 - daysToSubtract);
}

// Berechnet den 3. Advent für ein gegebenes Jahr
function getThirdAdvent(year) {
    const dec24 = new Date(year, 11, 24); // 11 = Dezember
    const dayOfWeek = dec24.getDay();
    const daysToSubtract = dayOfWeek + 7;
    return new Date(year, 11, 24 - daysToSubtract);
}

// Variablen für den Weihnachtszeitraum initialisieren
const currentYear = new Date().getFullYear();
// Vom 1. bis 6. Januar gehört der Schneefall noch zur Saison des Vorjahres
const snowToday = new Date();
const snowYear = (snowToday.getMonth() === 0 && snowToday.getDate() <= 6) ? currentYear - 1 : currentYear;
const firstAdventDate = getFirstAdvent(snowYear);
firstAdventDate.setHours(0, 0, 0, 0); // Gültig ab 00:00:00 Uhr
const thirdAdventDate = getThirdAdvent(currentYear);
thirdAdventDate.setHours(0, 0, 0, 0); // Gültig ab 00:00:00 Uhr
const christmasEnd = new Date(currentYear, 11, 26, 23, 59, 59);
const snowEnd = new Date(snowYear + 1, 0, 6, 23, 59, 59);	

// Variablen für den Herbstlaub-Zeitraum initialisieren
const autumnStart = new Date(currentYear, 8, 21, 0, 0, 0);   // 8 = September, 21.9. ab 00:00:00 Uhr
const autumnEnd = new Date(currentYear, 8, 24, 23, 59, 59);  // 24.9. bis 23:59:59 Uhr

// Berechnet den Ostersonntag für ein gegebenes Jahr (Gaußsche Osterformel,
// gregorianischer Kalender). Gleiche Formel wie in easterEggs.js (Server).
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

// Variablen für den Oster-Zeitraum initialisieren (Karfreitag bis Ostermontag)
// Nur zum Testen: true = Eiersuche unabhängig vom Datum aktiv.
// Auf dem Server muss dafür zusätzlich TEST_MODE in easterEggs.js auf true stehen.
const EASTER_TEST_MODE = false;
const easterSunday = getEasterSunday(currentYear);
const easterStart = EASTER_TEST_MODE
    ? new Date(2000, 0, 1)
    : new Date(currentYear, easterSunday.getMonth(), easterSunday.getDate() - 2, 0, 0, 0);    // Karfreitag ab 00:00:00 Uhr
const easterEnd = EASTER_TEST_MODE
    ? new Date(9999, 11, 31)
    : new Date(currentYear, easterSunday.getMonth(), easterSunday.getDate() + 1, 23, 59, 59); // Ostermontag bis 23:59:59 Uhr


const SEASONAL_EVENTS = [
    {
        name: 'schneefall-weihnachten',
        startDate: firstAdventDate,
        endDate: snowEnd,
        activate: () => window.initSnowfall('user-area'),
        deactivate: () => window.stopSnowfall()
    },
    {
        name: 'schlitten-weihnachten',
        startDate: thirdAdventDate,
        endDate: christmasEnd,
        activate: () => window.startSantaSleighLoop('/shared/bilder/animationen/xmas/santa1.gif'),
        deactivate: () => window.stopSantaSleighLoop()
    },
    {
        name: 'herbstlaub-herbstanfang',
        startDate: autumnStart,
        endDate: autumnEnd,
        activate: () => window.initAutumnLeaves(),
        deactivate: () => window.stopAutumnLeaves()
    },
    {
        name: 'eiersuche-ostern',
        startDate: easterStart,
        endDate: easterEnd,
        // "socket" ist die globale Socket-Verbindung aus lobby.html
        activate: () => window.initEasterEggs(typeof socket !== 'undefined' ? socket : null),
        deactivate: () => window.stopEasterEggs()
    }
    // Spätere Saisons (Ostern, Sommer, ...) kommen als weitere Objekte hier
    // dazu, gleiche Struktur: name, startDate, endDate, activate(), deactivate()
];

function isWithinDateRange(event) {
    const now = new Date();
    return now >= event.startDate && now <= event.endDate;
}

window.initSeasonalAnimations = function() {
    for (const event of SEASONAL_EVENTS) {
        if (isWithinDateRange(event)) {
            console.log("Saisonale Animation aktiv:", event.name);
            event.activate();
        } else {
            event.deactivate();
        }
    }
};