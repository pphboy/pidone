import { z } from "zod";

export const prototypeSlug = z
  .string()
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const prototypePath = z
  .string()
  .max(220)
  .regex(
    /^(?:sessions\/S-[a-zA-Z0-9-]+|tasks\/T-[a-zA-Z0-9-]+)\/attachments\/[a-z0-9]+(?:-[a-z0-9]+)*-v[1-9]\d*\/$/,
  );
export const prototypeReference = z.object({
  type: z.literal("prototype"),
  path: prototypePath,
  title: z.string().trim().min(1).max(200),
});

export const prototypeFileSegment = /^(?!\.)[\p{L}\p{N}_. -]+$/u;

export function isPrototypeAsset(path: string): boolean {
  return path.startsWith("assets/") && /\.(png|jpe?g|webp|svg|gif|woff2)$/i.test(path);
}

export function isPrototypeSubresource(path: string): boolean {
  return (
    path === "style.css" ||
    path === "app.js" ||
    (path.length <= 240 &&
      isPrototypeAsset(path) &&
      path.split("/").every((segment) => prototypeFileSegment.test(segment)))
  );
}

export type PrototypeReference = z.infer<typeof prototypeReference>;
export interface PrototypeInfo {
  taskId?: string;
  files: string[];
  updatedAt: string;
}
