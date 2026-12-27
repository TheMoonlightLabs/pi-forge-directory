/**
 * Pi-Forge Extension: demand-radar.mjs
 * Zero-dependency Pi coding agent extension that registers `demand_scan_hn`
 * to query Hacker News (Algolia API) for recent stories and classify/rank
 * willingness-to-pay (WTP) and urgency demand signals.
 *
 * Install in Pi:
 *   install_pi_extension({ name: "demand_radar", path: "pi-ext-directory/extensions/demand-radar.mjs" })
 */

const SIGNAL_RULES = [
  {
    tag: "forced_migration",
    weight: 40,
    regex: /\b(?:shutdown|shut\s*down|deprecat\w*|migrat\w*|sunset\w*|end[\s-]of[\s-]life)\b/i,
  },
  {
    tag: "paywall_escape",
    weight: 30,
    regex: /\b(?:paywall\w*|pricing|price\s+hike\w*|rate\s*limit\w*|limit\w*)\b/i,
  },
  {
    tag: "budget_leak",
    weight: 30,
    regex: /\b(?:cost\w*|tco|expensive|billing|overcharg\w*|invoice\w*)\b/i,
  },
  {
    tag: "tooling_gap",
    weight: 20,
    regex: /\b(?:cli|extension\w*|mcp|audit\w*)\b/i,
  },
];

/**
 * Pure helper classifying an HN story into WTP/urgency demand tags and urgency score.
 */
export function classifyDemandSignal(title, points = 0, numComments = 0) {
  const text = String(title ?? "");
  const pts = Number.isFinite(Number(points)) ? Math.max(0, Number(points)) : 0;
  const comments = Number.isFinite(Number(numComments)) ? Math.max(0, Number(numComments)) : 0;

  const matched = [];
  let baseWeight = 5;

  for (const rule of SIGNAL_RULES) {
    if (rule.regex.test(text)) {
      if (matched.length === 0) {
        baseWeight = rule.weight;
      }
      matched.push(rule.tag);
    }
  }

  const tags = matched.length > 0 ? matched : ["general"];
  const tag = tags[0];
  const multiTagBonus = matched.length > 1 ? (matched.length - 1) * 5 : 0;
  const engagement = Math.min(pts, 1000) * 0.1 + Math.min(comments, 500) * 0.15;
  const urgency_score = Math.round((baseWeight + multiTagBonus + engagement) * 100) / 100;

  return {
    tag,
    tags,
    urgency_score,
    wtp_signal: tag !== "general",
    points: pts,
    num_comments: comments,
  };
}

/**
 * Convert raw Algolia HN hits into a sorted array of ranked demand signals.
 */
export function rankDemandSignals(hits) {
  if (!Array.isArray(hits)) return [];
  const items = hits
    .filter((h) => h && typeof h === "object" && (h.title || h.story_title))
    .map((h) => {
      const title = String(h.title || h.story_title || "").trim();
      const points = Number.isFinite(Number(h.points)) ? Math.max(0, Number(h.points)) : 0;
      const numComments = Number.isFinite(Number(h.num_comments))
        ? Math.max(0, Number(h.num_comments))
        : 0;
      const cls = classifyDemandSignal(title, points, numComments);
      const objectId = h.objectID ? String(h.objectID) : null;
      const hnUrl = objectId ? `https://news.ycombinator.com/item?id=${encodeURIComponent(objectId)}` : null;
      const storyUrl =
        typeof h.url === "string" && /^https?:\/\//i.test(h.url) ? h.url : hnUrl;

      return {
        object_id: objectId,
        title,
        url: storyUrl,
        hn_url: hnUrl,
        author: typeof h.author === "string" ? h.author : null,
        created_at: typeof h.created_at === "string" ? h.created_at : null,
        points: cls.points,
        num_comments: cls.num_comments,
        tag: cls.tag,
        tags: cls.tags,
        urgency_score: cls.urgency_score,
        wtp_signal: cls.wtp_signal,
      };
    });

  items.sort((a, b) => {
    if (b.urgency_score !== a.urgency_score) return b.urgency_score - a.urgency_score;
    if (b.points !== a.points) return b.points - a.points;
    return b.num_comments - a.num_comments;
  });

  return items.map((item, idx) => ({ rank: idx + 1, ...item }));
}

export default function (pi) {
  pi.registerTool({
    name: "demand_scan_hn",
    label: "Scan HN Demand Signals",
    description:
      "Query Hacker News (Algolia search_by_date) for recent stories and return a ranked JSON array of classified WTP/urgency demand signals.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search query for Hacker News stories (e.g. 'deprecated', 'pricing', 'mcp')",
        },
        min_points: {
          type: "number",
          description: "Minimum HN story points threshold (default: 20)",
        },
        limit: {
          type: "number",
          description: "Maximum number of ranked signals to return, 1-50 (default: 10)",
        },
      },
      required: ["query"],
    },
    async execute(_toolCallId, params) {
      const query = String(params?.query ?? "").trim();
      if (!query) {
        const err = { ok: false, error: "query must be a non-empty string" };
        return {
          content: [{ type: "text", text: JSON.stringify(err, null, 2) }],
          details: err,
        };
      }

      const rawMin = params?.min_points === undefined ? 20 : Number(params.min_points);
      const minPoints = Number.isFinite(rawMin) && rawMin >= 0 ? Math.floor(rawMin) : 20;

      const rawLimit = params?.limit === undefined ? 10 : Number(params.limit);
      const limit = Number.isFinite(rawLimit)
        ? Math.min(50, Math.max(1, Math.floor(rawLimit)))
        : 10;

      const apiUrl =
        `https://hn.algolia.com/api/v1/search_by_date` +
        `?query=${encodeURIComponent(query)}` +
        `&tags=story` +
        `&numericFilters=points>=${minPoints}` +
        `&hitsPerPage=${limit}`;

      try {
        const res = await fetch(apiUrl, {
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) {
          const err = { ok: false, error: `HN Algolia HTTP ${res.status}` };
          return {
            content: [{ type: "text", text: JSON.stringify(err, null, 2) }],
            details: err,
          };
        }
        const data = await res.json();
        const ranked = rankDemandSignals(data?.hits || []).slice(0, limit);
        return {
          content: [{ type: "text", text: JSON.stringify(ranked, null, 2) }],
          details: ranked,
        };
      } catch (err) {
        const out = { ok: false, error: `HN Algolia fetch failed: ${err.message}` };
        return {
          content: [{ type: "text", text: JSON.stringify(out, null, 2) }],
          details: out,
        };
      }
    },
  });
}
