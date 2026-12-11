import { z } from "zod";
import { uploadedMediaUrlPattern } from "../media-import/uploaded-media.js";

export const educationListIdSchema = z.union([z.literal(""), z.string().uuid()]).optional().default("");
export const optionalEducationTimeSchema = z.union([z.literal(""), z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)]);

const educationUrlSchema = z.union([
  z.literal(""),
  z.string().trim().max(2_000).url().refine((value) => ["http:", "https:"].includes(new URL(value).protocol)),
]);

const optionalEducationDateSchema = z.union([z.literal(""), z.string().date()]);

const educationListSectionSchema = z.enum(["courses", "conferences", "coaching", "workouts"]);

export const educationListCreateSchema = z.object({
  section: educationListSectionSchema,
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).default(""),
}).strict();

const educationLogoUrlSchema = z.union([
  z.literal(""),
  z.string().trim().max(2_000).url().refine((value) => ["http:", "https:"].includes(new URL(value).protocol)),
  z.string().trim().max(2_000).regex(uploadedMediaUrlPattern),
]);

export const courseCreateSchema = z.object({
  title: z.string().trim().min(1).max(160),
  provider: z.string().trim().max(160),
  status: z.enum(["planned", "in_progress", "completed"]),
  logoUrl: educationLogoUrlSchema,
  url: educationUrlSchema,
  description: z.string().trim().max(4_000),
  startedOn: optionalEducationDateSchema,
  completedOn: optionalEducationDateSchema,
  listId: educationListIdSchema,
}).strict().superRefine((course, context) => {
  if (course.startedOn && course.completedOn && course.completedOn < course.startedOn) {
    context.addIssue({ code: "custom", path: ["completedOn"], message: "Дата завершения должна быть не раньше даты начала" });
  }
});

export const conferenceCreateSchema = z.object({
  title: z.string().trim().min(1).max(160),
  logoUrl: educationLogoUrlSchema,
  status: z.enum(["planned", "registered", "attended"]),
  role: z.enum(["attendee", "speaker", "organizer"]),
  format: z.enum(["offline", "online", "hybrid"]),
  location: z.string().trim().max(240),
  url: educationUrlSchema,
  description: z.string().trim().max(4_000),
  startsOn: optionalEducationDateSchema,
  endsOn: optionalEducationDateSchema,
  listId: educationListIdSchema,
}).strict().superRefine((conference, context) => {
  if (conference.startsOn && conference.endsOn && conference.endsOn < conference.startsOn) {
    context.addIssue({ code: "custom", path: ["endsOn"], message: "Дата завершения должна быть не раньше даты начала" });
  }
});

const optionalDurationMinutesSchema = z.union([
  z.literal(""),
  z.coerce.number().int().min(15).max(480),
]);

export const coachingSessionCreateSchema = z.object({
  title: z.string().trim().min(1).max(160),
  coach: z.string().trim().max(160),
  status: z.enum(["scheduled", "completed", "cancelled"]),
  format: z.enum(["online", "offline"]),
  location: z.string().trim().max(240),
  url: educationUrlSchema,
  description: z.string().trim().max(4_000),
  sessionOn: optionalEducationDateSchema,
  sessionTime: optionalEducationTimeSchema,
  durationMinutes: optionalDurationMinutesSchema,
  listId: educationListIdSchema,
}).strict();
