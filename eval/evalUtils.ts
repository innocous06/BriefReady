import fs from "node:fs";
import path from "node:path";
import { deriveFieldStatus } from "../lib/engine/guards";
import type { BriefAnalysis, FieldId } from "../lib/types/brief";

export interface SimulatedEdit {
  fieldId: FieldId;
  value?: string;
  valueMatch?: string;
  editType: "userEdited" | "auditorOverriddenByUser";
}

export function loadDevVars(): void {
  const devVarsPath = path.resolve(process.cwd(), ".dev.vars");
  if (!fs.existsSync(devVarsPath)) return;
  const content = fs.readFileSync(devVarsPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    const value = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
    if (key && !(key in process.env)) {
      process.env[key] = value;
    }
  }
}

export function computeAvg(nums: readonly number[]): number {
  if (nums.length === 0) return 0;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

export function computeP95(nums: readonly number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[idx];
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function applySimulatedEdits(
  analysis: BriefAnalysis,
  edits: readonly SimulatedEdit[] | undefined
): BriefAnalysis {
  if (!edits || edits.length === 0) return analysis;
  const nextFields = { ...analysis.fields };

  for (const edit of edits) {
    const field = nextFields[edit.fieldId];
    let updatedItems = [...field.items];

    if (edit.editType === "userEdited" && edit.value) {
      if (updatedItems.length > 0) {
        const first = updatedItems[0];
        updatedItems[0] = {
          ...first,
          value: edit.value,
          status: "confirmed",
          polarity: "include",
          isOutOfScope: false,
          flags: first.flags.filter(
            (f) => f !== "fallback_mode" && !f.startsWith("vague_term:")
          ),
          userEdited: true,
          originalValue: first.originalValue ?? first.value,
        };
      } else {
        updatedItems = [
          {
            id: `manual_${edit.fieldId}`,
            fieldId: edit.fieldId,
            value: edit.value,
            polarity: "include",
            status: "confirmed",
            evidenceSpan: "",
            maskedStart: 0,
            maskedEnd: 0,
            origStart: 0,
            origEnd: 0,
            contextClause: "Manual user edit",
            flags: ["manual_user_entry"],
            userEdited: true,
            isOutOfScope: false,
          },
        ];
      }
    } else if (edit.editType === "auditorOverriddenByUser") {
      const needle = (edit.valueMatch ?? "").toLowerCase();
      let matched = false;
      updatedItems = updatedItems.map((item) => {
        if (
          !matched &&
          (!needle ||
            item.value.toLowerCase().includes(needle) ||
            item.evidenceSpan.toLowerCase().includes(needle))
        ) {
          matched = true;
          return {
            ...item,
            status: "confirmed",
            polarity: "include",
            isOutOfScope: false,
            userEdited: true,
            auditorOverriddenByUser: true,
          };
        }
        return item;
      });
    }

    nextFields[edit.fieldId] = {
      fieldId: edit.fieldId,
      status: deriveFieldStatus(updatedItems),
      items: updatedItems,
    };
  }

  return {
    ...analysis,
    fields: nextFields,
  };
}
