import { z } from "zod";
import { educationListIdSchema, optionalEducationTimeSchema } from "../education/entry-schema.js";

const optionalWorkoutDurationSchema = z.union([
  z.literal(""),
  z.coerce.number().int().min(5).max(720),
]);

const optionalWorkoutDistanceSchema = z.union([
  z.literal(""),
  z.coerce.number().positive().max(1_000),
]);

const optionalWorkoutCaloriesSchema = z.union([
  z.literal(""),
  z.coerce.number().int().min(1).max(20_000),
]);

export const workoutSchema = z.object({
  title: z.string().trim().min(1).max(160),
  workoutType: z.enum(["strength", "running", "walking", "cycling", "swimming", "mobility", "team_sport", "other"]),
  status: z.enum(["planned", "completed", "skipped"]),
  workoutOn: z.string().date(),
  startTime: optionalEducationTimeSchema,
  durationMinutes: optionalWorkoutDurationSchema,
  intensity: z.enum(["light", "moderate", "high"]),
  distanceKm: optionalWorkoutDistanceSchema,
  calories: optionalWorkoutCaloriesSchema,
  notes: z.string().trim().max(4_000),
  listId: educationListIdSchema,
}).strict();
