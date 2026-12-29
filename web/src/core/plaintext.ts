// Email text as people should read it (2.00, 24 Dec 2026: a card said "&zwnj; &zwnj; &zwnj;" instead of words). Gmail's short preview comes with
// HTML codes in it, and newsletters fill it with characters nobody can see so that nothing of the mail shows there. Cleaned where it is SHOWN, so
// emails already saved are right too; what is saved, and what decides if a mail is from a person, is not touched. Pure.
const NAMES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ", hairsp: " ", numsp: " ", zwnj: "", zwj: "", shy: "", zerowidthspace: "", lrm: "", rlm: "",
  hellip: "...", mdash: "\u2014", ndash: "\u2013", lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201c", rdquo: "\u201d", sbquo: "\u201a", bdquo: "\u201e", laquo: "\u00ab", raquo: "\u00bb", bull: "\u2022", middot: "\u00b7",
  copy: "\u00a9", reg: "\u00ae", trade: "\u2122", euro: "\u20ac", pound: "\u00a3", yen: "\u00a5", cent: "\u00a2", deg: "\u00b0", times: "\u00d7", rarr: "\u2192", larr: "\u2190", eacute: "\u00e9", egrave: "\u00e8", agrave: "\u00e0", ccedil: "\u00e7", uuml: "\u00fc", ouml: "\u00f6", auml: "\u00e4", szlig: "\u00df", ntilde: "\u00f1",
};
/** One code to its character; a code nobody knows stays as it was typed. */
function code(all: string, name: string): string {
  if (name[0] === "#") {
    const n = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    if (!Number.isFinite(n) || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return all;
    return n < 32 && n !== 10 ? " " : n >= 127 && n < 160 ? "" : String.fromCodePoint(n);
  }
  const v = Object.hasOwn(NAMES, name) ? NAMES[name] : NAMES[name.toLowerCase()];
  return typeof v === "string" ? v : all;
}
/** Characters without a shape, used as filler: soft hyphen, joiners, zero width spaces, direction marks, the byte order mark. */
const UNSEEN = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\u3164\ufeff\uffa0]/gu;
/** The two joiners mean something between letters (Persian, Hindi) and inside an emoji; anywhere else they are filler too. */
const JOINER = /(?<![\p{L}\p{M}\p{Extended_Pictographic}\ufe0f\u{1f3fb}-\u{1f3ff}])[\u200c\u200d]+|[\u200c\u200d]+(?![\p{L}\p{M}\p{Extended_Pictographic}])/gu;
export function plainText(s: string | null | undefined): string {
  let t = String(s ?? "");
  if (!t) return "";
  if (t.includes("&")) t = t.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,30});/gi, code)
    .replace(/&(?:#x?[0-9a-f]{0,6}|zw?n?j?|nb?s?p?|sh?y?)$/i, "");   // a preview is cut at a length, sometimes in the middle of a code
  return t.replace(UNSEEN, "").replace(JOINER, "").replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, " ").replace(/[ \t]{2,}/g, " ").replace(/ *\n */g, "\n").trim();
}
