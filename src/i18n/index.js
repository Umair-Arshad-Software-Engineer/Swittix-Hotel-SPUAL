// Turns the server's English messages into another language just before they are shown or sent.
// Notifications are stored in English, so each person reads them in their own language.
const el = require('./el');

const LANGUAGES = ['en', 'el'];
const DAYS = { Mon: 'Δευ', Tue: 'Τρί', Wed: 'Τετ', Thu: 'Πέμ', Fri: 'Παρ', Sat: 'Σάβ', Sun: 'Κυρ' };
const MONTHS = { Jan: 'Ιαν', Feb: 'Φεβ', Mar: 'Μαρ', Apr: 'Απρ', May: 'Μαΐ', Jun: 'Ιουν', Jul: 'Ιουλ', Aug: 'Αυγ', Sep: 'Σεπ', Oct: 'Οκτ', Nov: 'Νοε', Dec: 'Δεκ' };
const LEAVES = { 'Annual leave': 'Κανονική άδεια', 'Casual leave': 'Έκτακτη άδεια', 'Sick leave': 'Αναρρωτική άδεια', 'Unpaid leave': 'Άδεια άνευ αποδοχών', 'Short leave': 'Ολιγόωρη άδεια' };
const STATUS = { pending: 'σε αναμονή', approved: 'εγκεκριμένο', rejected: 'απορριφθέν', cancelled: 'ακυρωμένο' };

// showDate() writes September as "Sept"
const DATE = '(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \\d{1,2} [A-Z][a-z]{2,3}';
const TIME = '\\d{1,2}:\\d{2} [AP]M';
const SHIFT = `${DATE}, ${TIME} to ${TIME}`;
const KINDS = {
  date: DATE,
  time: TIME,
  shift: SHIFT,
  leave: `(?:Annual|Casual|Sick|Unpaid|Short) leave, (?:${SHIFT}|${DATE}(?: to ${DATE})?)`,
  month: '[A-Z][a-z]{2} 20\\d{2}',
  money: '€\\d+\\.\\d{2}',
  num: '\\d+(?:\\.\\d+)?',
  status: 'pending|approved|rejected|cancelled',
  text: '[\\s\\S]+?',
};

const time24 = (text) => {
  const [, h, m, half] = text.match(/^(\d{1,2}):(\d{2}) ([AP])M$/);
  return `${String((Number(h) % 12) + (half === 'P' ? 12 : 0)).padStart(2, '0')}:${m}`;
};
/** Dates, times and kinds of leave inside a recognised part */
const localize = (text) => text
  .replace(/^(Annual|Casual|Sick|Unpaid|Short) leave/, (name) => LEAVES[name])
  .replace(new RegExp(DATE, 'g'), (d) => { const [day, n, month] = d.split(' '); return `${DAYS[day]} ${n} ${MONTHS[month.slice(0, 3)]}`; })
  .replace(/^([A-Z][a-z]{2}) (20\d{2})$/, (_, month, year) => `${MONTHS[month]} ${year}`)
  .replace(/^€(\d+)\.(\d{2})$/, '$1,$2 €')
  .replace(new RegExp(TIME, 'g'), time24)
  .replace(/ to /g, ' έως ');

const escape = (text) => text.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
const compile = (dictionary) => {
  const exact = new Map(); const patterns = [];
  for (const [english, translated] of Object.entries(dictionary)) {
    if (!english.includes('{')) { exact.set(english, translated); continue; }
    const kinds = [];
    const source = escape(english).replace(/\{(\w+)\}/g, (_, kind) => { kinds.push(kind); return `(${KINDS[kind]})`; });
    patterns.push({ regex: new RegExp(`^${source}$`), kinds, translated });
  }
  // The most exact wording first: text can be anything, so patterns with it come last
  const loose = (p) => p.kinds.filter((k) => k === 'text').length;
  patterns.sort((a, b) => loose(a) - loose(b) || b.regex.source.length - a.regex.source.length);
  return { exact, patterns };
};
const greek = compile(el);

/** `message` in `language`. Anything unknown, such as a task's own title, stays as it is. */
function translate(message, language) {
  if (language !== 'el' || typeof message !== 'string') return message;
  if (greek.exact.has(message)) return greek.exact.get(message);
  for (const { regex, kinds, translated } of greek.patterns) {
    const found = message.match(regex);
    if (!found) continue;
    // Each {kind} takes the next value of that kind
    const values = kinds.map((kind, i) => ({ kind, value: kind === 'text' || kind === 'num' ? found[i + 1] : kind === 'status' ? STATUS[found[i + 1]] : localize(found[i + 1]) }));
    return translated.replace(/\{(\w+)\}/g, (_, kind) => values.splice(values.findIndex((v) => v.kind === kind), 1)[0].value);
  }
  // "title: enter a title" names a field of the app's code, so only the reason is shown
  const field = message.match(/^[\w.]+: (.+)$/);
  if (field && translate(field[1], language) !== field[1]) {
    const reason = translate(field[1], language);
    return `${reason[0].toUpperCase()}${reason.slice(1)}.`;
  }
  return message;
}

/** The app sends its language with every request */
const languageOf = (req) => (/^el\b/i.test(req.headers['accept-language'] || '') ? 'el' : 'en');

/** Answers in the language of the app that asked */
function answerInLanguage(req, res, next) {
  req.language = languageOf(req);
  if (req.language !== 'en') {
    const json = res.json.bind(res);
    res.json = (body) => json(typeof body?.message === 'string' ? { ...body, message: translate(body.message, req.language) } : body);
  }
  next();
}

module.exports = { LANGUAGES, translate, answerInLanguage };
