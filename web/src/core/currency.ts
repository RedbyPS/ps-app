// Money in plain words: "50 lari", "£20 lari", "1.5k usd gel" (a currency converter at the Mac's search bar, 24 Dec 2026).
//
// Pure: no clock, no network, no DOM, nothing kept. The caller passes the text, the table of rates, the person's currencies and
// what they picked last, and gets an answer or null. Null means "this is no money": the caller must then forget the text at once.
// Nothing in here logs, stores or passes on what was typed, and no caller may.
//
//   readMoney(text, table, mine, last?) -> Money | null
//
//   text   what stands in the search field, as typed, also half typed ("50 lar").
//   table  the rates that are on the device (RateTable): lari for one unit of each currency, and who says so, from when.
//   mine   the person's own currencies in their order, for example ["USD", "GBP", "EUR", "GEL"].
//   last   for a word that several countries share, the currency the person chose last: { dollar: "CAD" }.
//
//   amount, from   what was typed. "50 tetri" is 0.5 GEL.
//   to             the currency that was asked for, if one was.
//   results        first the one asked for, then the person's own, never the typed one. Each with the value, not rounded.
//   word           set when the typed word is shared ("dollar", "pound"): the key for `last`.
//   second         the other reading, if there is one: another currency for the same word, or the other meaning of "1,250".
//
// What it answers, in plain words (tests/currency.test.ts holds the full lists):
// - An amount AND a currency, in any order, with or without spaces, "to" or "in". Every word must be understood, or it stays silent.
// - The one case without an amount: two different currencies ("usd to gel", "usd gel", "eur/usd"). Nobody means anything else by it,
//   so it is the rate for 1. It needs a "to" or two codes, and never counts with a code that is also an ordinary word.
// - One comma or dot with three digits behind it can mean two things. "1,250" is a thousand, "1.250" too (nobody types that last
//   nought for 1.25), "1.459" is a price per litre. The other meaning is always `second`.
// - Of the second word two letters are enough when only one of the person's own currencies can be meant ("usd ge").
// - A half typed word counts from the letters named below ("la", "eur", "dol"), only at the end of the text.
// - A typing mistake counts only one letter away from one currency, behind the amount, with the first letter right, and never for an
//   ordinary word. The mistakes people really make in the short words ("larri", "dolar") are in the list and count everywhere.
//   A wrong currency is worse than none.

import { nameOf } from "./money-names.ts";
export { nameOf };

export interface RateSource { name: string; date: string; codes: string[] }
/** gel: lari for ONE unit of each currency (GEL itself is 1). Everything is worked out through this one base, never rounded between. */
export interface RateTable { gel: Record<string, number>; sources: RateSource[] }
export interface MoneyResult { code: string; value: number }
export interface MoneyReading { amount: number; from: string; to: string | null; results: MoneyResult[]; word: string | null }
export interface Money extends MoneyReading { bare: boolean; second: MoneyReading | null }

// ---------- the words ----------
// Where a word may stand. ANY: anywhere. AFTER: not before the amount ("php 8", "won 3", "real 2" are no money).
// TIGHT: only straight after the amount or after "to". TARGET: only after "to" ("50 pen" is on its way to "50 pence").
const ANY = 0, AFTER = 1, TIGHT = 2, TARGET = 3;
type Place = 0 | 1 | 2 | 3;
interface Word { key: string | null; codes: readonly string[]; place: Place; min: number; part: number; sign?: boolean }

/** Words several countries use, the likelier one for this person first. */
export const SHARED: Record<string, readonly string[]> = {
  dollar: ["USD", "CAD", "AUD", "NZD", "SGD", "HKD", "TWD", "BBD", "BSD", "BZD", "FJD", "JMD", "LRD", "NAD", "TTD", "XCD", "BND"],
  pound: ["GBP", "EGP", "LBP", "SDG", "SYP"], ruble: ["RUB", "BYN"], lira: ["TRY", "LBP"], peso: ["MXN", "PHP", "ARS", "CLP", "COP", "UYU", "DOP", "CUP"],
  kr: ["NOK", "SEK", "DKK", "ISK"], krone: ["NOK", "DKK"], krona: ["SEK", "ISK"], franc: ["CHF", "XOF", "XAF", "XPF", "RWF", "GNF", "DJF", "BIF", "CDF", "KMF"],
  dinar: ["RSD", "KWD", "JOD", "BHD", "IQD", "TND", "DZD", "LYD", "MKD"], rupee: ["INR", "PKR", "LKR", "NPR", "MUR", "SCR"], dirham: ["AED", "MAD"],
  riyal: ["SAR", "QAR"], rial: ["IRR", "OMR", "YER"], leu: ["RON", "MDL"], manat: ["AZN", "TMT"], som: ["KGS", "UZS"], shilling: ["KES", "TZS", "UGX", "SOS"],
  kwacha: ["ZMW", "MWK"], yen: ["JPY", "CNY"], cent: ["USD", "EUR"],
};

// key or code | place | letters needed while half typed (0: the whole word) | words (misspellings people make stand here too)
const NOUNS: [string, Place, number, string][] = [
  ["GEL", ANY, 2, "lari laris"], ["GEL", ANY, 0, "lar larr larri larris larii lary larie laree laari lairi laro lali leri lri larui laeri"],
  ["dollar", ANY, 3, "dollar dollars dolar dolars"], ["dollar", ANY, 0, "dollo dolle dollor dollors doller dollers dolllar dolllars dollar's dola dolla dolllars"], ["dollar", AFTER, 0, "dollas dlr dlrs"],
  ["pound", ANY, 3, "pound pounds"], ["pound", ANY, 0, "pouns punds poundz pund ponud ponuds"], ["EUR", ANY, 2, "euro euros"], ["EUR", ANY, 0, "euroes uero ueros eruo eruos eurs yevro"],
  ["GBP", AFTER, 3, "quid quids"], ["GBP", ANY, 4, "sterling"], ["USD", AFTER, 3, "bucks"], ["USD", AFTER, 0, "buck"],
  ["ruble", ANY, 3, "ruble rubles rouble roubles"], ["ruble", ANY, 0, "rubl rubls roubl roubls rubel rubels rubley rublei"],
  ["lira", ANY, 3, "lira liras lirasi"], ["lira", ANY, 0, "lire lirra"], ["TRY", AFTER, 0, "tl"], ["peso", ANY, 3, "peso pesos"],
  ["kr", AFTER, 0, "kr kro kron"], ["krone", ANY, 0, "krone kroner krones"], ["krona", ANY, 0, "krona kronor kronur kronas"], ["CZK", ANY, 4, "koruna korunas koruny"], ["CZK", AFTER, 0, "kc kč"],
  ["franc", ANY, 4, "franc francs"], ["CHF", AFTER, 0, "fr sfr franken"], ["dinar", ANY, 4, "dinar dinars"], ["MKD", ANY, 0, "denar denari denars"],
  ["rupee", ANY, 4, "rupee rupees"], ["rupee", ANY, 0, "rupess rupies"], ["INR", AFTER, 0, "rs rupis"], ["dirham", ANY, 4, "dirham dirhams dirhem dirhems"], ["AED", AFTER, 0, "dh dhs"],
  ["riyal", ANY, 4, "riyal riyals"], ["rial", ANY, 0, "rial rials"], ["leu", ANY, 0, "leu lei"], ["manat", ANY, 5, "manat manats"], ["som", AFTER, 0, "som soms"], ["UZS", ANY, 0, "soum so'm"],
  ["shilling", ANY, 5, "shilling shillings"], ["kwacha", ANY, 4, "kwacha kwachas"], ["yen", ANY, 0, "yen yens"], ["CNY", ANY, 4, "renminbi"], ["CNY", ANY, 3, "yuan yuans"], ["CNY", ANY, 0, "rmb kuai"],
  ["KRW", AFTER, 0, "won"], ["BRL", AFTER, 4, "reais"], ["BRL", AFTER, 0, "real reals"], ["ZAR", AFTER, 0, "rand rands"], ["ILS", ANY, 4, "shekel shekels"], ["ILS", ANY, 0, "sheqel sheqels shekles shekl shekls"], ["ILS", AFTER, 0, "nis"],
  ["PLN", ANY, 3, "zloty zlotys zlotych"], ["PLN", ANY, 0, "zloti zloties zlotties zlotty"], ["PLN", AFTER, 0, "zl zł"], ["HUF", ANY, 4, "forint forints"], ["UAH", ANY, 4, "hryvnia hryvnias"], ["UAH", ANY, 0, "hryvna hryvnya hrivnya hrivna hrivnia hryvnas grivna grivnas grivnia"],
  ["KZT", ANY, 4, "tenge tenges"], ["AMD", AFTER, 0, "dram drams"], ["THB", ANY, 0, "baht bahts bhat"], ["VND", AFTER, 0, "dong dongs"], ["MYR", ANY, 5, "ringgit ringgits"], ["IDR", ANY, 4, "rupiah rupiahs"],
  ["PEN", AFTER, 0, "sol soles"], ["EGP", ANY, 0, "geneih"], ["NGN", ANY, 4, "naira nairas"], ["GHS", ANY, 0, "cedi cedis"], ["ETB", ANY, 0, "birr"], ["BDT", ANY, 0, "taka takas"],
  ["CRC", AFTER, 5, "colones"], ["GTQ", ANY, 5, "quetzal quetzales"], ["HNL", ANY, 5, "lempira lempiras"], ["PYG", ANY, 5, "guarani guaranies"], ["BOB", ANY, 5, "boliviano bolivianos"], ["VES", ANY, 5, "bolivar bolivares"],
  ["KHR", ANY, 0, "riel riels"], ["LAK", AFTER, 0, "kip"], ["MNT", ANY, 4, "tugrik tugriks togrog"], ["MMK", ANY, 0, "kyat kyats"], ["MOP", ANY, 5, "pataca patacas"], ["TJS", ANY, 5, "somoni"], ["AFN", AFTER, 5, "afghani afghanis"],
  ["ALL", ANY, 0, "lek leke"], ["BWP", AFTER, 0, "pula"], ["MVR", ANY, 5, "rufiyaa"], ["GMD", ANY, 5, "dalasi"], ["AOA", ANY, 5, "kwanza kwanzas"], ["MGA", ANY, 5, "ariary"],
  // Russian, in the forms people type.
  ["GEL", ANY, 2, "лари"], ["GEL", ANY, 0, "ларри"], ["dollar", ANY, 3, "доллар доллара доллары долларов долларах доларов долар"], ["USD", AFTER, 3, "бакс бакса баксы баксов баксах"], ["EUR", ANY, 2, "евро"],
  ["pound", ANY, 3, "фунт фунта фунты фунтов фунтах"], ["ruble", ANY, 3, "рубль рубля рубли рублей рублях рублик"], ["RUB", ANY, 0, "руб ру р"], ["lira", ANY, 3, "лира лиры лир лирах"], ["dram", ANY, 0, ""],
  ["AMD", ANY, 0, "драм драма драмов драмы"], ["KZT", ANY, 4, "тенге"], ["UAH", ANY, 4, "гривна гривны гривен гривнах"], ["yen", ANY, 0, "иена иены иен йена йены йен"], ["CNY", ANY, 3, "юань юаня юани юаней юанях"], ["franc", ANY, 4, "франк франка франки франков"],
  ["PLN", ANY, 4, "злотый злотых злотые"], ["dirham", ANY, 4, "дирхам дирхама дирхамы дирхамов"], ["ILS", ANY, 4, "шекель шекеля шекели шекелей"], ["manat", ANY, 4, "манат маната манаты манатов"], ["THB", ANY, 0, "бат батов бата"],
  // Georgian, also with the endings for "of" and "in".
  ["GEL", ANY, 2, "ლარი ლარის ლარად ლარში"], ["dollar", ANY, 3, "დოლარი დოლარის დოლარად დოლარში"], ["EUR", ANY, 2, "ევრო ევროს ევროდ ევროში"], ["pound", ANY, 3, "ფუნტი ფუნტის ფუნტად ფუნტში"],
  ["ruble", ANY, 3, "რუბლი რუბლის რუბლად რუბლში"], ["lira", ANY, 3, "ლირა ლირის ლირად ლირაში"], ["AMD", ANY, 3, "დრამი დრამის დრამად"], ["manat", ANY, 3, "მანათი მანათის მანათად"],
];
// The hundredth part: code or key | place | letters while half typed | words
const PARTS: [string, Place, number, string][] = [
  ["GEL", ANY, 3, "tetri"], ["cent", AFTER, 0, "cents"], ["cent", TARGET, 0, "cent"], ["GBP", AFTER, 4, "pence"], ["RUB", ANY, 4, "kopek kopeks kopeck kopecks kopeyka копейка копейки копеек"], ["GEL", ANY, 3, "тетри თეთრი თეთრის"], ["cent", ANY, 4, "цент цента центов ცენტი"],
];
// Codes that are also ordinary words or names. Left out: they never count alone. The rest may stand anywhere.
const CODE_OUT = new Set(["ALL", "TOP", "CUP", "MOP", "IMP", "GIP", "KID"]);
/** Codes that may be glued together: "usdgel", "eurusd". Few, so that "vestry" stays a word. */
const PAIR = new Set("USD EUR GBP GEL RUB TRY JPY CHF CAD AUD NZD AED PLN SEK NOK DKK CZK UAH KZT AZN INR CNY ILS".split(" "));
const CODE_PLACE: Record<string, Place> = {
  TRY: AFTER, PHP: AFTER, AMD: AFTER, MAD: AFTER, RON: AFTER, SAR: AFTER, NPR: AFTER, BTN: AFTER, BSD: AFTER, SDG: AFTER, CDF: AFTER, NAD: AFTER, MUR: AFTER, CRC: AFTER, SCR: AFTER, PAB: AFTER, ERN: AFTER, SOS: TIGHT,
  COP: TIGHT, BOB: TIGHT, BAM: TIGHT, PEN: TARGET, LAK: TARGET,
};
const SIGNS: Record<string, string> = {
  "$": "dollar", "us$": "USD", "ca$": "CAD", "c$": "CAD", "a$": "AUD", "au$": "AUD", "nz$": "NZD", "hk$": "HKD", "s$": "SGD", "nt$": "TWD", "mx$": "MXN", "r$": "BRL",
  "£": "GBP", "€": "EUR", "₾": "GEL", "₽": "RUB", "₺": "TRY", "¥": "yen", "₴": "UAH", "₸": "KZT", "₼": "AZN", "֏": "AMD", "₹": "INR", "₩": "KRW", "₪": "ILS", "฿": "THB", "₫": "VND", "₱": "PHP", "₦": "NGN", "₵": "GHS", "₡": "CRC", "₲": "PYG", "₮": "MNT", "₭": "LAK",
};
/** The proper words a typing mistake is measured against. Short ones ("lari", "euro", "peso") have their mistakes listed above instead. */
const NEAR = "dollar dollars pound pounds ruble rubles rouble roubles dinar dinars dirham dirhams franc francs rupee rupees shekel shekels zloty zlotys forint forints hryvnia hryvnias koruna tenge ringgit rupiah sterling shilling shillings renminbi quetzal lempira guarani доллар доллара доллары долларов рублей рубли рубля фунтов".split(" ");
/** Which country a word before (or after) the currency means: "turkish lira", "dollars canadian", "турецких лир". */
const LANDS: [string, string][] = [
  ["USD", "us usa american america"], ["CAD", "canadian canada"], ["AUD", "australian australia aussie"], ["NZD", "kiwi newzealand"], ["SGD", "singapore singaporean"], ["HKD", "hongkong"], ["TWD", "taiwan taiwanese"], ["JMD", "jamaican"], ["FJD", "fijian"], ["NAD", "namibian"], ["BZD", "belize"],
  ["GBP", "british uk english"], ["EGP", "egyptian egypt"], ["LBP", "lebanese"], ["SDG", "sudanese"], ["RUB", "russian russia"], ["BYN", "belarusian belarus belarussian"], ["TRY", "turkish turkey"], ["MXN", "mexican mexico"], ["PHP", "philippine filipino philippines"], ["ARS", "argentine argentinian argentina"], ["CLP", "chilean chile"], ["COP", "colombian colombia"], ["UYU", "uruguayan"], ["DOP", "dominican"], ["CUP", "cuban"],
  ["NOK", "norwegian norway"], ["DKK", "danish denmark"], ["SEK", "swedish sweden"], ["ISK", "icelandic iceland"], ["CZK", "czech"], ["CHF", "swiss"], ["XOF", "cfa westafrican"], ["RSD", "serbian serbia"], ["KWD", "kuwaiti kuwait"], ["JOD", "jordanian jordan"], ["BHD", "bahraini bahrain"], ["IQD", "iraqi"], ["TND", "tunisian"], ["DZD", "algerian"], ["MKD", "macedonian"],
  ["INR", "indian india"], ["PKR", "pakistani pakistan"], ["LKR", "srilankan srilanka"], ["NPR", "nepalese nepali"], ["MUR", "mauritian"], ["AED", "uae emirati dubai"], ["MAD", "moroccan morocco"], ["SAR", "saudi"], ["QAR", "qatari qatar"], ["IRR", "iranian iran"], ["OMR", "omani oman"], ["YER", "yemeni"], ["RON", "romanian romania"], ["MDL", "moldovan"],
  ["AZN", "azerbaijani azeri azerbaijan"], ["TMT", "turkmen"], ["KGS", "kyrgyz"], ["UZS", "uzbek"], ["KES", "kenyan kenya"], ["TZS", "tanzanian"], ["UGX", "ugandan"], ["ZMW", "zambian"], ["MWK", "malawian"], ["JPY", "japanese japan"], ["CNY", "chinese china"], ["KRW", "korean southkorean korea"], ["BRL", "brazilian brazil"], ["ZAR", "southafrican"], ["ILS", "israeli israel"],
  ["PLN", "polish poland"], ["HUF", "hungarian hungary"], ["UAH", "ukrainian ukraine"], ["KZT", "kazakh kazakhstani"], ["AMD", "armenian armenia"], ["GEL", "georgian georgia"], ["THB", "thai"], ["VND", "vietnamese"], ["MYR", "malaysian"], ["IDR", "indonesian"], ["PEN", "peruvian"], ["ALL", "albanian"],
];
/** Russian and Georgian: the first letters are enough, the endings change. */
const LAND_STEMS: [string, string][] = [["USD", "американск ამერიკულ აშშ"], ["CAD", "канадск კანადურ"], ["AUD", "австралийск ავსტრალიურ"], ["GBP", "британск английск ბრიტანულ ინგლისურ"], ["TRY", "турецк თურქულ"], ["RUB", "российск русск რუსულ"], ["BYN", "белорусск беларуск"], ["GEL", "грузинск ქართულ"], ["CHF", "швейцарск შვეიცარიულ"], ["AMD", "армянск სომხურ"], ["AZN", "азербайджанск აზერბაიჯანულ"], ["EGP", "египетск"]];
const JOINS: [RegExp, string][] = [[/\bnew zealand\b/g, "newzealand"], [/\bhong kong\b/g, "hongkong"], [/\bnew taiwan\b/g, "taiwan"], [/\bsouth african\b/g, "southafrican"], [/\bsouth korean\b/g, "southkorean"], [/\bwest african\b/g, "westafrican"], [/\bsri lankan?\b/g, "srilankan"], [/\b(pounds?|british) sterling\b/g, "sterling"], [/\bu\.s\.(?=\s|$)/g, "us"], [/\bhow much (is|are)\b/g, "convert"], [/\bwhat(?:'s|s| is| are)\b/g, "convert"], [/^сколько( будет)?(?= )/g, "convert"]];
/** "50 pounds to kg" is a weight. */
const MEASURES = new Set(["kg", "km", "lb", "mg", "mm", "ml", "cm", "oz", "st"]);
const BETWEEN = new Set(["to", "in", "into", "as", "=", "→", "в", "на"]);
const TIMES: Record<string, number> = { hundred: 100, k: 1e3, thousand: 1e3, thousands: 1e3, grand: 1e3, "к": 1e3, "тыс": 1e3, "тысяча": 1e3, "тысячи": 1e3, "тысяч": 1e3, "ათასი": 1e3, m: 1e6, mil: 1e6, mln: 1e6, mio: 1e6, million: 1e6, millions: 1e6, "млн": 1e6, "миллион": 1e6, "миллиона": 1e6, "миллионов": 1e6, "მილიონი": 1e6, bn: 1e9, billion: 1e9, billions: 1e9, "млрд": 1e9, "миллиард": 1e9, lakh: 1e5, lakhs: 1e5, crore: 1e7, crores: 1e7 };
const SPELLED: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
/** Ordinary words that stand one or two letters from a currency word. A typing mistake never counts for these. */
const ORDINARY = new Set("ponds pond pounce pounced pounder pounded poind tense tinge tedge tengu tender tenner tenne tenue tenues tendge diner diners dinner dinners dingar dinah donar durham france frances frank franks franco francis rubble rubles' rubies ruby rubber double doubles trouble roulette dollop dollies dolly dolls doll dolled dollier duller dolor dolour collar roble rumble korona roper ropes rupture stirling starling steeling stealing sterlings' shelling schelling shelving shielding shieling skilling stilling chilling swilling spilling foreign forints' forehint shackle shackles shekels' guarana peace piece hence".split(" "));

const VOCAB = new Map<string, Word>(), LAND = new Map<string, string>(), HALF: { w: string; e: Word }[] = [], STARTS = new Set<string>();
const codesOf = (key: string): readonly string[] => SHARED[key] ?? [key];
{
  const put = (key: string, place: Place, min: number, words: string, part: number) => { for (const w of words.split(" ")) { if (!w || VOCAB.has(w)) continue; const e: Word = { key: SHARED[key] ? key : null, codes: codesOf(key), place, min, part }; VOCAB.set(w, e); if (min) HALF.push({ w, e }); } };
  for (const [k, p, m, w] of NOUNS) put(k, p, m, w, 1);
  for (const [k, p, m, w] of PARTS) put(k, p, m, w, .01);
  for (const [c, w] of LANDS) for (const x of w.split(" ")) LAND.set(x, c);
  for (const w of [...VOCAB.keys(), ...LAND.keys(), "to", "into", "in", "as"]) for (let i = 1; i < w.length; i++) STARTS.add(w.slice(0, i));
}
const landOf = (w: string): string | undefined => LAND.get(w) ?? LAND_STEMS.find(([, s]) => s.split(" ").some((x) => w.startsWith(x)))?.[0];

// ---------- numbers ----------
interface Num { value: number; other: number | null }
/** "1.250,50", "1,250", "0,5", "1 250", "1'250", ".5", "5." Null: no number people write ("1.2.3", "12,34,5"). */
export function readNumber(s: string): Num | null {
  const t = s.replace(/[ '\u2019]/g, "");
  if (t.replace(/\D/g, "").length > 15) return null;
  const n = (x: string): Num => ({ value: Number(x), other: null });
  if (/^\d+[.,]?$/.test(t)) return n(t.replace(/\D/g, ""));
  if (/^[.,]\d+$/.test(t)) return n("0." + t.slice(1));
  const c = t.lastIndexOf(","), d = t.lastIndexOf("."), dec = Math.max(c, d), sep = t[dec], oth = sep === "," ? "." : ",";
  const head = t.slice(0, dec), tail = t.slice(dec + 1);
  const grouped = (x: string, q: string) => { const g = x.split(q); return /^\d{1,3}$/.test(g[0]) && g.slice(1).every((y) => y.length === 3) || q === "," && /^\d{1,2}(,\d{2})+,\d{3}$/.test(x); };
  if (c >= 0 && d >= 0) return head.includes(sep) || !grouped(head, oth) ? null : n(head.split(oth).join("") + "." + (tail || "0"));
  if (head.includes(sep)) {                                                   // twice the same sign: thousands, the last group may still be on its way
    if (grouped(t, sep) || (grouped(head, sep) && tail.length < 3)) return n(t.split(sep).join(""));
    return sep === "," && /^\d{1,2}(,\d{2})+$/.test(head) && tail.length === 3 ? n(t.split(sep).join("")) : null;
  }
  if (!/^\d+$/.test(head) || !/^\d+$/.test(tail)) return null;
  const small = Number(head + "." + tail);
  if (tail.length !== 3 || head.length > 3 || /^0/.test(head)) return n(head + "." + tail);
  const big = Number(head + tail);
  return sep === "," || tail.endsWith("0") ? { value: big, other: small } : { value: small, other: big };
}

// ---------- reading ----------
type Item = { t: "N"; n: Num; year: boolean; plain: boolean } | { t: "C"; w: Word; text: string } | { t: "K" } | { t: "P"; guess?: string };
const TOKEN = /(\d{1,3}(?:[ '\u2019]\d{3})+(?!\d)(?:[.,]\d*)?|\d[\d.,]*|[.,]\d+)|((?:us|ca|c|au|a|nz|hk|s|nt|mx|r)?\$|[£€₾₽₺¥₴₸₼֏₹₩₪฿₫₱₦₵₡₲₮₭¢])|([\p{L}\p{M}]+(?:['\u2019][\p{L}]+)?)|(->|=>|→|==?|\/)|(\s+)/uy;

/** Letters apart, a swap counted once. Stops above `max`. */
function apart(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let two: number[] = [], one = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) { let v = Math.min(one[j] + 1, row[j - 1] + 1, one[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, two[j - 2] + 1); row.push(v); }
    two = one; one = row;
  }
  return one[b.length];
}
const codeWord = (w: string, table: RateTable): Word | null => { const c = w.toUpperCase(); return /^[a-z]{3}$/.test(w) && table.gel[c] && !CODE_OUT.has(c) ? { key: null, codes: [c], place: CODE_PLACE[c] ?? ANY, min: 0, part: 1 } : null; };
const wordOf = (w: string, table: RateTable): Word | null => codeWord(w, table) ?? VOCAB.get(w) ?? null;
/** One currency near, or none. */
function near(w: string): Word | null {
  if (w.length < 5 || ORDINARY.has(w) || !/^[a-zа-яё]+$/.test(w)) return null;
  let hit: Word | null = null;
  for (const v of NEAR) {
    if (v[0] !== w[0] || apart(w, v, 1) > 1) continue;
    const e = VOCAB.get(v)!;
    if (hit && hit.codes[0] !== e.codes[0]) return null;
    hit = e;
  }
  return hit && { ...hit, place: AFTER };
}
/** The last word, not finished yet. */
function half(w: string, mine: readonly string[]): Word | null {
  const hits = HALF.filter(({ w: v, e }) => w.length >= e.min && v.startsWith(w)).map(({ e }) => e);
  if (!hits.length) return null;
  const one = hits.every((e) => e.codes[0] === hits[0].codes[0] && e.part === hits[0].part) ? hits[0] : hits.find((e) => mine.includes(e.codes[0]) && hits.every((x) => x === e || x.codes[0] === e.codes[0] || !mine.includes(x.codes[0])));
  return one ?? null;
}

function itemsOf(text: string, table: RateTable, mine: readonly string[]): Item[] | null {
  let s = text.normalize("NFKC").toLowerCase().replace(/[\u00a0\u202f\u2009]/g, " ").replace(/₤/g, "£").trim().replace(/[?!]+$/, "").replace(/([\p{L}$€£₾])[.,]$/u, "$1").replace(/(\d)[.,][-\u2013\u2014](?=\s|$|\p{L}|[$€£₾])/gu, "$1");
  for (const [from, to] of JOINS) s = s.replace(from, to);
  const raw: { k: "n" | "s" | "w" | "b"; v: string; glued?: boolean }[] = [];
  let space = true;
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < s.length) { const m = TOKEN.exec(s); if (!m) return null; if (m[1]) raw.push({ k: "n", v: m[1] }); else if (m[2]) raw.push({ k: "s", v: m[2] }); else if (m[3]) raw.push({ k: "w", v: m[3].replace("\u2019", "'"), glued: !space }); else if (m[4]) raw.push({ k: "b", v: m[4] }); space = !!m[5]; if (raw.length > 12) return null; }
  while (raw[0]?.k === "w" && ["convert", "exchange", "calculate"].includes(raw[0].v)) raw.shift();

  const out: Item[] = [];
  for (let i = 0; i < raw.length; i++) {
    const { k, v } = raw[i], last = i === raw.length - 1, prev = out[out.length - 1];
    if (k === "n") { const n = readNumber(v); if (!n) return null; out.push({ t: "N", n, year: /^(19|20)\d\d$/.test(v), plain: true }); continue; }
    if (k === "s") { const cent = v === "¢", key = cent ? "USD" : SIGNS[v]; if (!key) return null; out.push({ t: "C", text: v, w: { key: SHARED[key] ? key : null, codes: codesOf(key), place: ANY, min: 0, part: cent ? .01 : 1, sign: true } }); continue; }
    if (k === "b") { if (v === "/" ? prev?.t !== "C" : !prev) return null; if (prev!.t !== "K") out.push({ t: "K" }); continue; }
    // A number in words, or a word behind a number: thousand, million.
    const times = prev?.t === "N" ? TIMES[v] ?? (last && v.length >= 4 && ["thousand", "million", "billion", "hundred"].find((x) => x.startsWith(v)) ? TIMES[["thousand", "million", "billion", "hundred"].find((x) => x.startsWith(v))!] : undefined) : undefined;
    if (times && prev?.t === "N") { prev.n = { value: prev.n.value * times, other: prev.plain ? (prev.n.other === null ? null : prev.n.other * times) : null }; prev.year = false; continue; }
    if (v === "and" && prev?.t === "N" && !prev.plain && (raw[i + 1]?.v ?? "") in SPELLED) continue;
    if (v in SPELLED || ((v === "a" || v === "an") && (raw[i + 1]?.v ?? "") in TIMES)) {
      const add = SPELLED[v] ?? 1;
      if (prev?.t === "N") { if (prev.plain || prev.n.value % 10 || (add > 9 && prev.n.value % 100)) return null; prev.n = { value: prev.n.value + add, other: null }; }
      else out.push({ t: "N", n: { value: add, other: null }, year: false, plain: false });
      continue;
    }
    if (prev && BETWEEN.has(v)) { if (prev.t !== "K") out.push({ t: "K" }); continue; }
    // A country, then its currency: "turkish lira", "turkish l"; or behind it: "dollars canadian".
    const land = v === "us" || !wordOf(v, table) ? landOf(v) : undefined;
    if (land) {
      const n = raw[i + 1];
      if (prev?.t === "C" && prev.w.key && prev.w.codes.includes(land)) { prev.w = { ...prev.w, key: null, codes: [land] }; continue; }
      if (!n) { out.push({ t: "P" }); continue; }
      if (n.k === "s" && SIGNS[n.v] && codesOf(SIGNS[n.v]).includes(land)) { out.push({ t: "C", text: v, w: { key: null, codes: [land], place: ANY, min: 0, part: 1 } }); i++; continue; }
      if (n.k !== "w") return null;
      const e = wordOf(n.v, table) ?? near(n.v), ok = e?.codes.includes(land);
      const on = !ok && i + 2 === raw.length && [...VOCAB].some(([w, x]) => x.codes.includes(land) && w.startsWith(n.v));
      if (!ok && !on) return null;
      out.push({ t: "C", text: v, w: { key: null, codes: [land], place: ANY, min: 0, part: ok ? e!.part : 1 } }); i++; continue;
    }
    let w = wordOf(v, table);
    if (!w && prev?.t === "N" && raw[i].glued && /^(k|m|bn)./.test(v)) { const cut = v.startsWith("bn") ? 2 : 1, rest = codeWord(v.slice(cut), table); if (rest && rest.place === ANY) { prev.n = { value: prev.n.value * TIMES[v.slice(0, cut)], other: null }; w = rest; } }
    if (!w && v.length === 6) { const a = codeWord(v.slice(0, 3), table), b = codeWord(v.slice(3), table); if (a && b && PAIR.has(a.codes[0]) && PAIR.has(b.codes[0]) && a.place === ANY) { out.push({ t: "C", text: v, w: a }, { t: "K" }, { t: "C", text: v, w: b }); continue; } }
    w ??= (last ? half(v, mine) : null) ?? near(v);
    if (w) {
      // "50 p" and "50 cent" are a film speed and a singer: only with a currency behind them.
      const after = w.place === TARGET && w.part !== 1;
      if (after && !raw.slice(i + 1).some((x) => x.k === "s" || (x.k === "w" && !!(wordOf(x.v, table) ?? half(x.v, mine))))) return null;
      out.push({ t: "C", text: v, w: after ? { ...w, place: AFTER } : w }); continue;
    }
    if (v === "p" && prev?.t === "N" && raw.slice(i + 1).some((x) => x.k === "s" || (x.k === "w" && !!wordOf(x.v, table)))) { out.push({ t: "C", text: v, w: { key: null, codes: ["GBP"], place: AFTER, min: 0, part: .01 } }); continue; }
    if (last && v.length > 3 && v.length < 6) { const a = codeWord(v.slice(0, 3), table); if (a && PAIR.has(a.codes[0]) && [...PAIR].some((c) => c.toLowerCase().startsWith(v.slice(3)))) { out.push({ t: "C", text: v, w: a }, { t: "P" }); continue; } }
    if (last && !MEASURES.has(v) && (STARTS.has(v) || (v.length < 3 && Object.keys(table.gel).some((c) => c.toLowerCase().startsWith(v))))) {
      // Two letters of the second word, and only one of his own can be meant ("usd ge"): it goes first now, not with the last letter.
      const his = v.length < 2 ? [] : mine.filter((c) => c.toLowerCase().startsWith(v) || HALF.some(({ w: x, e }) => e.part === 1 && e.codes[0] === c && x.startsWith(v)));
      out.push({ t: "P", guess: his.length === 1 ? his[0] : undefined }); continue;
    }
    return null;
  }
  return out;
}

const LONGEST = 80;
/** What the text means as money, or null: then it is none, and the caller forgets it. */
export function readMoney(text: string, table: RateTable, mine: readonly string[], last: Readonly<Record<string, string>> = {}): Money | null {
  if (text.length > LONGEST || text.length < 2) return null;
  const all = itemsOf(text, table, mine);
  if (!all) return null;
  while (all.length > 2 && all[all.length - 1].t === "K") all.pop();
  const shape = all.map((x) => x.t).join("");
  if (!/^(NC|CN)(K?[CP])?$|^CK?CN?$/.test(shape)) return null;
  const at = all.findIndex((x) => x.t === "N"), num = at < 0 ? null : all[at] as Extract<Item, { t: "N" }>;
  const cs = all.map((x, i) => ({ x, i })).filter((q) => q.x.t === "C") as { x: Extract<Item, { t: "C" }>; i: number }[];
  for (const { x, i } of cs) {
    const p = x.w.place, behind = all[i - 1]?.t;
    if ((p === AFTER && i === 0) || (p === TIGHT && behind !== "N" && behind !== "K") || (p === TARGET && behind !== "K")) return null;
  }
  const [a, b] = cs, between = shape.includes("K");
  if (a.i === 0 && all[1].t === "N" && num?.year && ["euro", "cad"].includes(a.x.text)) return null;    // Euro 2024
  if (!num) { const code = (w: typeof a) => w.x.text.length === 3 && !!table.gel[w.x.text.toUpperCase()]; if (!b || a.x.w.part !== 1 || b.x.w.part !== 1 || a.x.w.sign || b.x.w.sign || !(between || (code(a) && code(b)))) return null; }

  const known = (w: Word) => { const c = w.codes.filter((x) => table.gel[x] > 0), l = w.key ? last[w.key] : undefined; return l && c.includes(l) ? [l, ...c.filter((x) => x !== l)] : c; };
  const tail = all[all.length - 1], guess = tail.t === "P" && tail.guess && table.gel[tail.guess] > 0 ? tail.guess : null;
  let from = known(a.x.w), to = b ? known(b.x.w) : guess ? [guess] : [];
  if (!from.length || (b && !to.length)) return null;
  const amount = (v: number) => v * a.x.w.part;
  const n: Num = num?.n ?? { value: 1, other: null };
  let word = a.x.w.key, plain: { from: string; to: string } | null = null;
  // "$50 cad", "50 dollars cad": the second word says which dollar. The other reading is dollars into Canadian ones.
  if (b && !between && a.x.w.key === "dollar") { const both = from.filter((c) => to.includes(c)); if (both.length) { if (both[0] !== from[0]) plain = { from: from[0], to: both[0] }; if (both.length === 1) word = null; from = both; to = []; } }
  const read = (v: number, f: string, t: string | null): MoneyReading | null => {
    const target = t && t !== f ? t : null, value = amount(v);
    if (!Number.isFinite(value) || value > 1e15) return null;
    const order = [...(target ? [target] : []), ...mine.filter((c) => c !== f && c !== target && table.gel[c] > 0)].slice(0, 4);   // the sheet has four rows
    return order.length ? { amount: value, from: f, to: target, word, results: order.map((code) => ({ code, value: value * table.gel[f] / table.gel[code] })) } : null;
  };
  const first = read(n.value, from[0], to[0] ?? null);
  if (!first) return null;
  if (!num && !first.to) return null;
  let second: MoneyReading | null = null;
  if (n.other !== null) second = read(n.other, from[0], to[0] ?? null);
  else if (plain) second = read(n.value, plain.from, plain.to);
  else if (from.length > 1 && word) second = read(n.value, from[1], to[0] ?? null);
  else if (to.length > 1 && b?.x.w.key) second = read(n.value, from[0], to[1]);
  return { ...first, bare: !num, second };
}

// ---------- showing ----------
/** Currencies nobody writes cents for. */
const WHOLE = new Set("JPY KRW VND IDR HUF CLP ISK PYG UGX RWF XOF XAF XPF GNF KMF DJF BIF VUV IRR LBP UZS LAK MGA COP KHR MMK IQD TZS MNT SOS SLL YER AMD KZT CRC".split(" "));
/** How many digits behind the point make sense. A rate has about five good digits, so a large amount gets no cents. */
export function digitsFor(value: number, code: string): number {
  const v = Math.abs(value);
  if (v === 0) return WHOLE.has(code) ? 0 : 2;
  if (v < .1) return Math.min(10, 1 - Math.floor(Math.log10(v)));
  if (WHOLE.has(code)) return v >= 100 ? 0 : v >= 10 ? 1 : 2;
  return v >= 10_000 ? 0 : 2;
}
/** Never more than six good digits: 787,401,574,803 is a guess, 787,402,000,000 is the truth. */
const honest = (v: number) => { if (Math.abs(v) < 1e6) return v; const p = 10 ** (Math.floor(Math.log10(Math.abs(v))) - 5); return Math.round(v / p) * p; };
const group = (s: string) => { const [a, b] = s.split("."); return a.replace(/\B(?=(\d{3})+$)/g, ",") + (b ? "." + b : ""); };
/** The number for the screen: "19.35", "12,921,500", "0.0000013". */
export const showMoney = (value: number, code: string): string => group(honest(value).toFixed(digitsFor(value, code)));
/** The number to paste into another program: no commas. */
export const copyMoney = (value: number, code: string): string => showMoney(value, code).replace(/,/g, "");
/** What was typed, as typed: no digits added, none taken away. */
export const showAmount = (n: number): string => group(String(Number(n.toPrecision(15))).includes("e") ? n.toFixed(10).replace(/0+$/, "") : String(Number(n.toPrecision(15))));

export interface RateLine { one: string; is: string; other: string; source: string; date: string }
/** "1 USD = 2.5843 GEL", the way round that gives a number above one, and who says so. Date: the older of the two. */
export function rateLine(a: string, b: string, table: RateTable): RateLine {
  const r = table.gel[a] / table.gel[b], [one, other, v] = r >= 1 ? [a, b, r] : [b, a, 1 / r];
  const src = table.sources.find((s) => s.codes.includes(a) && s.codes.includes(b)) ?? table.sources.find((s) => s.codes.includes(a) !== s.codes.includes(b) && s !== table.sources[0]) ?? table.sources[0];
  const is = v >= 1000 ? group(honest(v).toFixed(0)) : v.toFixed(v >= 100 ? 2 : 4);
  const dates = table.sources.filter((s) => s.codes.includes(a) || s.codes.includes(b)).map((s) => s.date).sort();
  return { one, is, other, source: src.name, date: dates[0] ?? src.date };
}

// ---------- what stands on the sheet ----------
// One place for the page and for the Mac app: both only draw what they get here, so they agree to the last digit.
export interface SheetRow { code: string; name: string; text: string; start: string; copy: string; line: string }
/** rows: the first is the large one. said: what was understood. other: the words behind the Tab key, or null. */
export interface Sheet { from: string; to: string | null; rows: SheetRow[]; said: string; other: string | null }
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const dayOf = (iso: string): string => { const [, m, d] = iso.split("-").map(Number); return `${d} ${MONTHS[m - 1]}`; };
/** The other reading becomes the one that is shown, and the shown one becomes the other. */
export const turned = (m: Money): Money => m.second ? { ...m.second, bare: m.bare, second: { amount: m.amount, from: m.from, to: m.to, results: m.results, word: m.word } } : m;
export function sheetOf(m: Money, table: RateTable): Sheet {
  const o = m.second;
  const rows = m.results.map(({ code, value }): SheetRow => {
    const text = showMoney(value, code), l = rateLine(m.from, code, table), digits = text.includes(".") ? text.split(".")[1].length : 0;
    // start: the amount as he typed it, with as many digits behind the point, so its digits can roll into the result.
    return { code, name: nameOf(code), text, start: m.amount < 1e12 ? group(m.amount.toFixed(digits)) : text, copy: copyMoney(value, code), line: `1 ${l.one} = ${l.is} ${l.other}, ${l.source}, ${dayOf(l.date)}` };
  });
  const other = !o ? null : o.from !== m.from ? nameOf(o.from, o.amount) + (o.to && o.to !== m.to ? ` to ${o.to}` : "") : o.amount !== m.amount ? `${showAmount(o.amount)} ${nameOf(o.from, o.amount)}` : `in ${nameOf(o.to!)}`;
  return { from: m.from, to: m.to, rows, said: `${showAmount(m.amount)} ${nameOf(m.from, m.amount)}`, other };
}
