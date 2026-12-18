import { FIELD_IDS, type FieldAudit, type FieldId } from "@/lib/types/brief";

export interface GapChipDefinition {
  id: "hosting_dns" | "ssl_cert" | "basic_seo" | "responsive_qa" | "analytics";
  label: string;
  fieldId: FieldId;
  suppressionPattern: RegExp;
  question: string;
}

const GAP_CHIP_CATALOG: readonly GapChipDefinition[] = [
  {
    id: "hosting_dns",
    label: "Hosting / DNS",
    fieldId: "technical_constraints",
    suppressionPattern:
      /\b(?:hosting|hosted|host|dns|domain|cloudflare|vercel|netlify|aws|cpanel|server|registrar|godaddy|namecheap|deployment|deploy)\b/i,
    question:
      "Where will the site be hosted, and who controls domain DNS records for launch?",
  },
  {
    id: "ssl_cert",
    label: "SSL Certificate",
    fieldId: "technical_constraints",
    suppressionPattern: /\b(?:ssl|tls|https|certificate|cert)\b/i,
    question:
      "Should SSL/HTTPS provisioning be included in launch setup, or handled on your host?",
  },
  {
    id: "basic_seo",
    label: "Basic SEO",
    fieldId: "definition_of_done",
    suppressionPattern:
      /\b(?:seo|meta\s*tags?|open\s*graph|sitemap|search\s+engine|robots\.txt|schema\.org)\b/i,
    question:
      "Do you expect baseline technical SEO (titles, meta tags, Open Graph, sitemap) in v1?",
  },
  {
    id: "responsive_qa",
    label: "Responsive / Browser QA",
    fieldId: "definition_of_done",
    suppressionPattern:
      /\b(?:responsive|mobile[- ]friendly|mobile\s+view|tablet|desktop|cross[- ]browser|browser\s+qa|safari|chrome|breakpoint|breakpoints)\b/i,
    question:
      "Which devices and browsers should be covered in final responsive QA before sign-off?",
  },
  {
    id: "analytics",
    label: "Analytics",
    fieldId: "core_features",
    suppressionPattern:
      /\b(?:analytics|ga4|google\s+analytics|plausible|posthog|mixpanel|umami|tracking|pixel|telemetry)\b/i,
    question:
      "Should analytics or conversion tracking (such as GA4 or Plausible) be set up before launch?",
  },
] as const;

export function detectGapChips(
  originalText: string,
  fields: Record<FieldId, FieldAudit>,
  dismissedIds: readonly string[] = []
): GapChipDefinition[] {
  const dismissedSet = new Set(dismissedIds);
  const corpusParts: string[] = [originalText];

  for (const fieldId of FIELD_IDS) {
    const audit = fields[fieldId];
    if (!audit || audit.status === "na") continue;
    for (const item of audit.items) {
      if (item.status === "na" || item.isSuperseded) continue;
      if (item.value) corpusParts.push(item.value);
      if (item.evidenceSpan) corpusParts.push(item.evidenceSpan);
    }
  }

  const combinedCorpus = corpusParts.join("\n");

  return GAP_CHIP_CATALOG.filter((chip) => {
    if (dismissedSet.has(chip.id)) return false;
    return !chip.suppressionPattern.test(combinedCorpus);
  });
}
