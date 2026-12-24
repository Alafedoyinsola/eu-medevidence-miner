// The current FIFA world rankings (men's and women's), read from the data table that Wikipedia's
// editors copy from FIFA's own release: every team's place and points, and the release date.
import { cached, clip, getText } from '../http.js';

const TABLES = {
  men: { module: 'Module:SportsRankings/data/FIFA_World_Rankings', page: "https://en.wikipedia.org/wiki/FIFA_Men%27s_World_Ranking", official: 'https://inside.fifa.com/fifa-rankings/world-ranking/men' },
  women: { module: "Module:SportsRankings/data/FIFA_Women's_World_Rankings", page: "https://en.wikipedia.org/wiki/FIFA_Women%27s_World_Ranking", official: 'https://inside.fifa.com/fifa-rankings/world-ranking/women' },
};

/** Asks for the present FIFA ranking (not a past year's, nor how the ranking works). */
export function fifaQuestion(q) {
  if (!/\bfifa\b/i.test(q) || !/\brank(?:ings?|ed|s)?\b/i.test(q)) return null;
  if (/\b(?:how (?:is|are|does|do)|calculat\w*|method\w*|formula|history|first introduced|video game|e-?sports?|all[- ]time|club)\b/i.test(q)) return null;
  const year = q.match(/\b(?:19|20)\d\d\b/)?.[0];
  return { sex: /\b(?:women|female|ladies)/i.test(q) ? 'women' : 'men', year: year ? Number(year) : null };
}

/** { updated, next, year, teams: [{ team, rank, points }] } from the table's Lua source. */
export function parseRankings(lua) {
  const date = (key) => {
    const m = lua.match(new RegExp(`data\\.${key}\\s*=\\s*\\{([^}]*)\\}`))?.[1] ?? '';
    const day = m.match(/day\s*=\s*(\d+)/)?.[1]; const month = m.match(/month\s*=\s*['"]([A-Za-z]+)/)?.[1]; const year = m.match(/year\s*=\s*(\d{4})/)?.[1];
    return day && month && year ? { text: `${day} ${month} ${year}`, year: Number(year) } : null;
  };
  const body = lua.slice(Math.max(0, lua.search(/data\.rankings\s*=/)));
  const teams = [...body.matchAll(/\{\s*"([^"]+)"\s*,\s*(\d+)\s*,\s*[^,{}]+,\s*([\d.]+)\s*,?\s*\}/g)].map((m) => ({ team: m[1], rank: Number(m[2]), points: Number(m[3]) }));
  const updated = date('updated');
  return updated && teams.length >= 50 ? { updated: updated.text, year: updated.year, next: date('next')?.text ?? null, teams } : null;
}

export async function fifaRankings(sex) {
  const t = TABLES[sex];
  return cached(`fifa|${sex}`, 6 * 3600_000, async () => {
    const r = parseRankings(await getText('Wikipedia', `https://en.wikipedia.org/w/index.php?action=raw&title=${encodeURIComponent(t.module)}`, { timeoutMs: 9000 }));
    if (!r) throw new Error('Wikipedia: FIFA ranking table could not be read');
    return { ...r, sex, page: t.page, official: t.official };
  });
}

const pts = (x) => `${x.points} points`;
/** The ranking in words: who leads, any team the text names, and the top ten. */
export function describeRanking(r, text) {
  const top = r.teams.filter((x) => x.rank === 1);
  const rest = r.teams.filter((x) => x.rank > 1).sort((a, b) => a.rank - b.rank);
  const named = r.teams.filter((x) => x.rank > 1 && new RegExp(`(?<!\\p{L})${x.team.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\p{L})`, 'iu').test(text)).slice(0, 3);
  const kind = `FIFA/Coca-Cola ${r.sex === 'women' ? "Women's" : "Men's"} World Ranking`;
  return [
    `${top.map((x) => x.team).join(' and ')} ${top.length > 1 ? 'share' : 'is ranked'} no. 1 in the latest ${kind}, published on ${r.updated}, with ${pts(top[0])}, ahead of ${rest[0].team} (${pts(rest[0])}).`,
    ...named.map((x) => `${x.team} is ranked no. ${x.rank} (${pts(x)}).`),
    `Top ten: ${[...top, ...rest].slice(0, 10).map((x) => `${x.rank}. ${x.team} (${x.points})`).join(', ')}.`,
    r.next ? `The next release is due on ${r.next}.` : null,
  ].filter(Boolean).join(' ');
}

/** The answer to a question on the current ranking, or null (a past year, or the table unreadable). */
export async function fifaAnswer(question) {
  const ask = fifaQuestion(question);
  if (!ask) return null;
  const r = await fifaRankings(ask.sex);
  if (ask.year && ask.year !== r.year) return null;
  const both = !/\b(?:women|female|ladies|men|men's|male)\b/i.test(question);
  const other = both ? await fifaRankings('women').catch(() => null) : null;
  const w = other?.teams.find((x) => x.rank === 1);
  const sources = [r.official, r.page, ...(w ? [other.page] : [])];
  return {
    answer: `${describeRanking(r, question)}${w ? ` In the women's ranking (published ${other.updated}), ${w.team} is no. 1 with ${pts(w)}.` : ''} Source: FIFA's published ranking (${r.official}), as transcribed in Wikipedia's ranking table (${r.page}).`,
    brief: clip(`FIFA ranking ${r.updated}: 1. ${r.teams.find((x) => x.rank === 1)?.team}`, 80),
    source_count: sources.length, sources, parsed: null, as_of: new Date().toISOString().slice(0, 10), ctis: null, isrctn: null,
  };
}
