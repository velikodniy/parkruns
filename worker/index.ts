export default {
  fetch(): Response {
    return new Response(null, { status: 404 });
  },

  async scheduled(
    _event: unknown,
    env: { DEPLOY_HOOK_URL: string },
  ): Promise<void> {
    let status: number | undefined;
    try {
      const response = await fetch(env.DEPLOY_HOOK_URL, {
        method: "POST",
        redirect: "error",
      });
      status = response.status;
      if (response.ok) {
        const payload: unknown = await response.json();
        if (
          typeof payload === "object" && payload !== null &&
          "success" in payload && payload.success === true
        ) {
          // The hook confirms build acceptance, not deployment completion.
          return;
        }
      } else {
        await response.body?.cancel();
      }
    } catch {
      // Fetch and JSON errors can contain the hook URL or response body.
    }

    const detail = status === undefined ? "" : ` (HTTP ${status})`;
    throw new Error(`Deploy hook did not confirm build acceptance${detail}`);
  },
};
