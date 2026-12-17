export interface InputQualityCheck {
  rejected: boolean;
  reason?: string;
}

const KNOWN_SHORT_TECH_TOKENS = new Set([
  "ai",
  "api",
  "ar",
  "asap",
  "aws",
  "b2b",
  "b2c",
  "cms",
  "crm",
  "css",
  "csv",
  "db",
  "dns",
  "dr",
  "erp",
  "faq",
  "hr",
  "hrs",
  "html",
  "http",
  "https",
  "inc",
  "ios",
  "it",
  "jpeg",
  "jpg",
  "js",
  "llc",
  "ltd",
  "ml",
  "mo",
  "mr",
  "ms",
  "mvp",
  "npm",
  "pct",
  "pdf",
  "php",
  "pii",
  "pm",
  "png",
  "pos",
  "pr",
  "qa",
  "rd",
  "roi",
  "saas",
  "sdk",
  "seo",
  "sql",
  "src",
  "ssh",
  "ssl",
  "st",
  "svg",
  "tbd",
  "tls",
  "txt",
  "ui",
  "url",
  "ux",
  "vr",
  "vs",
  "wk",
  "wks",
  "www",
  "xml",
  "yr",
]);

const KEYBOARD_ROWS = [
  "qwertyuiop",
  "asdfghjkl",
  "zxcvbnm",
  "poiuytrewq",
  "lkjhgfdsa",
  "mnbvcxz",
];

const MASKED_PLACEHOLDER_TOKEN = /^\[(?:EMAIL|PHONE|URL)_\d+\]$/i;

function isKeyboardMashOrVowelless(rawToken: string): boolean {
  const cleanToken = rawToken.replace(/^[^a-zA-Z0-9[\]]+|[^a-zA-Z0-9[\]]+$/g, "");
  if (!cleanToken) return false;
  if (MASKED_PLACEHOLDER_TOKEN.test(cleanToken)) return false;

  const letters = cleanToken.replace(/[^a-zA-Z]/g, "").toLowerCase();
  if (letters.length < 2) return false;
  if (KNOWN_SHORT_TECH_TOKENS.has(letters)) return false;

  // Vowelless words of 3+ alpha letters (excluding acronyms above and 'y') indicate gibberish
  if (letters.length >= 3 && !/[aeiouy]/i.test(letters)) {
    return true;
  }

  // Repeated identical characters (e.g., "aaaaaa", "zzzz")
  if (/(.)\1{3,}/.test(letters)) {
    return true;
  }

  // Contiguous 4+ char keyboard-row runs
  if (letters.length >= 4) {
    for (const row of KEYBOARD_ROWS) {
      for (let i = 0; i <= letters.length - 4; i += 1) {
        const chunk = letters.slice(i, i + 4);
        if (row.includes(chunk)) {
          return true;
        }
      }
    }
  }

  // Unusual 6+ consonant cluster without vowels
  if (/[bcdfghjklmnpqrstvwxz]{6,}/i.test(letters)) {
    return true;
  }

  return false;
}

const THREAD_TIMESTAMP_PREFIX_RE =
  /^\s*(?:\[\d{1,4}[\/-]\d{1,2}[\/-]\d{2,4}(?:,|\s)\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?\]|\d{1,4}[\/-]\d{1,2}[\/-]\d{2,4}(?:,|\s)\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?\s*-|\[\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?\])/gm;

/**
 * Rejects empty, too-short (<3 words), symbol-heavy (<50% alphabetic), or keyboard-mash
 * payloads before calling Gemini or generating spurious fallback hits.
 */
export function detectNonProjectInput(text: string): InputQualityCheck {
  const trimmed = text.trim();
  if (!trimmed) {
    return {
      rejected: true,
      reason: "Please paste a client request before analyzing.",
    };
  }

  const normalizedForRatio = trimmed.replace(THREAD_TIMESTAMP_PREFIX_RE, " ").trim();
  const words = normalizedForRatio.split(/\s+/).filter(Boolean);
  if (words.length < 3) {
    return {
      rejected: true,
      reason:
        "Message is too short -- please paste at least 3 words describing the project request.",
    };
  }

  const nonWhitespace = normalizedForRatio.replace(/\s+/g, "");
  const alphaMatches = nonWhitespace.match(/\p{L}/gu) ?? [];
  const alphaRatio =
    nonWhitespace.length > 0 ? alphaMatches.length / nonWhitespace.length : 0;
  if (alphaRatio < 0.5) {
    return {
      rejected: true,
      reason:
        "Input contains fewer than 50% alphabetic characters and does not look like a written project request.",
    };
  }

  const alphaWordTokens = words.filter(
    (w) => /[a-zA-Z]/.test(w) || MASKED_PLACEHOLDER_TOKEN.test(w)
  );
  if (alphaWordTokens.length > 0) {
    const mashCount = alphaWordTokens.filter((w) =>
      isKeyboardMashOrVowelless(w)
    ).length;
    if (mashCount / alphaWordTokens.length >= 0.5) {
      return {
        rejected: true,
        reason:
          "Input appears to contain keyboard-mash or nonsensical text rather than a client request.",
      };
    }
  }

  return { rejected: false };
}
