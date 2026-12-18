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

export const SourceRoleSchema = z.enum(["client", "freelancer", "unknown"]);
export type SourceRole = z.infer<typeof SourceRoleSchema>;

export const AuditorVerdictValueSchema = z.enum(["keep", "downgrade"]);
export type AuditorVerdictValue = z.infer<typeof AuditorVerdictValueSchema>;

export const AuditorSourceSchema = z.enum(["hybrid", "local"]);
export type AuditorSource = z.infer<typeof AuditorSourceSchema>;

export const AuditorBackendSchema = z.enum(["decision2", "flash-lite", "local"]);
export type AuditorBackend = z.infer<typeof AuditorBackendSchema>;

export const MessageTurnSchema = z.object({
  id: z.string(),
  index: z.number().int().nonnegative(),
  speaker: z.string(),
  role: SourceRoleSchema,
  timestamp: z.string().optional(),
  rawText: z.string(),
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  bodyStart: z.number().int().nonnegative().optional(),
  bodyEnd: z.number().int().nonnegative().optional(),
  distilled: z.boolean().optional(),
});
export type MessageTurn = z.infer<typeof MessageTurnSchema>;

export const ThreadSpeakerSchema = z.object({
  name: z.string(),
  role: SourceRoleSchema,
  turnCount: z.number().int().nonnegative(),
});
export type ThreadSpeaker = z.infer<typeof ThreadSpeakerSchema>;

export const ThreadSummarySchema = z.object({
  isThread: z.boolean(),
  speakers: z.array(ThreadSpeakerSchema),
  turns: z.array(MessageTurnSchema),
  distilled: z.boolean(),
  originalCharCount: z.number().int().nonnegative(),
  distilledCharCount: z.number().int().nonnegative(),
  omittedChatterCount: z.number().int().nonnegative(),
  omittedOverflowCount: z.number().int().nonnegative(),
});
export type ThreadSummary = z.infer<typeof ThreadSummarySchema>;

export const AuditVerdictItemSchema = z.object({
  itemId: z.string().min(1),
  verdict: AuditorVerdictValueSchema,
  reason: z.string(),
  assumptionTag: z.string().optional(),
  suggestedQuestion: z.string().optional(),
  auditorConfidence: z.number().min(0).max(1).optional(),
});
export type AuditVerdictItem = z.infer<typeof AuditVerdictItemSchema>;

export const AuditorSummarySchema = z.object({
  status: z.enum(["idle", "running", "done", "local_fallback", "skipped"]),
  source: AuditorSourceSchema.optional(),
  backend: AuditorBackendSchema.optional(),
  checkedCount: z.number().int().nonnegative(),
  downgradedCount: z.number().int().nonnegative(),
  keptCount: z.number().int().nonnegative(),
  durationMs: z.number().nonnegative().optional(),
  notice: z.string().optional(),
});
export type AuditorSummary = z.infer<typeof AuditorSummarySchema>;

export const MergeDiffActionSchema = z.enum([
  "promoted",
  "appended",
  "superseded",
  "flagged",
  "locked",
  "unchanged",
]);
export type MergeDiffAction = z.infer<typeof MergeDiffActionSchema>;

export const MergeDiffEntrySchema = z.object({
  fieldId: FieldIdSchema,
  beforeStatus: ItemStatusSchema,
  afterStatus: ItemStatusSchema,
  beforeValue: z.string().optional(),
  afterValue: z.string().optional(),
  sourceMessageId: z.string(),
  lockedByUserEdit: z.boolean().optional(),
  action: MergeDiffActionSchema.optional(),
  newItemIds: z.array(z.string()).optional(),
});
export type MergeDiffEntry = z.infer<typeof MergeDiffEntrySchema>;

export const AnalysisModeSchema = z.enum(["hybrid", "fallback"]);
export type AnalysisMode = z.infer<typeof AnalysisModeSchema>;

export const MergedMessageRecordSchema = z.object({
  id: z.string(),
  label: z.string(),
  originalText: z.string(),
  maskedText: z.string(),
  replacements: z.array(OffsetReplacementSchema),
  mode: AnalysisModeSchema,
  createdAt: z.number(),
});
export type MergedMessageRecord = z.infer<typeof MergedMessageRecordSchema>;

export const MergeHistoryEntrySchema = z.object({
  messageId: z.string(),
  appliedAt: z.number(),
  beforeReadiness: z.number(),
  afterReadiness: z.number(),
  deltaPoints: z.number(),
  diffs: z.array(MergeDiffEntrySchema),
  retiredQuestionIds: z.array(z.string()),
  retiredQuestionTexts: z.array(z.string()),
  lockedFieldIds: z.array(FieldIdSchema),
  newlyConfirmedCount: z.number().int().nonnegative(),
});
export type MergeHistoryEntry = z.infer<typeof MergeHistoryEntrySchema>;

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
  sourceMessageId: z.string().optional(),
  sourceSpeaker: z.string().optional(),
  sourceRole: SourceRoleSchema.optional(),
  isSuperseded: z.boolean().optional(),
  supersededByMessageId: z.string().optional(),
  preAuthorityStatus: ItemStatusSchema.optional(),
  preAuditStatus: ItemStatusSchema.optional(),
  auditorVerdict: AuditorVerdictValueSchema.optional(),
  auditorReason: z.string().optional(),
  auditorSource: AuditorSourceSchema.optional(),
  auditorConfidence: z.number().min(0).max(1).optional(),
  auditorBackend: AuditorBackendSchema.optional(),
  auditorOverriddenByUser: z.boolean().optional(),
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
  mode: AnalysisModeSchema,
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
  auditor: AuditorSummarySchema.optional(),
  thread: ThreadSummarySchema.optional(),
  messages: z.array(MergedMessageRecordSchema).optional(),
  mergeHistory: z.array(MergeHistoryEntrySchema).optional(),
});
export type BriefAnalysis = z.infer<typeof BriefAnalysisSchema>;
