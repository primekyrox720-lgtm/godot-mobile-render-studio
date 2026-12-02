import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { availableCopilotModels, runCopilot } from "./copilot.server";

const Input = z.object({
  mode: z.enum(["coach", "director"]),
  prompt: z.string().min(1).max(4000),
  scene: z.string().max(200_000),
  assets: z.string().max(50_000),
  model: z.string().max(100).optional(),
  screenshot: z.string().startsWith("data:image/").max(3_000_000).optional(),
});

export const askCopilot = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => Input.parse(d))
  .handler(async ({ data }) => runCopilot(data));

export const getCopilotModels = createServerFn({ method: "GET" }).handler(async () => availableCopilotModels());
