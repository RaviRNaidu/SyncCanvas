import { z } from "zod";

export const HEALTH_PATH = "/api/v1/health";
const ServiceStatusSchema = z.enum(["up", "down"]);

export const HealthResponseSchema = z.strictObject({
  status: z.enum(["ready", "unavailable"]),
  checks: z.strictObject({
    postgres: ServiceStatusSchema,
    redis: ServiceStatusSchema,
  }),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;
export type ServiceStatus = z.infer<typeof ServiceStatusSchema>;
