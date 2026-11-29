import { z } from "zod";
import { attachmentLimits } from "./chat.js";

import { prototypeReference } from "./prototype.js";

const variantSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
  label: z.string().trim().min(1).max(200),
  description: z.string().trim().max(500).optional(),
  format: z.enum(["html", "svg", "png", "jpeg", "webp"]),
  prototype: prototypeReference.optional(),
  content: z
    .string()
    .max(Math.ceil(attachmentLimits.imageBytes / 3) * 4).default(""),
});

export const publishPreviewSchema = z
  .object({
    messageId: z
      .string()
      .regex(/^msg-[a-f0-9]+$/)
      .optional(),
    title: z.string().trim().min(1).max(200),
    variants: z.array(variantSchema).min(1).max(20),
    defaultVariantId: variantSchema.shape.id.optional(),
    review: z.boolean().optional(),
  })
  .superRefine(({ variants, defaultVariantId }, context) => {
    const ids = new Set(variants.map((v) => v.id));
    if (
      ids.size !== variants.length ||
      (defaultVariantId && !ids.has(defaultVariantId))
    )
      context.addIssue({
        code: "custom",
        message: "方案标识须唯一，默认方案须属于本预览",
      });
  });

export type PreviewInput = z.input<typeof publishPreviewSchema>;
export type PreviewVariant = z.output<typeof variantSchema> & { digest?: string; reviewed?: boolean };
export interface VisualPreview {
  title: string;
  revision: number;
  defaultVariantId: string;
  variants: PreviewVariant[];
}
export interface PreviewSummary extends Omit<VisualPreview, "variants"> {
  variants: Omit<PreviewVariant, "content">[];
}
