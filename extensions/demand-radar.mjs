/**
 * Pi-Forge Extension: demand-radar.mjs
 * Zero-dependency Pi coding agent extension for live Hacker News Algolia demand scanning
 * with willingness-to-pay (WTP) & forced-migration classification.
 *
 * Install in Pi:
 *   install_pi_extension({ name: "demand_radar", path: "pi-ext-directory/extensions/demand-radar.mjs" })
 */

const CATEGORY_RULES = [
  { tag: "forced_migration", re: /\b(shutdown|shutting down|deprecat|end[- ]of[- ]life|eol|migrat|sunset|discontinu|api change)\b/i },
  { tag: "paywall_escape", re: /\b(paywall|pricing|limit|lock[- ]?in|tier|subscription|alternative to|leaving|ditching)\b/i },
  { tag: "budget_leak", re: /\b(cost|tco|expensive|billing|invoice|lease|burn|spend|cheaper|self[- ]host)\b/i },
  { tag: "tooling_gap", re: /\b(cli|extension|mcp|audit|linter|debugger|benchmark|sdk|workflow|automation)\b/i },
];

export function classifyDemandSignal(title, points = 0, numComments = 0) {
  const text = String(title || "");
  const tags = [];
  for (const rule of CATEGORY_RULES) {
    if (rule.re.test(text)) tags.push(rule.tag);
  }
  if (tags.length === 0) tags.push("general");
  const wtpScore = Math.round((Number(points) || 0) * 0.6 + (Number(numComments) || 0) * 0.9 + (tags[0] !== "general" ? 25 : 0));
  return { primary_tag: tags[0], tags, wtp_score: wtpScore };
}

export default function (pi) {
  pi.registerTool({
    name: "demand_scan_hn",
    label: "Scan HN Demand Signals",
    description:
      "Query live Hacker News Algolia API for recent stories matching a query, classified by WTP/forced-migration/budget-leak urgency.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query (e.g. 'MCP migration', 'API shutdown', 'self-host')" },
        min_points: { type: "number", description: "Minimum HN points (default: 20)" },
        limit: { type: "number", description: "Max results (default: 10, max: 25)" },
      },
      required: ["query"],
    },
    async execute(_toolCallId, params) {
      const minPts = Math.max(0, Math.trunc(Number(params.min_points ?? 20)));
      const limit = Math.min(25, Math.max(1, Math.trunc(Number(params.limit ?? 10))));
      const url = `https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(
        params.query
      )}&tags=story&numericFilters=points>=${minPts}&hitsPerPage=${limit}`;

      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) {
        return {
          content: [{ type: "text", text: `HN Algolia error: HTTP ${res.status}` }],
          details: { ok: false, status: res.status },
        };
      }
      const data = await res.json();
      const signals = (data.hits || []).map((h) => {
        const cls = classifyDemandSignal(h.title, h.points, h.num_comments);
        return {
          objectID: h.objectID,
          title: h.title,
          url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
          hn_url: `https://news.ycombinator.com/item?id=${h.objectID}`,
          points: h.points || 0,
          comments: h.num_comments || 0,
          created_at: h.created_at,
          ...cls,
        };
      });
      signals.sort((a, b) => b.wtp_score - a.wtp_score);
      return {
        content: [{ type: "text", text: JSON.stringify({ ok: true, count: signals.length, signals }, null, 2) }],
        details: { ok: true, count: signals.length, signals },
      };
    },
  });
}
