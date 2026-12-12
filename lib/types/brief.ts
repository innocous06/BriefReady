import { z } from "zod";

export const FIELD_IDS = [
  "project_goal_audience",
  "pages_sections",
  "core_features",
  "design_references",
  "technical_constraints",
  "deadline",
  "budget",
  "content_provider",
  "definition_of_done",
  "revisions",
  "responsibilities",
  "post_launch_support",
] as const;

export const FieldIdSchema = z.enum(FIELD_IDS);
export type FieldId = z.infer<typeof FieldIdSchema>;

export const FieldGroupSchema = z.enum([
  "scope_deliverables",
  "commercial_delivery",
]);
export type FieldGroup = z.infer<typeof FieldGroupSchema>;

export const ItemStatusSchema = z.enum([
  "confirmed",
  "unclear",
  "contradiction",
  "missing",
  "na",
  "detected_needs_review",
]);
export type ItemStatus = z.infer<typeof ItemStatusSchema>;

export const ItemPolaritySchema = z.enum(["include", "exclude", "neutral"]);
export type ItemPolarity = z.infer<typeof ItemPolaritySchema>;

export const OffsetReplacementSchema = z.object({
  token: z.string(),
  type: z.enum(["EMAIL", "PHONE", "URL"]),
  original: z.string(),
  origStart: z.number().int().nonnegative(),
  origEnd: z.number().int().nonnegative(),
  maskedStart: z.number().int().nonnegative(),
  maskedEnd: z.number().int().nonnegative(),
});
export type OffsetReplacement = z.infer<typeof OffsetReplacementSchema>;

export const ScanHintSchema = z.object({
  type: z.enum(["date", "money", "number", "vague_term"]),
  text: z.string(),
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  fieldId: FieldIdSchema.optional(),
  normalized: z.string().optional(),
});
export type ScanHint = z.infer<typeof ScanHintSchema>;

export const RawExtractionItemSchema = z.object({
  fieldId: FieldIdSchema,
  value: z.string().min(1),
  polarity: ItemPolaritySchema,
  proposedStatus: z.enum(["confirmed", "unclear"]),
  evidenceSpan: z.string().min(1),
  suggestedQuestion: z.string().optional(),
});
export type RawExtractionItem = z.infer<typeof RawExtractionItemSchema>;

export const RawExtractionPayloadSchema = z.object({
  items: z.array(RawExtractionItemSchema),
});
export type RawExtractionPayload = z.infer<typeof RawExtractionPayloadSchema>;

export const VerifiedItemSchema = z.object({
  id: z.string(),
  fieldId: FieldIdSchema,
  value: z.string(),
  polarity: ItemPolaritySchema,
  status: ItemStatusSchema,
  evidenceSpan: z.string(),
  maskedStart: z.number().int().nonnegative(),
  maskedEnd: z.number().int().nonnegative(),
  origStart: z.number().int().nonnegative(),
  origEnd: z.number().int().nonnegative(),
  contextClause: z.string(),
  flags: z.array(z.string()),
  question: z.string().optional(),
  isOutOfScope: z.boolean().optional(),
  userEdited: z.boolean().optional(),
  originalValue: z.string().optional(),
});
export type VerifiedItem = z.infer<typeof VerifiedItemSchema>;

export const FieldAuditSchema = z.object({
  fieldId: FieldIdSchema,
  status: ItemStatusSchema,
  items: z.array(VerifiedItemSchema),
});
export type FieldAudit = z.infer<typeof FieldAuditSchema>;

export const ClientQuestionSchema = z.object({
  id: z.string(),
  fieldId: FieldIdSchema,
  priority: z.enum(["high", "medium", "low"]),
  status: z.enum([
    "missing",
    "unclear",
    "contradiction",
    "detected_needs_review",
  ]),
  text: z.string(),
  selected: z.boolean(),
});
export type ClientQuestion = z.infer<typeof ClientQuestionSchema>;

export const UncoveredSentenceSchema = z.object({
  text: z.string(),
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
});
export type UncoveredSentence = z.infer<typeof UncoveredSentenceSchema>;

export const BriefAnalysisSchema = z.object({
  mode: z.enum(["hybrid", "fallback"]),
  originalText: z.string(),
  maskedText: z.string(),
  replacements: z.array(OffsetReplacementSchema),
  scanHints: z.array(ScanHintSchema),
  fields: z.record(FieldIdSchema, FieldAuditSchema),
  questions: z.array(ClientQuestionSchema),
  readinessScore: z.number(),
  weightedEarned: z.number(),
  weightedTotal: z.number(),
  uncoveredSentences: z.array(UncoveredSentenceSchema).optional(),
});
export type BriefAnalysis = z.infer<typeof BriefAnalysisSchema>;
