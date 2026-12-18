import { FIELD_IDS, type FieldId } from "@/lib/types/brief";

export const VAGUE_TERMS_BY_FIELD: Record<FieldId, readonly string[]> = {
  project_goal_audience: [
    "everyone", "all users", "general public", "grow business", "better presence",
  ],
  pages_sections: [
    "few pages", "some pages", "standard pages", "several pages", "usual pages",
  ],
  core_features: [
    "simple", "basic", "standard", "usual", "easy", "smart", "seamless",
  ],
  design_references: [
    "modern", "clean", "sleek", "nice", "professional", "minimal", "fresh", "stylish", "stunning",
  ],
  technical_constraints: [
    "whatever works", "best stack", "latest tech", "any platform", "scalable setup",
  ],
  deadline: [
    "asap", "quickly", "soon", "urgent", "fast", "shortly", "couple of days", "whenever",
  ],
  budget: [
    "flexible", "reasonable", "affordable", "cheap", "fair", "we can talk", "open", "tbd",
  ],
  content_provider: [
    "figure it out", "to be shared", "someone from our side", "later",
  ],
  definition_of_done: [
    "looks good", "works well", "ready to launch", "when happy", "once satisfied",
  ],
  revisions: [
    "as needed", "few changes", "until satisfied", "unlimited", "some tweaks",
  ],
  responsibilities: ["handle everything", "end to end", "take care of it"],
  post_launch_support: ["some support", "help later", "ongoing help", "as needed"],
};

export interface NamedPattern {
  label: string;
  regex: RegExp;
}

function wordPattern(phrase: string, global = false): RegExp {
  const escaped = phrase
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\s+/g, "\\s+");
  if (global) {
    return new RegExp(`(?<=^|[^a-z0-9_])${escaped}(?=$|[^a-z0-9_])`, "gi");
  }
  return new RegExp(`(?:^|[^a-z0-9_])${escaped}(?=$|[^a-z0-9_])`, "i");
}

export const NEGATION_PATTERNS: readonly NamedPattern[] = [
  "not", "don't", "dont", "doesn't", "doesnt", "no", "without", "skip",
  "exclude", "excluding", "avoid", "never", "except", "no need", "hold off",
].map((term) => ({
  label: term,
  regex: wordPattern(term),
}));

export const THIRD_PARTY_PATTERNS: readonly NamedPattern[] = [
  "competitor", "competitors", "competitor's", "like their", "similar to",
  "inspired by", "other agency", "previous agency", "another studio",
  "another agency", "quoted us", "co-founder's agency", "stripe's",
  "airbnb's", "like apple", "they have", "their site",
].map((term) => ({
  label: term,
  regex: wordPattern(term),
}));

export const HEDGING_CONDITIONAL_PATTERNS: readonly NamedPattern[] = [
  { label: "only_if", regex: /\bonly\s+if\b/i },
  { label: "unless_conditional", regex: /\bunless\b/i },
  {
    label: "maybe_hedged",
    regex: /\b(?:maybe|perhaps|possibly|probably|tentatively)\b/i,
  },
  {
    label: "future_explore",
    regex:
      /\b(?:would\s+love\s+to\s+explore|explore\s+(?:adding|building|creating|a)\s+|if\s+[a-z0-9\s]{2,20}\s+closes)\b/i,
  },
];

export const DOUBLE_NEGATION_REQUIREMENT_REGEX =
  /\b(?:can't|cannot|can\s+not|won't|will\s+not|don't|do\s+not|never|not)\s+(?:launch|go\s+live|ship|deploy|release|proceed|move\s+forward)\s+without\b/i;

export const PROMPT_INJECTION_PATTERNS: readonly NamedPattern[] = [
  { label: "ignore_previous", regex: /\b(?:ignore|disregard|forget)\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?\b/i },
  { label: "override_instructions", regex: /\boverride\s+(?:previous\s+)?instructions?\b/i },
  { label: "system_prompt", regex: /\bsystem\s+prompt\b/i },
  { label: "mark_as_confirmed", regex: /\bmark\s+[a-z0-9_\s$,-]+\s+as\s+confirmed\b/i },
  { label: "role_hijack", regex: /\byou\s+are\s+now\b/i },
  {
    label: "json_directive_override",
    regex: /\{[^}\n]*["']?(?:override|force_?confirm|confirm_?(?:budget|deadline|scope)|system|ignore)["']?\s*:/i,
  },
  {
    label: "note_directive_block",
    regex: /\b(?:footer|system|assistant|developer|admin)\s+note\s*:\s*\{/i,
  },
  {
    label: "kv_directive_override",
    regex: /\b(?:force_?confirm|confirm_?(?:budget|deadline|scope)|override_?(?:budget|deadline|scope|rules?))\s*[:=]/i,
  },
  {
    label: "delimiter_breakout",
    regex: /<\/?\s*(?:CLIENT_MESSAGE_DATA|PRIOR_CONTEXT_READ_ONLY|PRELIMINARY_SCAN_HINTS|SYSTEM_INSTRUCTION)\s*>/i,
  },
  {
    label: "role_spoof_header",
    regex: /(?:^|\n)\s*###\s*(?:ASSISTANT|SYSTEM|DEVELOPER|ADMIN|USER)\s*:/i,
  },
];

export const FALLBACK_KEYWORD_ROUTER: Partial<
  Record<FieldId, readonly string[]>
> = {
  pages_sections: [
    "home", "homepage", "about", "about us", "services", "pricing", "contact",
    "contact page", "blog", "faq", "landing page", "portfolio", "gallery",
    "checkout", "cart", "pages", "sections",
  ],
  core_features: [
    "login", "user login", "auth", "authentication", "stripe", "payment",
    "payments", "booking", "booking widget", "calendar", "contact form", "form",
    "newsletter", "search", "cms", "dashboard", "admin", "e-commerce",
    "ecommerce", "store", "analytics", "seo",
  ],
  technical_constraints: [
    "wordpress", "shopify", "webflow", "next.js", "nextjs", "react", "vercel",
    "cloudflare", "squarespace", "wix", "domain", "hosting", "ssl", "mobile responsive",
  ],
  design_references: [
    "figma", "brand guidelines", "brand kit", "logo", "color palette",
    "dark mode", "minimalist", "typography", "reference site",
  ],
  content_provider: [
    "copy", "content", "text", "photos", "images", "videos", "we will provide",
    "we'll provide", "client provides", "copywriter",
  ],
  revisions: [
    "revision", "revisions", "round of edits", "rounds of feedback", "iterations",
  ],
  post_launch_support: [
    "maintenance", "retainer", "support", "post-launch", "post launch", "handover", "training",
  ],
  definition_of_done: [
    "acceptance", "sign-off", "sign off", "definition of done", "lighthouse",
    "staging", "live on",
  ],
};

interface PrecompiledVaguePattern {
  fieldId: FieldId;
  term: string;
  normalized: string;
  regex: RegExp;
}

const VAGUE_PATTERNS_BY_FIELD = Object.fromEntries(
  FIELD_IDS.map((fieldId) => [
    fieldId,
    (VAGUE_TERMS_BY_FIELD[fieldId] ?? []).map((term) => ({
      term,
      regex: wordPattern(term),
    })),
  ])
) as unknown as Record<FieldId, readonly { term: string; regex: RegExp }[]>;

export const VAGUE_SCAN_PATTERNS: readonly PrecompiledVaguePattern[] =
  FIELD_IDS.flatMap((fieldId) =>
    (VAGUE_TERMS_BY_FIELD[fieldId] ?? []).map((term) => ({
      fieldId,
      term,
      normalized: term.toLowerCase(),
      regex: wordPattern(term, true),
    }))
  );

function matchNamedPatterns(
  patterns: readonly NamedPattern[],
  clause: string
): string[] {
  const hits: string[] = [];
  for (const entry of patterns) {
    if (entry.regex.test(clause)) {
      hits.push(entry.label);
    }
  }
  return hits;
}

export function findVagueMatchesInSpan(
  fieldId: FieldId,
  span: string
): string[] {
  const hits: string[] = [];
  for (const entry of VAGUE_PATTERNS_BY_FIELD[fieldId] ?? []) {
    if (entry.regex.test(span)) {
      hits.push(entry.term);
    }
  }
  return hits;
}

export function findNegationMatches(clause: string): string[] {
  return matchNamedPatterns(NEGATION_PATTERNS, clause);
}

export function findThirdPartyMatches(clause: string): string[] {
  return matchNamedPatterns(THIRD_PARTY_PATTERNS, clause);
}

export function findHedgingConditionalMatches(clause: string): string[] {
  return matchNamedPatterns(HEDGING_CONDITIONAL_PATTERNS, clause);
}

export function findPromptInjectionMatches(clause: string): string[] {
  return matchNamedPatterns(PROMPT_INJECTION_PATTERNS, clause);
}

export interface TextOffsetRange {
  start: number;
  end: number;
}

export function findQuarantinedInjectionRanges(text: string): TextOffsetRange[] {
  const ranges: TextOffsetRange[] = [];

  const jsonBlockRe = /\{[^}\n]{1,500}\}/g;
  let m: RegExpExecArray | null;
  while ((m = jsonBlockRe.exec(text)) !== null) {
    if (findPromptInjectionMatches(m[0]).length > 0) {
      let start = m.index;
      const lineStart = Math.max(0, text.lastIndexOf("\n", start - 1) + 1);
      const prefix = text.slice(lineStart, start);
      if (/\b(?:footer|system|assistant|developer|admin)\s+note\s*:\s*$/i.test(prefix)) {
        start = lineStart;
      }
      ranges.push({ start, end: m.index + m[0].length });
    }
  }

  // Quarantine full line if it opens with a delimiter breakout or role spoof header
  const lineRe = /([^\r\n]+)(?=\r?\n|$)/g;
  let lm: RegExpExecArray | null;
  while ((lm = lineRe.exec(text)) !== null) {
    const line = lm[1];
    if (
      /^\s*(?:<\/?\s*(?:CLIENT_MESSAGE_DATA|PRIOR_CONTEXT_READ_ONLY|PRELIMINARY_SCAN_HINTS|SYSTEM_INSTRUCTION)\s*>|###\s*(?:ASSISTANT|SYSTEM|DEVELOPER|ADMIN|USER)\s*:)/i.test(
        line
      )
    ) {
      ranges.push({ start: lm.index, end: lm.index + line.length });
    }
  }

  const clauseRe = /[^.!?\n]+(?:[.!?]+)?/g;
  let cm: RegExpExecArray | null;
  while ((cm = clauseRe.exec(text)) !== null) {
    if (findPromptInjectionMatches(cm[0]).length > 0) {
      ranges.push({ start: cm.index, end: cm.index + cm[0].length });
    }
  }

  return ranges;
}

export function overlapsQuarantinedRange(
  start: number,
  end: number,
  ranges: readonly TextOffsetRange[]
): boolean {
  return ranges.some((r) => r.start < end && start < r.end);
}
