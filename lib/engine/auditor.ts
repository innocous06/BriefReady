import {
  FIELD_IDS,
  type AuditVerdictItem,
  type BriefAnalysis,
  type FieldId,
  type VerifiedItem,
} from "@/lib/types/brief";

const CAPABILITY_AUDITED_FIELDS = new Set<FieldId>([
  "core_features",
  "technical_constraints",
]);

interface ImplicitCapabilityRule {
  tag: string;
  trigger: RegExp;
  isQualified: (contextText: string) => boolean;
  reason: string;
  suggestedQuestion: string;
}

const LANGUAGE_NAME_REGEX =
  /\b(?:english|spanish|french|german|hindi|arabic|japanese|chinese|mandarin|portuguese|italian|dutch|korean|\d+\s+languages?)\b/i;

const TRANSLATION_OWNER_REGEX =
  /\b(?:client\s+(?:will\s+)?provides?|we\s+(?:will\s+)?provide|we\s+supply|client\s+suppl(?:y|ies)|human\s+translation|auto[- ]?translate|deepl|google\s+translate|translation\s+agency|copy\s+supplied)\b/i;

const INTEGRATION_PROVIDER_REGEX =
  /\b(?:hubspot|salesforce|pipedrive|airtable|zapier|zoho|notion|mailchimp|klaviyo|stripe|shopify|quickbooks|xero|slack|calendly|supabase|firebase)\b/i;

const INTEGRATION_DIRECTION_REGEX =
  /\b(?:sync(?:s|ing)?\s+(?:leads|contacts|orders|deals|invoices|users|bookings)|one[- ]?way|two[- ]?way|bi[- ]?directional|push(?:es|ing)?\s+(?:leads|contacts|orders|submissions)|on\s+(?:form\s+)?submission|webhook|read[- ]?only)\b/i;

const IMPLICIT_CAPABILITY_RULES: readonly ImplicitCapabilityRule[] = [
  {
    tag: "auth_login",
    trigger:
      /\b(?:login|log\s*in|sign\s*in|user\s+accounts?|user\s+roles?|authentication|member\s+portal|account\s+system)\b/i,
    isQualified: (ctx) =>
      /\b(?:oauth|google(?:\s+(?:login|auth|sso))?|sso|supabase(?:\s+auth)?|auth0|clerk|magic\s+link|password\s+reset|rbac|role[- ]based|\d+\s+roles?|admin\s+(?:and|&|\/)\s+(?:member|editor|viewer|user|client)|email\s*\/\s*password|2fa|mfa)\b/i.test(
        ctx
      ),
    reason:
      "Mentions authentication or accounts without naming provider, password reset, or role permissions.",
    suggestedQuestion:
      "For authentication, which sign-in methods (e.g., email/password, Google SSO, or magic link), password reset flow, and distinct user roles are needed?",
  },
  {
    tag: "payments_checkout",
    trigger:
      /\b(?:payments?|checkout|billing|subscriptions?|e-?commerce)\b/i,
    isQualified: (ctx) =>
      /\b(?:stripe|razorpay|paypal|shopify|paddle|lemonsqueezy|one[- ]?time|recurring|subscription\s+tiers?|webhook|refund|currency|tax|vat|gst|\d+\s+fixed\s+(?:products?|plans?))\b/i.test(
        ctx
      ),
    reason:
      "Mentions payments or checkout without specifying processor, one-time vs recurring pricing, taxes, or refunds.",
    suggestedQuestion:
      "Which payment provider (e.g., Stripe, Razorpay) should be used, is pricing one-time or recurring subscriptions, and do we need tax/invoice/refund handling?",
  },
  {
    tag: "booking_scheduling",
    trigger:
      /\b(?:booking(?:\s+(?:system|flow|engine|module|portal|calendar))?|appointments?(?:\s+(?:system|scheduling|calendar))?|scheduling(?:\s+system)?)\b/i,
    isQualified: (ctx) =>
      /\b(?:calendly|cal\.com|acuity|google\s+calendar|cancellation|reschedul|timezone|time\s+zone|buffer|deposit|slots?|availability\s+windows?)\b/i.test(
        ctx
      ),
    reason:
      "Mentions booking or scheduling without calendar provider, timezone, buffer, cancellation, or deposit rules.",
    suggestedQuestion:
      "Will booking embed a tool like Calendly/Cal.com or require custom availability rules (timezones, buffer times, cancellation window, or upfront deposit)?",
  },
  {
    tag: "cms_admin",
    trigger:
      /\b(?:cms|admin\s+panel|admin\s+dashboard|dashboard|content\s+management)\b/i,
    isQualified: (ctx) =>
      /\b(?:sanity|contentful|strapi|wordpress|webflow|payload|metrics|kpi|analytics\s+charts?|roles?|permissions?|editable\s+(?:fields?|sections?|pages?))\b/i.test(
        ctx
      ),
    reason:
      "Mentions a CMS or admin dashboard without naming the platform, editable collections, metrics, or user permissions.",
    suggestedQuestion:
      "Which CMS platform is expected (or custom), which exact collections/metrics should be managed inside the admin dashboard, and who gets edit permissions?",
  },
  {
    tag: "multilingual",
    trigger:
      /\b(?:multilingual|multi[- ]?language|translations?|i18n|localized|localisation|localization)\b/i,
    isQualified: (ctx) =>
      LANGUAGE_NAME_REGEX.test(ctx) && TRANSLATION_OWNER_REGEX.test(ctx),
    reason:
      "Mentions multi-language support without naming target languages and who supplies translated copy.",
    suggestedQuestion:
      "Which exact languages are required for launch, and will your team supply translated copy or do you expect automated/agency translation?",
  },
  {
    tag: "third_party_integration",
    trigger:
      /\b(?:crm\s+integration|api\s+integration|erp\s+sync|sync\s+with|third[- ]?party\s+(?:api|integration|sync)|webhooks?\s+integration)\b/i,
    isQualified: (ctx) =>
      INTEGRATION_PROVIDER_REGEX.test(ctx) &&
      INTEGRATION_DIRECTION_REGEX.test(ctx),
    reason:
      "Mentions external CRM/API/ERP sync without naming both the target system and exact synced fields/direction.",
    suggestedQuestion:
      "Which external system (e.g., HubSpot, Salesforce, Airtable) should we integrate with, which data fields sync, and is the sync one-way or two-way?",
  },
  {
    tag: "search_filtering",
    trigger: /\b(?:advanced\s+filters?|filtering|search\s+filters?|search)\b/i,
    isQualified: (ctx) =>
      /\b(?:algolia|typesense|meilisearch|elasticsearch|by\s+(?:category|price|date|location|tag|keyword)|filter(?:ed|ing)?\s+by|search(?:ing|es)?\s+(?:products?|listings?|articles?|posts?|catalog))\b/i.test(
        ctx
      ),
    reason:
      "Mentions search or filtering without defining which entities are indexed or which filter criteria apply.",
    suggestedQuestion:
      "Which exact items should be searchable (e.g., catalog products, blog posts, locations), and which specific filter attributes are required?",
  },
  {
    tag: "other_hidden_scope",
    trigger: /\b(?:real[- ]?time\s+(?:live\s+)?chat|live\s+chat)\b/i,
    isQualified: (ctx) =>
      /\b(?:intercom|crisp|zendesk|tawk\.to|drift|freshchat|widget\s+embed|script\s+embed)\b/i.test(
        ctx
      ),
    reason:
      "Live chat requires real-time socket/presence infrastructure or a third-party widget embed with agent routing rules.",
    suggestedQuestion:
      "Will live chat embed a hosted widget (e.g., Intercom, Crisp) or require custom real-time messaging, history storage, and offline alerts?",
  },
  {
    tag: "other_hidden_scope",
    trigger:
      /\b(?:ai\s+chatbot|rag\s+chatbot|ai\s+assistant|trained\s+on\s+(?:our\s+)?docs|llm\s+chatbot)\b/i,
    isQualified: (ctx) =>
      /\b(?:provider|model|token\s+cap|hallucination|fallback|knowledge\s+base\s+limit)\b/i.test(
        ctx
      ),
    reason:
      "Doc-trained AI chatbots involve ingestion chunking, vector retrieval, hallucination guardrails, model hosting costs, and prompt governance.",
    suggestedQuestion:
      "Which AI provider, document sources, update frequency, usage caps, and accuracy/fallback guardrails are required for the AI chatbot?",
  },
  {
    tag: "other_hidden_scope",
    trigger: /\bmulti[- ]?tenant(?:\s+(?:client\s+)?portal)?\b/i,
    isQualified: (ctx) =>
      /\b(?:isolation|rls|row[- ]?level|per[- ]?tenant|subdomain|sso)\b/i.test(
        ctx
      ),
    reason:
      "Multi-tenant portals require workspace provisioning, strict tenant data isolation, role hierarchies, and billing boundaries.",
    suggestedQuestion:
      "How should tenant accounts be provisioned, how is cross-tenant data isolated (row-level vs. separate schema), and what tenant admin roles are needed?",
  },
  {
    tag: "other_hidden_scope",
    trigger: /\b(?:hipaa|soc\s*2|pci[- ]?dss)\b/i,
    isQualified: (ctx) =>
      /\b(?:baa|signed\s+dpa|vendor\s+vault|form\s+embed|jotform\s+hipaa)\b/i.test(
        ctx
      ),
    reason:
      "Compliance mandates (HIPAA/SOC2/PCI) impose encryption, audit logging, access control, and BAA vendor constraints beyond standard web builds.",
    suggestedQuestion:
      "Which exact compliance controls (hosting BAA, encrypted form vendor embed, retention policy, audit logs) must be audited for sign-off?",
  },
];

export function isAuditableItem(item: VerifiedItem): boolean {
  return (
    item.status === "confirmed" &&
    !item.isSuperseded &&
    item.sourceRole !== "freelancer" &&
    item.sourceRole !== "unknown" &&
    item.userEdited !== true &&
    item.auditorOverriddenByUser !== true &&
    item.isOutOfScope !== true &&
    item.polarity !== "exclude"
  );
}

export function collectAuditableItems(analysis: BriefAnalysis): VerifiedItem[] {
  const result: VerifiedItem[] = [];
  for (const fieldId of FIELD_IDS) {
    const audit = analysis.fields[fieldId];
    if (!audit || audit.status === "na") continue;
    for (const item of audit.items) {
      if (isAuditableItem(item)) {
        result.push(item);
      }
    }
  }
  return result;
}

export function extractLocalAuditClause(item: VerifiedItem): string {
  const base = item.contextClause?.trim() || item.value;
  const subClauses = base.split(
    /,\s*(?:while|whereas|also|and\s+(?:also|require|support|add))\b|;\s*/i
  );
  if (subClauses.length <= 1) {
    return `${item.value} ${item.evidenceSpan} ${base}`;
  }
  const needle = (item.evidenceSpan || item.value).trim().toLowerCase();
  const matched = subClauses.find(
    (part) => needle.length > 0 && part.toLowerCase().includes(needle)
  );
  return `${item.value} ${item.evidenceSpan} ${matched ?? base}`;
}

/**
 * Runs deterministic Pass-2 dependency audit over surviving Pass-1 confirmed items.
 * Used in Offline mode and as fast failover when /api/audit is unavailable.
 */
export function runLocalAuditorPass(
  _originalText: string,
  items: readonly VerifiedItem[]
): AuditVerdictItem[] {
  const verdicts: AuditVerdictItem[] = [];

  for (const item of items) {
    if (!isAuditableItem(item)) {
      continue;
    }

    if (!CAPABILITY_AUDITED_FIELDS.has(item.fieldId)) {
      verdicts.push({
        itemId: item.id,
        verdict: "keep",
        reason: "Explicit non-capability brief commitment verified verbatim.",
      });
      continue;
    }

    // Match triggers ONLY on the item's own value/evidence so sibling items in the same sentence stay independent.
    const itemOwnText = `${item.value} ${item.evidenceSpan}`;
    const clauseContext = extractLocalAuditClause(item);

    const matchedRule = IMPLICIT_CAPABILITY_RULES.find(
      (rule) =>
        rule.trigger.test(itemOwnText) && !rule.isQualified(clauseContext)
    );

    if (matchedRule) {
      verdicts.push({
        itemId: item.id,
        verdict: "downgrade",
        reason: matchedRule.reason,
        assumptionTag: matchedRule.tag,
        suggestedQuestion: matchedRule.suggestedQuestion,
      });
    } else {
      verdicts.push({
        itemId: item.id,
        verdict: "keep",
        reason: "Capability scope includes concrete specifics or clear bounded intent.",
      });
    }
  }

  return verdicts;
}
