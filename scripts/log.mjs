// Appends today's (IST) entry to log/YYYY-MM.md and refreshes the README index.
import fs from 'node:fs';
import path from 'node:path';

const USER = 'GeekLord';
const FORCE = process.env.FORCE_UPDATE === 'true';
const fmtDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const weekday = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short' }).format(new Date(`${iso}T00:00:00Z`));

async function getJson(url, attempts = 4) {
  let last;
  for (let i = 1; i <= attempts; i++) {
    try {
      const headers = { 'User-Agent': 'daily-log/1.0', Accept: 'application/vnd.github+json' };
      if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      last = err;
      if (i < attempts) await new Promise((r) => setTimeout(r, 2000 * 2 ** (i - 1)));
    }
  }
  throw new Error(`GitHub events API: ${last.message} after ${attempts} attempts`);
}

async function yesterdaySummary(yesterdayIso) {
  const events = [];
  for (let page = 1; page <= 3; page++) {
    const batch = await getJson(`https://api.github.com/users/${USER}/events/public?per_page=100&page=${page}`);
    if (!Array.isArray(batch)) throw new Error('events API returned a non-array');
    events.push(...batch);
    if (batch.length < 100) break;
  }
  const mine = events.filter((e) => fmtDay(new Date(e.created_at)) === yesterdayIso);
  if (mine.length === 0) return `no public GitHub events recorded for ${USER}`;
  const types = {};
  const repos = new Set();
  for (const e of mine) {
    const name = e.type.replace(/Event$/, '');
    types[name] = (types[name] || 0) + 1;
    repos.add(e.repo.name);
  }
  const typeText = Object.entries(types).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${k}`).join(', ');
  return `${mine.length} public events across ${repos.size} repo${repos.size === 1 ? '' : 's'} (${typeText})`;
}

function buildIndex() {
  const entries = [];
  for (const f of fs.readdirSync('log').filter((n) => /^\d{4}-\d{2}\.md$/.test(n))) {
    const body = fs.readFileSync(path.join('log', f), 'utf8');
    for (const m of body.matchAll(/^## (\d{4}-\d{2}-\d{2}) \((\w+)\)\n- Yesterday: (.*)$/gm)) entries.push({ date: m[1], day: m[2], text: m[3], file: f });
  }
  entries.sort((a, b) => b.date.localeCompare(a.date));
  const rows = entries.slice(0, 14).map((e) => `- **${e.date}** (${e.day}): yesterday was ${e.text}`).join('\n');
  return `# Daily Log

An automated journal. A GitHub Action adds one dated entry per day (IST) to \`log/YYYY-MM.md\` with a short summary of the previous day's public GitHub activity and the run that wrote it. It runs twice a day (08:19 and 17:53 IST) and skips if today's entry exists.

## Latest entries

${rows}

_${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} so far. Node, no dependencies; see \`scripts/log.mjs\`._
`;
}

async function main() {
  const now = new Date();
  const today = fmtDay(now);
  const yesterday = fmtDay(new Date(now.getTime() - 86400e3));
  const file = path.join('log', `${today.slice(0, 7)}.md`);
  const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : `# Log ${today.slice(0, 7)}\n`;
  if (!FORCE && existing.includes(`## ${today} (`)) {
    console.log(`Entry for ${today} already exists. Skipping.`);
    return;
  }
  const summary = await yesterdaySummary(yesterday);
  const run = process.env.GITHUB_RUN_ID && process.env.GITHUB_REPOSITORY
    ? `[run ${process.env.GITHUB_RUN_ID}](https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}) (${process.env.GITHUB_EVENT_NAME || 'unknown'}), status: ok`
    : 'local run, status: ok';
  if (FORCE && existing.includes(`## ${today} (`)) {
    console.log(`Entry for ${today} already exists; force requested but entries are append-only. Skipping.`);
    return;
  }
  const entry = `\n## ${today} (${weekday(today)})\n- Yesterday: ${yesterday}, ${summary}\n- Written by ${run}\n`;
  fs.mkdirSync('log', { recursive: true });
  fs.writeFileSync(file, existing.replace(/\n*$/, '\n') + entry, 'utf8');
  fs.writeFileSync('README.md', buildIndex(), 'utf8');
  console.log(`Appended ${today} to ${file}: ${summary}`);
}

main().catch((err) => { console.error(`FAILED: ${err.message}`); process.exit(1); });
