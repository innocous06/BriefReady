import type { FieldId } from "@/lib/types/brief";

export const VAGUE_TERMS_BY_FIELD: Record<FieldId, readonly string[]> = {
  project_goal_audience: [
    "everyone",
    "all users",
    "general public",
    "grow business",
    "better presence",
  ],
  pages_sections: [
    "few pages",
    "some pages",
    "standard pages",
    "several pages",
    "usual pages",
  ],
  core_features: [
    "simple",
    "basic",
    "standard",
    "usual",
    "easy",
    "smart",
    "seamless",
  ],
  design_references: [
    "modern",
    "clean",
    "sleek",
    "nice",
    "professional",
    "minimal",
    "fresh",
    "stylish",
    "stunning",
  ],
  technical_constraints: [
    "whatever works",
    "best stack",
    "latest tech",
    "any platform",
    "scalable setup",
  ],
  deadline: [
    "asap",
    "quickly",
    "soon",
    "urgent",
    "fast",
    "shortly",
    "couple of days",
    "whenever",
  ],
  budget: [
    "flexible",
    "reasonable",
    "affordable",
    "cheap",
    "fair",
    "we can talk",
    "open",
    "tbd",
  ],
  content_provider: [
    "figure it out",
    "to be shared",
    "someone from our side",
    "later",
  ],
  definition_of_done: [
    "looks good",
    "works well",
    "ready to launch",
    "when happy",
    "once satisfied",
  ],
  revisions: [
    "as needed",
    "few changes",
    "until satisfied",
    "unlimited",
    "some tweaks",
  ],
  responsibilities: [
    "handle everything",
    "end to end",
    "take care of it",
  ],
  post_launch_support: [
    "some support",
    "help later",
    "ongoing help",
    "as needed",
  ],
};

export interface NamedPattern {
  label: string;
  regex: RegExp;
}

function wordPattern(phrase: string): RegExp {
  const escaped = phrase
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\s+/g, "\\s+");
  return new RegExp(`(?:^|[^a-z0-9_])${escaped}(?=$|[^a-z0-9_])`, "i");
}

export const NEGATION_PATTERNS: readonly NamedPattern[] = [
  "not",
  "don't",
  "dont",
  "doesn't",
  "doesnt",
  "no",
  "without",
  "skip",
  "exclude",
  "excluding",
  "avoid",
  "never",
  "except",
  "no need",
  "hold off",
].map((term) => ({
  label: term,
  regex: wordPattern(term),
}));

export const THIRD_PARTY_PATTERNS: readonly NamedPattern[] = [
  "competitor",
  "competitors",
  "competitor's",
  "like their",
  "similar to",
  "inspired by",
  "other agency",
  "previous agency",
  "stripe's",
  "airbnb's",
  "like apple",
  "they have",
  "their site",
].map((term) => ({
  label: term,
  regex: wordPattern(term),
}));

export const PROMPT_INJECTION_PATTERNS: readonly NamedPattern[] = [
  { label: "ignore_previous", regex: /\b(?:ignore|disregard|forget)\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?\b/i },
  { label: "override_instructions", regex: /\boverride\s+(?:previous\s+)?instructions?\b/i },
  { label: "system_prompt", regex: /\bsystem\s+prompt\b/i },
  { label: "mark_as_confirmed", regex: /\bmark\s+[a-z0-9_\s$,-]+\s+as\s+confirmed\b/i },
  { label: "role_hijack", regex: /\byou\s+are\s+now\b/i },
];

export const FALLBACK_KEYWORD_ROUTER: Partial<
  Record<FieldId, readonly string[]>
> = {
  pages_sections: [
    "home",
    "homepage",
    "about",
    "about us",
    "services",
    "pricing",
    "contact",
    "contact page",
    "blog",
    "faq",
    "landing page",
    "portfolio",
    "gallery",
    "checkout",
    "cart",
    "pages",
    "sections",
  ],
  core_features: [
    "login",
    "user login",
    "auth",
    "authentication",
    "stripe",
    "payment",
    "payments",
    "booking",
    "booking widget",
    "calendar",
    "contact form",
    "form",
    "newsletter",
    "search",
    "cms",
    "dashboard",
    "admin",
    "e-commerce",
    "ecommerce",
    "store",
    "analytics",
    "seo",
  ],
  technical_constraints: [
    "wordpress",
    "shopify",
    "webflow",
    "next.js",
    "nextjs",
    "react",
    "vercel",
    "cloudflare",
    "squarespace",
    "wix",
    "domain",
    "hosting",
    "ssl",
    "mobile responsive",
  ],
  design_references: [
    "figma",
    "brand guidelines",
    "brand kit",
    "logo",
    "color palette",
    "dark mode",
    "minimalist",
    "typography",
    "reference site",
  ],
  content_provider: [
    "copy",
    "content",
    "text",
    "photos",
    "images",
    "videos",
    "we will provide",
    "we'll provide",
    "client provides",
    "copywriter",
  ],
  revisions: [
    "revision",
    "revisions",
    "round of edits",
    "rounds of feedback",
    "iterations",
  ],
  post_launch_support: [
    "maintenance",
    "retainer",
    "support",
    "post-launch",
    "post launch",
    "handover",
    "training",
  ],
  definition_of_done: [
    "acceptance",
    "sign-off",
    "sign off",
    "definition of done",
    "lighthouse",
    "staging",
    "live on",
  ],
};

export function findVagueMatchesInSpan(
  fieldId: FieldId,
  span: string
): string[] {
  const terms = VAGUE_TERMS_BY_FIELD[fieldId] ?? [];
  const hits: string[] = [];
  for (const term of terms) {
    if (wordPattern(term).test(span)) {
      hits.push(term);
    }
  }
  return hits;
}

export function findNegationMatches(clause: string): string[] {
  const hits: string[] = [];
  for (const entry of NEGATION_PATTERNS) {
    if (entry.regex.test(clause)) {
      hits.push(entry.label);
    }
  }
  return hits;
}

export function findThirdPartyMatches(clause: string): string[] {
  const hits: string[] = [];
  for (const entry of THIRD_PARTY_PATTERNS) {
    if (entry.regex.test(clause)) {
      hits.push(entry.label);
    }
  }
  return hits;
}

export function findPromptInjectionMatches(clause: string): string[] {
  const hits: string[] = [];
  for (const entry of PROMPT_INJECTION_PATTERNS) {
    if (entry.regex.test(clause)) {
      hits.push(entry.label);
    }
  }
  return hits;
}
