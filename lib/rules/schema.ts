import type { FieldGroup, FieldId } from "@/lib/types/brief";

export type FieldPriority = "high" | "medium" | "low";
export type FieldCardinality = "single" | "multi";

export interface FieldMetadata {
  id: FieldId;
  label: string;
  group: FieldGroup;
  inDeliverablesChecklist: boolean;
  cardinality: FieldCardinality;
  priority: FieldPriority;
  weight: 3 | 2 | 1;
  defaultQuestion: string;
}

export const BRIEF_SCHEMA: readonly FieldMetadata[] = [
  {
    id: "project_goal_audience",
    label: "Project goal and audience",
    group: "scope_deliverables",
    inDeliverablesChecklist: false,
    cardinality: "single",
    priority: "high",
    weight: 3,
    defaultQuestion:
      "What is the main goal of this website, and who is the primary target audience?",
  },
  {
    id: "pages_sections",
    label: "Pages or sections required",
    group: "scope_deliverables",
    inDeliverablesChecklist: true,
    cardinality: "multi",
    priority: "high",
    weight: 3,
    defaultQuestion:
      "Which exact pages or sections should be included in the initial build?",
  },
  {
    id: "core_features",
    label: "Core features and functionality",
    group: "scope_deliverables",
    inDeliverablesChecklist: true,
    cardinality: "multi",
    priority: "high",
    weight: 3,
    defaultQuestion:
      "What specific features or interactive functionality does the site need to support?",
  },
  {
    id: "design_references",
    label: "Design references and branding",
    group: "scope_deliverables",
    inDeliverablesChecklist: true,
    cardinality: "multi",
    priority: "medium",
    weight: 2,
    defaultQuestion:
      "Do you have brand guidelines, logos, or 2 to 3 example websites whose style matches what you want?",
  },
  {
    id: "technical_constraints",
    label: "Technical constraints (CMS, hosting, domain)",
    group: "scope_deliverables",
    inDeliverablesChecklist: true,
    cardinality: "multi",
    priority: "medium",
    weight: 2,
    defaultQuestion:
      "Do you have a preferred platform, CMS, hosting setup, or existing domain we must use?",
  },
  {
    id: "deadline",
    label: "Deadline or launch date",
    group: "commercial_delivery",
    inDeliverablesChecklist: false,
    cardinality: "single",
    priority: "high",
    weight: 3,
    defaultQuestion:
      "What exact target launch date or deadline are you working toward?",
  },
  {
    id: "budget",
    label: "Budget",
    group: "commercial_delivery",
    inDeliverablesChecklist: false,
    cardinality: "single",
    priority: "high",
    weight: 3,
    defaultQuestion:
      "What budget range have you allocated for this project?",
  },
  {
    id: "content_provider",
    label: "Content provider (text, images)",
    group: "commercial_delivery",
    inDeliverablesChecklist: false,
    cardinality: "single",
    priority: "medium",
    weight: 2,
    defaultQuestion:
      "Who will provide the final copy, images, and product/brand assets, and when will they be ready?",
  },
  {
    id: "definition_of_done",
    label: "Definition of done and acceptance",
    group: "commercial_delivery",
    inDeliverablesChecklist: false,
    cardinality: "single",
    priority: "medium",
    weight: 2,
    defaultQuestion:
      "What criteria or sign-off checklist must be met for you to consider the project complete?",
  },
  {
    id: "revisions",
    label: "Number of revisions",
    group: "commercial_delivery",
    inDeliverablesChecklist: false,
    cardinality: "single",
    priority: "medium",
    weight: 2,
    defaultQuestion:
      "How many rounds of design and build revisions should be included in the quote?",
  },
  {
    id: "responsibilities",
    label: "Responsibilities",
    group: "commercial_delivery",
    inDeliverablesChecklist: false,
    cardinality: "multi",
    priority: "low",
    weight: 1,
    defaultQuestion:
      "How should responsibilities (such as QA, SEO setup, analytics, and launch tasks) be split between us?",
  },
  {
    id: "post_launch_support",
    label: "Post-launch support",
    group: "commercial_delivery",
    inDeliverablesChecklist: false,
    cardinality: "single",
    priority: "low",
    weight: 1,
    defaultQuestion:
      "Do you need ongoing post-launch maintenance or support, and if so, for how long?",
  },
] as const;

export const TOTAL_SCHEMA_WEIGHT = BRIEF_SCHEMA.reduce(
  (sum, field) => sum + field.weight,
  0
);

export const FIELD_META_BY_ID: Record<FieldId, FieldMetadata> =
  BRIEF_SCHEMA.reduce(
    (acc, field) => {
      acc[field.id] = field;
      return acc;
    },
    {} as Record<FieldId, FieldMetadata>
  );
