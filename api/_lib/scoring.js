// Configurable scoring engine for Abstract Screening and Hackathon Judging scoreboards.
// Supports:
//   - Configurable criteria, max marks, and weightages
//   - Evaluator score normalization (none | zscore | minmax) so strict/lenient judges don't skew ranks
//   - Configurable tie-breaking rules
//   - Automatic rank assignment (competition ranking: 1, 2, 2, 4)
//   - Strict separation: draft scorecards are NEVER included in rankings or visible to others.

const DEFAULT_ABSTRACT_CRITERIA = [
  { key: "problem",     name: "Problem Understanding & Relevance", max: 4, weight: 1, desc: "How well the solution addresses the problem statement." },
  { key: "innovation",  name: "Innovation & Creativity",           max: 4, weight: 1, desc: "Originality and creative use of technology." },
  { key: "technical",   name: "Technical Implementation",          max: 4, weight: 1, desc: "Architecture, prototype plan, and technical depth." },
  { key: "feasibility", name: "Feasibility & Scalability",         max: 4, weight: 1, desc: "Practicality, cost-effectiveness, and scalability." },
  { key: "impact",      name: "Impact & Effectiveness",            max: 4, weight: 1, desc: "Real-world usefulness and measurable impact." },
  { key: "domain",      name: "Domain Fit",                        max: 5, weight: 1, desc: "Suitability to the selected domain." },
];

const DEFAULT_HACKATHON_CRITERIA = [
  { key: "innovation",   name: "Innovation & Originality",  max: 20, weight: 20, desc: "Novelty of the solution and creative problem-solving." },
  { key: "technical",    name: "Technical Complexity",      max: 25, weight: 25, desc: "Code quality, architecture, engineering depth, and execution." },
  { key: "prototype",    name: "Working Prototype & Demo",  max: 25, weight: 25, desc: "Completeness, reliability, and live demo performance." },
  { key: "ux",           name: "UI/UX & Usability",         max: 15, weight: 15, desc: "Design clarity, accessibility, and user experience." },
  { key: "impact",       name: "Impact & Scalability",      max: 15, weight: 15, desc: "Practical value, real-world adoption, and presentation." },
];

const DEFAULT_TIE_BREAKERS = ["score", "technical", "innovation", "prototype", "impact", "earliest"];

function defaultConfig() {
  return {
    id: "event_config",
    eventName: "ORIGINATE 2.0",
    eventStatus: "registration_open", // registration_open | shortlisting | live | judging | completed
    registrationOpen: true,
    rsvpDeadline: "2027-01-04T23:59:00+05:30",
    submissionDeadline: "2027-01-08T11:30:00+05:30",
    dataRetentionDate: "2027-06-30",
    certificateMinCheckins: 1,
    shortlistPublished: false,
    shortlistPublishedAt: null,
    abstractScoring: {
      criteria: DEFAULT_ABSTRACT_CRITERIA,
      normalization: "none", // none | zscore | minmax
      tieBreakers: ["score", "domain", "innovation", "technical", "earliest"],
      frozen: false,
      frozenAt: null,
      published: false,
      publishedAt: null,
      approvedBy: null,
    },
    hackathonScoring: {
      criteria: DEFAULT_HACKATHON_CRITERIA,
      normalization: "none", // none | zscore | minmax
      tieBreakers: DEFAULT_TIE_BREAKERS,
      frozen: false,
      frozenAt: null,
      published: false,
      publishedAt: null,
      approvedBy: null,
    },
    timeline: [
      { id: "tl-1", day: 1, s: "08:00", e: "10:00", type: "m",  title: "Registration & check-in", note: "Collect ID cards and kits, get on the Wi-Fi." },
      { id: "tl-2", day: 1, s: "10:00", e: "11:00", type: "m",  title: "Inauguration", note: "Opening ceremony." },
      { id: "tl-3", day: 1, s: "11:00", e: "11:30", type: "m",  title: "Problem statement release", note: "Domains open. Hacking starts at 11:30 AM." },
      { id: "tl-4", day: 1, s: "13:00", e: "14:00", type: "b",  title: "Lunch", note: "" },
      { id: "tl-5", day: 1, s: "14:00", e: "15:00", type: "cp", title: "Checkpoint 1", note: "Idea and approach review." },
      { id: "tl-6", day: 1, s: "17:00", e: "18:00", type: "b",  title: "Refreshments", note: "" },
      { id: "tl-7", day: 1, s: "20:00", e: "21:00", type: "b",  title: "Dinner", note: "" },
      { id: "tl-8", day: 1, s: "21:00", e: "22:00", type: "cp", title: "Checkpoint 2", note: "Architecture and first working build." },
      { id: "tl-9", day: 2, s: "01:00", e: "03:00", type: "b",  title: "Night refreshments / break", note: "" },
      { id: "tl-10", day: 2, s: "08:00", e: "09:00", type: "b", title: "Breakfast", note: "" },
      { id: "tl-11", day: 2, s: "09:00", e: "10:00", type: "cp", title: "Checkpoint 3", note: "Progress review and mentor feedback." },
      { id: "tl-12", day: 2, s: "10:00", e: "11:30", type: "m", title: "Final polishing & submissions", note: "Code freeze at 11:30 AM." },
      { id: "tl-13", day: 2, s: "11:30", e: "13:00", type: "cp", title: "Checkpoint 4: Final judging", note: "Demos and pitches to the jury." },
      { id: "tl-14", day: 2, s: "13:00", e: "14:00", type: "b", title: "Lunch", note: "" },
      { id: "tl-15", day: 2, s: "14:00", e: "15:00", type: "m", title: "Valedictory & prize distribution", note: "" },
      { id: "tl-16", day: 2, s: "15:00", e: "16:00", type: "m", title: "Closing ceremony", note: "" },
    ],
  };
}

function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }

function computeWeighted(criteriaScores, criteria) {
  let maxSum = 0, weightedSum = 0, rawSum = 0, weightSum = 0;
  const byKey = {};
  for (const c of criteria) {
    const raw = Math.max(0, Math.min(Number(c.max) || 0, Number(criteriaScores?.[c.key] ?? 0)));
    const w = Number(c.weight) > 0 ? Number(c.weight) : Number(c.max) || 1;
    rawSum += raw;
    maxSum += Number(c.max) || 0;
    weightSum += w;
    weightedSum += (Number(c.max) > 0 ? raw / Number(c.max) : 0) * w;
    byKey[c.key] = raw;
  }
  const normalizedTo100 = weightSum > 0 ? (weightedSum / weightSum) * 100 : 0;
  return { rawSum: round2(rawSum), maxSum: round2(maxSum), weighted100: round2(normalizedTo100), byKey };
}

// Compute per-evaluator mean/std/min/max to normalize strict vs lenient judges
function computeEvaluatorStats(entries, getEvaluatorId, getValue) {
  const groups = new Map();
  for (const e of entries) {
    const id = getEvaluatorId(e);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(getValue(e));
  }
  const stats = new Map();
  let globalMean = 0, globalCount = 0;
  for (const vals of groups.values()) {
    for (const v of vals) { globalMean += v; globalCount++; }
  }
  globalMean = globalCount ? globalMean / globalCount : 0;
  for (const [id, vals] of groups.entries()) {
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const variance = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length;
    const std = Math.sqrt(variance);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    stats.set(id, { mean, std, min, max, count: vals.length, globalMean });
  }
  return stats;
}

function normalizeValue(val, stat, mode) {
  if (!stat || mode === "none" || stat.count < 2) return val;
  if (mode === "zscore") {
    if (stat.std === 0) return stat.globalMean;
    const z = (val - stat.mean) / stat.std;
    return Math.max(0, Math.min(100, round2(stat.globalMean + z * 12)));
  }
  if (mode === "minmax") {
    if (stat.max === stat.min) return stat.globalMean;
    return round2(((val - stat.min) / (stat.max - stat.min)) * 100);
  }
  return val;
}

function assignRanks(rows, tieBreakers, getCriterionAvg, getSortScore, getEarliest) {
  const cmp = (a, b) => {
    for (const tb of (tieBreakers || ["score"])) {
      if (tb === "score" || tb === "total" || tb === "avg") {
        const d = getSortScore(b) - getSortScore(a);
        if (Math.abs(d) > 0.001) return d;
      } else if (tb === "earliest") {
        const ta = getEarliest(a) || "9999";
        const tb2 = getEarliest(b) || "9999";
        if (ta !== tb2) return ta.localeCompare(tb2);
      } else {
        const d = getCriterionAvg(b, tb) - getCriterionAvg(a, tb);
        if (Math.abs(d) > 0.001) return d;
      }
    }
    return String(a.teamId || a.ref || a.teamName).localeCompare(String(b.teamId || b.ref || b.teamName));
  };
  rows.sort(cmp);
  let rank = 1;
  rows.forEach((row, i) => {
    if (i > 0) {
      const prev = rows[i - 1];
      const sameScore = Math.abs(getSortScore(row) - getSortScore(prev)) <= 0.001;
      const sameTies = (tieBreakers || []).filter(tb => !["score", "total", "avg", "earliest"].includes(tb))
        .every(tb => Math.abs(getCriterionAvg(row, tb) - getCriterionAvg(prev, tb)) <= 0.001);
      if (!(sameScore && sameTies)) rank = i + 1;
    }
    row.rank = row.evaluatorCount > 0 ? rank : null;
  });
  return rows;
}

function buildAbstractScoreboard(teams, extraEvals, scoringCfg) {
  const criteria = scoringCfg?.criteria?.length ? scoringCfg.criteria : DEFAULT_ABSTRACT_CRITERIA;
  const mode = scoringCfg?.normalization || "none";
  const maxTotal = criteria.reduce((s, c) => s + (Number(c.max) || 0), 0);

  // Flatten evaluator scores (existing team.evaluation + any multi-evaluator abstract_eval docs)
  const allEntries = [];
  for (const t of teams) {
    if (t.evaluation && Array.isArray(t.evaluation.scores)) {
      const map = {};
      t.evaluation.scores.forEach(s => { map[s.key] = Number(s.score) || 0; });
      const w = computeWeighted(map, criteria);
      allEntries.push({
        teamDocId: t.id,
        evaluatorId: t.evaluation.by || (t.evaluation.manual ? "manual-admin" : "ai-groq"),
        evaluatorName: t.evaluation.by || (t.evaluation.manual ? "Manual Review" : `AI (${t.evaluation.model || "Groq"})`),
        source: t.evaluation.manual ? "manual" : "ai",
        rawTotal: w.rawSum,
        weighted100: w.weighted100,
        scores: w.byKey,
        at: t.evaluation.at,
      });
    }
  }
  for (const ev of (extraEvals || [])) {
    if (ev.status === "draft") continue;
    const w = computeWeighted(ev.scores || {}, criteria);
    allEntries.push({
      teamDocId: ev.teamDocId,
      evaluatorId: ev.evaluatorEmail || ev.evaluatorId,
      evaluatorName: ev.evaluatorName || ev.evaluatorEmail || "Evaluator",
      source: "evaluator",
      rawTotal: w.rawSum,
      weighted100: w.weighted100,
      scores: w.byKey,
      at: ev.submittedAt || ev.updatedAt || ev.createdAt,
    });
  }

  const stats = computeEvaluatorStats(allEntries, e => e.evaluatorId, e => e.weighted100);
  const byTeam = new Map();
  for (const e of allEntries) {
    const normScore = normalizeValue(e.weighted100, stats.get(e.evaluatorId), mode);
    if (!byTeam.has(e.teamDocId)) byTeam.set(e.teamDocId, []);
    byTeam.get(e.teamDocId).push({ ...e, normalizedScore: normScore });
  }

  const rows = teams.map(t => {
    const evs = byTeam.get(t.id) || [];
    const avgRaw = evs.length ? round2(evs.reduce((s, e) => s + e.rawTotal, 0) / evs.length) : 0;
    const totalRaw = round2(evs.reduce((s, e) => s + e.rawTotal, 0));
    const avgWeighted = evs.length ? round2(evs.reduce((s, e) => s + e.weighted100, 0) / evs.length) : 0;
    const finalScore = evs.length ? round2(evs.reduce((s, e) => s + e.normalizedScore, 0) / evs.length) : 0;
    const criteriaAvg = {};
    for (const c of criteria) {
      criteriaAvg[c.key] = evs.length ? round2(evs.reduce((s, e) => s + (e.scores[c.key] || 0), 0) / evs.length) : 0;
    }
    return {
      id: t.id,
      teamId: t.teamId || null,
      ref: t.ref,
      teamName: t.teamName,
      domain: t.domain || "",
      round1: t.round1,
      evaluatorCount: evs.length,
      evaluators: evs.map(e => ({
        evaluatorId: e.evaluatorId,
        evaluatorName: e.evaluatorName,
        source: e.source,
        rawTotal: e.rawTotal,
        weighted100: e.weighted100,
        normalizedScore: e.normalizedScore,
        scores: e.scores,
        at: e.at,
      })),
      totalScore: totalRaw,
      averageScore: avgRaw,
      averagePct: avgWeighted,
      finalScore,
      maxTotal,
      criteriaAvg,
      earliestAt: t.createdAt,
    };
  });

  assignRanks(rows, scoringCfg?.tieBreakers || ["score", "domain", "innovation", "technical", "earliest"],
    (r, k) => r.criteriaAvg[k] || 0,
    r => r.evaluatorCount > 0 ? r.finalScore : -1,
    r => r.earliestAt
  );

  return { criteria, maxTotal, normalization: mode, frozen: !!scoringCfg?.frozen, published: !!scoringCfg?.published, approvedBy: scoringCfg?.approvedBy || null, rows };
}

function buildHackathonScoreboard(teams, scoreDocs, judges, scoringCfg) {
  const criteria = scoringCfg?.criteria?.length ? scoringCfg.criteria : DEFAULT_HACKATHON_CRITERIA;
  const mode = scoringCfg?.normalization || "none";
  const maxTotal = criteria.reduce((s, c) => s + (Number(c.max) || 0), 0);
  const judgeMap = new Map((judges || []).map(j => [j.id, j]));

  // ONLY submitted scorecards count — drafts remain strictly private!
  const submitted = (scoreDocs || []).filter(s => s.status === "submitted").map(s => {
    const w = computeWeighted(s.scores || {}, criteria);
    const j = judgeMap.get(s.judgeId);
    return {
      ...s,
      judgeName: j?.name || s.judgeName || s.judgeEmail || "Judge",
      rawTotal: w.rawSum,
      weighted100: w.weighted100,
      scores: w.byKey,
    };
  });

  const stats = computeEvaluatorStats(submitted, s => s.judgeId || s.judgeEmail, s => s.weighted100);
  const byTeam = new Map();
  for (const s of submitted) {
    const normScore = normalizeValue(s.weighted100, stats.get(s.judgeId || s.judgeEmail), mode);
    if (!byTeam.has(s.teamDocId)) byTeam.set(s.teamDocId, []);
    byTeam.get(s.teamDocId).push({ ...s, normalizedScore: normScore });
  }

  const eligibleTeams = teams.filter(t => t.round1 === "approved" || byTeam.has(t.id));
  const rows = eligibleTeams.map(t => {
    const evs = byTeam.get(t.id) || [];
    const totalRaw = round2(evs.reduce((s, e) => s + e.rawTotal, 0));
    const avgRaw = evs.length ? round2(totalRaw / evs.length) : 0;
    const avgWeighted = evs.length ? round2(evs.reduce((s, e) => s + e.weighted100, 0) / evs.length) : 0;
    const finalScore = evs.length ? round2(evs.reduce((s, e) => s + e.normalizedScore, 0) / evs.length) : 0;
    const criteriaAvg = {};
    for (const c of criteria) {
      criteriaAvg[c.key] = evs.length ? round2(evs.reduce((s, e) => s + (e.scores[c.key] || 0), 0) / evs.length) : 0;
    }
    return {
      id: t.id,
      teamId: t.teamId || null,
      ref: t.ref,
      teamName: t.teamName,
      domain: t.domain || "",
      venueId: t.venueId || null,
      evaluatorCount: evs.length,
      judges: evs.map(e => ({
        scoreId: e.id,
        judgeId: e.judgeId,
        judgeName: e.judgeName,
        rawTotal: e.rawTotal,
        weighted100: e.weighted100,
        normalizedScore: e.normalizedScore,
        scores: e.scores,
        comments: e.comments || "",
        submittedAt: e.submittedAt,
        editCount: (e.history || []).length,
      })),
      totalScore: totalRaw,
      averageScore: avgRaw,
      averagePct: avgWeighted,
      finalScore,
      maxTotal,
      criteriaAvg,
      earliestAt: t.submission?.submittedAt || t.createdAt,
    };
  });

  assignRanks(rows, scoringCfg?.tieBreakers || DEFAULT_TIE_BREAKERS,
    (r, k) => r.criteriaAvg[k] || 0,
    r => r.evaluatorCount > 0 ? r.finalScore : -1,
    r => r.earliestAt
  );

  return { criteria, maxTotal, normalization: mode, tieBreakers: scoringCfg?.tieBreakers || DEFAULT_TIE_BREAKERS, frozen: !!scoringCfg?.frozen, frozenAt: scoringCfg?.frozenAt || null, published: !!scoringCfg?.published, publishedAt: scoringCfg?.publishedAt || null, approvedBy: scoringCfg?.approvedBy || null, rows };
}

module.exports = {
  DEFAULT_ABSTRACT_CRITERIA,
  DEFAULT_HACKATHON_CRITERIA,
  DEFAULT_TIE_BREAKERS,
  defaultConfig,
  computeWeighted,
  buildAbstractScoreboard,
  buildHackathonScoreboard,
  round2,
};
