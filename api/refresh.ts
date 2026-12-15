import { handleSchedule } from "@vercel/schedules";
import { z } from "zod";

const HookAcceptance = z.object({
  job: z.object({
    id: z.string().trim().min(1),
    state: z.literal("PENDING"),
  }),
});

export const POST = handleSchedule(async () => {
  const hook = process.env.DEPLOY_HOOK_URL;
  if (process.env.VERCEL_ENV !== "production" || !hook?.trim()) {
    throw new Error("Production deploy hook is not configured.");
  }

  let status: number | undefined;
  try {
    const response = await fetch(hook, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    status = response.status;
    if (response.ok) {
      if (HookAcceptance.safeParse(await response.json()).success) return;
    } else {
      await response.body?.cancel();
    }
  } catch {
    // Fetch and JSON errors can contain the hook URL or response body.
  }

  const detail = status === undefined ? "" : ` (HTTP ${status})`;
  throw new Error(`Deploy hook did not confirm build acceptance${detail}`);
});
