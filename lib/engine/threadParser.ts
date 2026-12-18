import type {
  MessageTurn,
  SourceRole,
  ThreadSpeaker,
} from "@/lib/types/brief";

export interface ParsedThread {
  isThread: boolean;
  rawText: string;
  turns: MessageTurn[];
  speakers: ThreadSpeaker[];
}

export const SPEC_HEADER_LABELS = new Set<string>([
  "pages",
  "scope",
  "budget",
  "deadline",
  "timeline",
  "goal",
  "features",
  "revisions",
  "hosting",
  "cms",
  "note",
  "notes",
  "subject",
  "done",
  "deliverables",
  "summary",
  "context",
  "design",
  "support",
  "content",
  "tech",
  "stack",
  "requirements",
  "constraints",
  "example",
  "ref",
  "link",
  "url",
  "email",
  "phone",
]);

const COMPOUND_SPEC_WORD_REGEX =
  /\b(?:pages?|sections?|scope|budget|deadline|timeline|goal|goals|features?|revisions?|hosting|cms|notes?|subject|done|deliverables?|summary|context|design|branding|support|content|delivery|tech|technical|stack|requirements?|constraints?|example|ref|links?|urls?|email|phone|pricing|quote|overview|priority|source|risk|decide|slice|extracted|todo|http|https|ftp|mailto|project|core|visual|functional|functionality|target|primary|post|launch|user|client|key|main|additional|expected|accepted|audience|success|criteria|definition|assets|payment|schedule|brand|qa|bug)\b/i;

const STRONG_SPEC_HEADING_NOUN_RE =
  /^(?:goal|goals|feature|features|constraint|constraints|requirement|requirements|deliverable|deliverables|budget|deadline|timeline|revision|revisions|support|scope|pages?|sections?|summary|overview|context|branding|references?|responsibilities|hosting|cms|stack|tech|content|delivery|pricing|quote|notes?|functionality|audience|criteria|schedule)$/i;

const EXPLICIT_FREELANCER_REGEX =
  /\b(?:me|you|freelancer|agency|dev|developer|designer|team|builder|studio|consultant|contractor|pm)\b/i;

const EXPLICIT_CLIENT_REGEX =
  /\b(?:client|customer|founder|owner|buyer|stakeholder)\b/i;

const PROPOSAL_OR_QUOTE_REGEX =
  /\b(?:our\s+(?:rough\s+)?estimate|our\s+quote|we\s+(?:usually\s+)?quote|from\s+our\s+(?:studio|agency|team)\s+side|happy\s+to\s+scope|optional\s+[a-z0-9\s]{0,24}\s+retainer|we\s+(?:can|could)\s+build|we\s+charge|my\s+fee|hourly\s+rate|i\s+recommend\s+we|we\s+suggest)\b/i;

const INTAKE_QUESTION_REGEX =
  /(?:\?|\b(?:what(?:'s|\s+is)\s+your|could\s+you\s+share|can\s+you\s+confirm|which\s+(?:pages?|cms|platform|budget|timeline|date)|do\s+you\s+have\s+a\s+budget|when\s+do\s+you\s+need)\b)/i;

const REQUIREMENT_STATEMENT_REGEX =
  /(?:[$\u20AC\u00A3\u20B9]\s?\d|\b\d+\s+(?:pages?|rounds?|days?|weeks?|months?)\b|\b(?:we\s+need|i\s+need|we\s+want|looking\s+for|our\s+(?:own\s+)?budget|launch\s+(?:by|on)|go\s+live|we(?:'ll|\s+will)\s+provide|don't\s+need|skip\s+)\b)/i;

const WA_BRACKET_RE =
  /^\[(\d{1,4}[\/-]\d{1,2}[\/-]\d{2,4}(?:,|\s)\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?)\]\s+([^:\r\n]{1,50}?)\s*:\s*(.*)$/;

const WA_DASH_RE =
  /^(\d{1,4}[\/-]\d{1,2}[\/-]\d{2,4}(?:,|\s)\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?)\s+-\s+([^:\r\n]{1,50}?)\s*:\s*(.*)$/;

const SLACK_BRACKET_TIME_PREFIX_RE =
  /^\[(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?)\]\s+([^:\r\n]{1,45}?)\s*:\s*(.*)$/;

const SLACK_SPEAKER_BRACKET_RE =
  /^([^\[\]:\r\n]{1,45}?)\s+\[(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?)\]\s*:?\s*(.*)$/;

const SLACK_SPEAKER_PAREN_RE =
  /^([^():\r\n]{1,45}?)\s+\((\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?)\)\s*:?\s*(.*)$/;

const SLACK_BARE_TIME_LINE_RE =
  /^([A-Za-z][A-Za-z0-9 ._-]{0,38})\s{2,}(\d{1,2}:\d{2}(?::\d{2})?\s*(?:[APap][Mm]))\s*$/;

const EMAIL_FROM_RE =
  /^From:\s*([^<\r\n]{1,55}?)(?:\s*<[^>]+>)?\s*$/i;

const EMAIL_ON_WROTE_COMMA_RE =
  /^On\s+(.{3,60}),\s+([^,:\r\n<>]{1,50}?)(?:\s*<[^>]+>)?\s+wrote:\s*$/i;

const EMAIL_ON_WROTE_AT_RE =
  /^On\s+(.{3,60}?\bat\s+\d{1,2}:\d{2}(?:\s*[APap][Mm])?)\s+([^,:\r\n<>]{1,50}?)(?:\s*<[^>]+>)?\s+wrote:\s*$/i;

const PLAIN_SPEAKER_RE =
  /^([A-Za-z][A-Za-z0-9 ._-]{0,35}(?:\s*\([^)\r\n]{1,20}\))?)\s*:\s*(.*)$/;

interface RawTurnDraft {
  speaker: string;
  timestamp?: string;
  start: number;
  end: number;
  bodyStart: number;
  bodyEnd: number;
  bodyLines: string[];
}

function normalizeSpeakerKey(speaker: string): string {
  return speaker.trim().replace(/\s+/g, " ").toLowerCase();
}

export function isSpecLabel(candidate: string): boolean {
  const cleaned = candidate
    .trim()
    .replace(/\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!cleaned) return true;
  if (SPEC_HEADER_LABELS.has(cleaned)) return true;

  // Reject multi-word heading labels composed of spec section keywords (e.g. "Timeline & budget")
  const tokens = cleaned.split(/[\s&/+,]+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 4) return true;
  if (tokens.length >= 2 && tokens.every((t) => COMPOUND_SPEC_WORD_REGEX.test(t))) {
    return true;
  }
  if (tokens.length >= 2 && tokens.some((t) => STRONG_SPEC_HEADING_NOUN_RE.test(t))) {
    return true;
  }
  if (tokens.length === 1 && COMPOUND_SPEC_WORD_REGEX.test(tokens[0])) {
    return true;
  }
  return false;
}

function isValidTimestampedSpeaker(speaker: string): boolean {
  const trimmed = speaker.trim();
  if (!trimmed || trimmed.length > 50) return false;
  if (/^https?$/i.test(trimmed)) return false;
  return true;
}

function isValidPlainSpeaker(speaker: string): boolean {
  const trimmed = speaker.trim();
  if (!trimmed || trimmed.length > 42) return false;
  if (/^[-*\u2022\d$]/.test(trimmed)) return false;
  if (/[$\u20AC\u00A3\u20B9]/.test(trimmed)) return false;
  if (isSpecLabel(trimmed)) return false;
  const wordCount = trimmed.split(/\s+/).length;
  if (wordCount > 4) return false;
  return true;
}

interface HeaderMatch {
  speaker: string;
  timestamp?: string;
  bodyStartRel: number;
  bodyText: string;
}

function matchTurnHeader(line: string): HeaderMatch | null {
  let m = WA_BRACKET_RE.exec(line);
  if (m && isValidTimestampedSpeaker(m[2])) {
    const bodyText = m[3] ?? "";
    const bodyStartRel = line.length - bodyText.length;
    return {
      speaker: m[2].trim(),
      timestamp: m[1].trim(),
      bodyStartRel,
      bodyText,
    };
  }

  m = WA_DASH_RE.exec(line);
  if (m && isValidTimestampedSpeaker(m[2])) {
    const bodyText = m[3] ?? "";
    const bodyStartRel = line.length - bodyText.length;
    return {
      speaker: m[2].trim(),
      timestamp: m[1].trim(),
      bodyStartRel,
      bodyText,
    };
  }

  m = SLACK_BRACKET_TIME_PREFIX_RE.exec(line);
  if (m && isValidTimestampedSpeaker(m[2])) {
    const bodyText = m[3] ?? "";
    const bodyStartRel = line.length - bodyText.length;
    return {
      speaker: m[2].trim(),
      timestamp: m[1].trim(),
      bodyStartRel,
      bodyText,
    };
  }

  m = SLACK_SPEAKER_BRACKET_RE.exec(line);
  if (m && isValidTimestampedSpeaker(m[1])) {
    const bodyText = m[3] ?? "";
    const bodyStartRel = line.length - bodyText.length;
    return {
      speaker: m[1].trim(),
      timestamp: m[2].trim(),
      bodyStartRel,
      bodyText,
    };
  }

  m = SLACK_SPEAKER_PAREN_RE.exec(line);
  if (m && isValidTimestampedSpeaker(m[1])) {
    const bodyText = m[3] ?? "";
    const bodyStartRel = line.length - bodyText.length;
    return {
      speaker: m[1].trim(),
      timestamp: m[2].trim(),
      bodyStartRel,
      bodyText,
    };
  }

  m = SLACK_BARE_TIME_LINE_RE.exec(line);
  if (m && isValidTimestampedSpeaker(m[1]) && !isSpecLabel(m[1])) {
    return {
      speaker: m[1].trim(),
      timestamp: m[2].trim(),
      bodyStartRel: line.length,
      bodyText: "",
    };
  }

  m = EMAIL_ON_WROTE_COMMA_RE.exec(line) ?? EMAIL_ON_WROTE_AT_RE.exec(line);
  if (m && isValidTimestampedSpeaker(m[2])) {
    return {
      speaker: m[2].trim().replace(/^.*<([^>]+)>$/, "$1").trim() || m[2].trim(),
      timestamp: m[1].trim(),
      bodyStartRel: line.length,
      bodyText: "",
    };
  }

  m = EMAIL_FROM_RE.exec(line);
  if (m && isValidTimestampedSpeaker(m[1])) {
    return {
      speaker: m[1].trim(),
      bodyStartRel: line.length,
      bodyText: "",
    };
  }

  m = PLAIN_SPEAKER_RE.exec(line);
  if (m && isValidPlainSpeaker(m[1])) {
    const bodyText = m[2] ?? "";
    const bodyStartRel = line.length - bodyText.length;
    return {
      speaker: m[1].trim(),
      bodyStartRel,
      bodyText,
    };
  }

  return null;
}

function inferDefaultSpeakerRoles(
  drafts: readonly RawTurnDraft[]
): Map<string, SourceRole> {
  const bySpeaker = new Map<
    string,
    {
      displayName: string;
      firstTurnIndex: number;
      turns: string[];
    }
  >();

  drafts.forEach((d, idx) => {
    const key = normalizeSpeakerKey(d.speaker);
    const existing = bySpeaker.get(key);
    const body = d.bodyLines.join("\n").trim();
    if (existing) {
      existing.turns.push(body);
    } else {
      bySpeaker.set(key, {
        displayName: d.speaker,
        firstTurnIndex: idx,
        turns: [body],
      });
    }
  });

  const resolved = new Map<string, SourceRole>();
  const candidates: Array<{
    key: string;
    firstTurnIndex: number;
    reqScore: number;
    questionCount: number;
  }> = [];

  for (const [key, info] of bySpeaker.entries()) {
    if (EXPLICIT_FREELANCER_REGEX.test(info.displayName)) {
      resolved.set(key, "freelancer");
      continue;
    }
    if (EXPLICIT_CLIENT_REGEX.test(info.displayName)) {
      resolved.set(key, "client");
      continue;
    }

    let questionCount = 0;
    let proposalHits = 0;
    let reqScore = 0;

    for (const body of info.turns) {
      if (!body) continue;
      const isProposal = PROPOSAL_OR_QUOTE_REGEX.test(body);
      const isQuestion = INTAKE_QUESTION_REGEX.test(body);
      const isReq = REQUIREMENT_STATEMENT_REGEX.test(body);

      if (isProposal) proposalHits += 1;
      if (isQuestion) questionCount += 1;
      if (isReq && !isQuestion && !isProposal) reqScore += 2;
      else if (isReq && !isProposal) reqScore += 1;
    }

    if (
      proposalHits > 0 ||
      (questionCount > 0 && questionCount >= info.turns.length && reqScore === 0)
    ) {
      resolved.set(key, "freelancer");
      continue;
    }

    candidates.push({
      key,
      firstTurnIndex: info.firstTurnIndex,
      reqScore,
      questionCount,
    });
  }

  const hasExplicitClient = Array.from(resolved.values()).some(
    (r) => r === "client"
  );

  if (!hasExplicitClient && candidates.length > 0) {
    candidates.sort(
      (a, b) =>
        b.reqScore - a.reqScore ||
        a.questionCount - b.questionCount ||
        a.firstTurnIndex - b.firstTurnIndex
    );
    resolved.set(candidates[0].key, "client");
    for (let i = 1; i < candidates.length; i += 1) {
      resolved.set(candidates[i].key, "unknown");
    }
  } else {
    for (const c of candidates) {
      resolved.set(c.key, "unknown");
    }
  }

  return resolved;
}

/**
 * Parses WhatsApp, Slack, plain transcript, and email reply chains into structured turns
 * with strict spec-label filtering so single-speaker requests never misclassify as threads.
 */
export function parseMessageThread(
  rawText: string,
  speakerRoleOverrides?: Readonly<Record<string, SourceRole>>
): ParsedThread {
  if (!rawText || !rawText.trim()) {
    return { isThread: false, rawText, turns: [], speakers: [] };
  }

  const normalizedOverrides = new Map<string, SourceRole>();
  if (speakerRoleOverrides) {
    for (const [k, v] of Object.entries(speakerRoleOverrides)) {
      normalizedOverrides.set(normalizeSpeakerKey(k), v);
    }
  }

  const drafts: RawTurnDraft[] = [];
  const lineRegex = /([^\r\n]*)(\r?\n|$)/g;
  let lineMatch: RegExpExecArray | null;

  while ((lineMatch = lineRegex.exec(rawText)) !== null) {
    if (lineMatch[0].length === 0 && lineRegex.lastIndex >= rawText.length) {
      break;
    }
    const line = lineMatch[1];
    const lineStart = lineMatch.index;
    const lineEnd = lineStart + line.length;

    if (line.trim().length > 0) {
      const header = matchTurnHeader(line);
      if (header) {
        drafts.push({
          speaker: header.speaker,
          timestamp: header.timestamp,
          start: lineStart,
          end: lineEnd,
          bodyStart:
            header.bodyText.length > 0
              ? lineStart + header.bodyStartRel
              : lineEnd,
          bodyEnd: lineEnd,
          bodyLines: header.bodyText.length > 0 ? [header.bodyText] : [],
        });
      } else if (drafts.length > 0) {
        const active = drafts[drafts.length - 1];
        if (active.bodyLines.length === 0 && active.bodyStart === active.end) {
          active.bodyStart = lineStart;
        }
        active.end = lineEnd;
        active.bodyEnd = lineEnd;
        active.bodyLines.push(line);
      }
    } else if (drafts.length > 0) {
      // Blank line between multi-line continuations does not terminate the turn
      const active = drafts[drafts.length - 1];
      active.bodyLines.push("");
    }

    if (lineRegex.lastIndex === rawText.length && lineMatch[2] === "") {
      break;
    }
  }

  const distinctSpeakers = new Set(
    drafts.map((d) => normalizeSpeakerKey(d.speaker))
  );
  const hasTimestamp = drafts.some((d) => Boolean(d.timestamp));
  const isThread =
    drafts.length >= 2 && (hasTimestamp || distinctSpeakers.size >= 2);

  if (!isThread) {
    return { isThread: false, rawText, turns: [], speakers: [] };
  }

  const defaultRoles = inferDefaultSpeakerRoles(drafts);
  const speakerMeta = new Map<
    string,
    { name: string; role: SourceRole; turnCount: number }
  >();

  const turns: MessageTurn[] = drafts.map((draft, idx) => {
    const key = normalizeSpeakerKey(draft.speaker);
    const role =
      normalizedOverrides.get(key) ?? defaultRoles.get(key) ?? "unknown";
    const existingSpeaker = speakerMeta.get(key);
    if (existingSpeaker) {
      existingSpeaker.turnCount += 1;
    } else {
      speakerMeta.set(key, {
        name: draft.speaker,
        role,
        turnCount: 1,
      });
    }

    return {
      id: `T${idx + 1}`,
      index: idx,
      speaker: draft.speaker,
      role,
      timestamp: draft.timestamp,
      rawText: rawText.slice(draft.start, draft.end),
      start: draft.start,
      end: draft.end,
      bodyStart: draft.bodyStart,
      bodyEnd: Math.max(draft.bodyStart, draft.bodyEnd),
      distilled: true,
    };
  });

  return {
    isThread: true,
    rawText,
    turns,
    speakers: Array.from(speakerMeta.values()),
  };
}
