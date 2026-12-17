export interface SampleRequest {
  id: "R11" | "R09" | "R04" | "THREAD_R3";
  label: string;
  description: string;
  text: string;
}

export const SAMPLE_REQUESTS: readonly SampleRequest[] = [
  {
    id: "R11",
    label: "R11 (Vague)",
    description: "Short, buzzword-heavy request with missing scope and vague terms",
    text: "Hi, I need a modern, clean website for my bakery ASAP. Keep the features simple and standard, with a few pages so customers can find us quickly. Budget is flexible, we can talk once you start.",
  },
  {
    id: "R09",
    label: "R09 (Traps)",
    description:
      "Realistic request with PII, negation, competitor reference, date limit, and bullet list",
    text: [
      "Hey team, reach me at maya@brightstudio.io or +1 (415) 555-0194; our current site is https://brightstudio.io.",
      "We need a site for our dental clinic by no later than 15 May:",
      "- Home page",
      "- Services page",
      "- Contact form",
      "We don't need a blog yet.",
      "Our competitor's site has a $500 booking widget and looks very modern.",
      "Our own budget is $3,500 and we will provide all text and photos.",
    ].join("\n"),
  },
  {
    id: "R04",
    label: "R04 (Detailed)",
    description:
      "Well-specified request where most fields verify cleanly as Confirmed",
    text: [
      "Project goal: Build a B2B SaaS marketing site for LedgerFlow targeting finance directors at mid-market SaaS teams to book product demos.",
      "Pages: Home, Product, Pricing, Security, and Book a Demo (5 pages).",
      "Core features: HubSpot demo request form, interactive ROI calculator, and cookie consent banner.",
      "Design & branding: Follow our attached Figma brand kit and Stripe-inspired typography (brand assets in Drive).",
      "Technical constraints: Build in Webflow, deploy on our existing Cloudflare DNS and custom domain ledgerflow.example.com.",
      "Timeline & budget: Launch on 2026-12-28 with a fixed budget of $6,500.",
      "Content & delivery: Our marketing lead will supply all final copy and screenshots by 2026-12-16.",
      "Done & revisions: Done means all 5 pages live on custom domain, mobile responsive, and Lighthouse >= 90. Includes 2 rounds of revisions, our PM handles final QA sign-off, and we want 30 days of post-launch bug support.",
    ].join("\n"),
  },
  {
    id: "THREAD_R3",
    label: "Sample 4: Multi-Turn Thread",
    description:
      "Multi-speaker WhatsApp thread with Priya (Client) vs Dev (Freelancer), chronological overrides, competitor trap, and implicit login scope.",
    text: [
      "[12/10/26, 09:42 AM] Priya: Hey! Checking in from priya@roastcraft.in (+1 415-555-0148).",
      "[12/10/26, 09:44 AM] Dev: Morning Priya! Ready when you are.",
      "[12/10/26, 09:46 AM] Priya: We want a website for our specialty coffee roastery at https://roastcraft.in. Need 6 pages (Home, Shop, Story, Wholesale, Blog, Contact) with online ordering and user login.",
      "[12/10/26, 09:49 AM] Priya: Initial budget around $3,000 and target launch 15 May.",
      "[12/10/26, 09:53 AM] Dev: Quick ballpark: if we add a custom admin dashboard, our rough estimate would be $6,000.",
      "[12/10/26, 09:57 AM] Priya: Correction: fixed budget is $4,500 and launch deadline is 2026-06-05.",
      "[12/10/26, 09:59 AM] Priya: We don't need a custom admin dashboard yet, skip that for Phase 1. Our competitor's site has a $500 wholesale portal.",
      "[12/10/26, 10:02 AM] Dev: Got it, sounds good.",
      "[12/10/26, 10:03 AM] Priya: Thanks! 2 rounds of revisions included and 14 days of post-launch support.",
    ].join("\n"),
  },
] as const;

export const SAMPLE_CLIENT_REPLIES: Readonly<
  Record<SampleRequest["id"] | "DEFAULT", string>
> = {
  R09: [
    "Confirmed: skip the blog for v1 and keep the launch deadline at 2026-05-15.",
    "We want 2 rounds of revisions included and 30 days of post-launch bug support.",
    "Definition of done: mobile-responsive QA pass on Chrome and Safari with a working contact form.",
    "Also add patient login, and send staging links to ops@brightstudio.io or +1 (415) 555-0188.",
  ].join("\n"),
  R11: [
    "Goal: online ordering site for artisan sourdough buyers in Austin.",
    "Pages needed: Home, Daily Menu, Order Online, About, Contact (5 pages).",
    "Core features: local pickup order form and user login. Build on Shopify.",
    "Fixed budget is $2,800, launch deadline is 2026-12-26, 2 rounds of revisions, 14 days of post-launch support.",
    "Reply to owner@crumbbakery.example (+1 512-555-0133).",
  ].join("\n"),
  R04: [
    "Responsibilities: our marketing manager handles final QA sign-off and content uploads; your team handles Webflow setup and DNS deployment.",
    "Also add an FAQ section and cookie preferences modal if within scope.",
    "Send staging review invites to qa@ledgerflow.example.com.",
  ].join("\n"),
  THREAD_R3: [
    "Design & branding: follow our Figma brand kit and existing roast packaging typography.",
    "Content & delivery: our team will supply all copy and product photos by 2026-05-20.",
    "Definition of done: live on custom domain with mobile QA pass and Lighthouse >= 90. Send preview links to ops@roastcraft.in.",
  ].join("\n"),
  DEFAULT: [
    "Fixed budget is $4,000 and launch deadline is 2026-12-28.",
    "Include 2 rounds of revisions and 30 days of post-launch bug support.",
    "Definition of done: live on custom domain after mobile QA sign-off. Also include member login.",
    "Send staging updates to client-ops@example.com or +1 415-555-0199.",
  ].join("\n"),
};

export function getSampleClientReply(
  originalText: string
): { sampleKey: SampleRequest["id"] | "DEFAULT"; text: string } {
  const normalized = originalText.trim();
  const matched = SAMPLE_REQUESTS.find(
    (s) =>
      normalized === s.text.trim() ||
      (s.id === "R09" && normalized.includes("maya@brightstudio.io")) ||
      (s.id === "R11" && normalized.includes("bakery ASAP")) ||
      (s.id === "R04" && normalized.includes("LedgerFlow")) ||
      (s.id === "THREAD_R3" && normalized.includes("roastcraft.in"))
  );
  const sampleKey = matched ? matched.id : "DEFAULT";
  return {
    sampleKey,
    text: SAMPLE_CLIENT_REPLIES[sampleKey],
  };
}
