// robots.txt: which paths a site asks automated visitors not to open.
// Google's rules: the group for the most specific user-agent (here always "*"), longest matching
// rule wins, Allow wins a tie, "*" matches anything and "$" ends the path. Matching is case-sensitive.

function parseRobots(text) {
  const groups = []; // { agents: [], rules: [{ allow, path }] }
  let cur = null;
  let lastWasAgent = false;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const field = m[1].toLowerCase();
    const value = m[2].trim();
    if (field === 'user-agent') {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (cur && (field === 'allow' || field === 'disallow') && value) cur.rules.push({ allow: field === 'allow', path: value });
  }
  const rules = groups.filter((g) => g.agents.includes('*')).flatMap((g) => g.rules);
  return { rules: rules.map((r) => ({ ...r, re: toRegex(r.path) })) };
}

function toRegex(rule) {
  const end = rule.endsWith('$');
  const body = (end ? rule.slice(0, -1) : rule).split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${body}${end ? '$' : ''}`);
}

// pathAndQuery: "/Job/x.htm?fromAge=1". True when no rule forbids it.
function allowed(robots, pathAndQuery) {
  let best = null;
  for (const r of robots.rules) {
    if (!r.re.test(pathAndQuery)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
  }
  return !best || best.allow;
}

// The rule that decides, for log lines.
function decidingRule(robots, pathAndQuery) {
  let best = null;
  for (const r of robots.rules) if (r.re.test(pathAndQuery) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
  return best ? `${best.allow ? 'Allow' : 'Disallow'}: ${best.path}` : null;
}

module.exports = { parseRobots, allowed, decidingRule };
