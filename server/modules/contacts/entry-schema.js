import { z } from "zod";
import { uploadedMediaUrlPattern } from "../media-import/uploaded-media.js";

export const contactLinkSchema = z.object({
  label: z.string().trim().min(1).max(40),
  url: z.string().trim().max(2_000).url().refine((value) => ["http:", "https:"].includes(new URL(value).protocol)),
}).strict();

export const contactUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  company: z.string().trim().max(160),
  role: z.string().trim().max(240),
  category: z.string().trim().max(80),
  status: z.string().trim().max(80),
  avatarUrl: z.union([z.literal(""), z.string().trim().regex(uploadedMediaUrlPattern)]).default(""),
  links: z.array(contactLinkSchema).max(12),
  notes: z.string().trim().max(50_000),
}).strict();
