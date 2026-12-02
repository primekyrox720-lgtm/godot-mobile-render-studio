export async function askCopilot(data: any) {
  try {
    const res = await fetch("https://mobile-render-workshop.lovable.app/api/copilot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (res.ok) return await res.json();
  } catch (e) {
    // Offline fallback
  }
  return {
    text: "Mode mobile local actif (optimisé pour Motorola G7 Power : 720p, 30 FPS, ombres fluides).",
  };
}

export async function getCopilotModels() {
  return {
    default: "gemini-flash",
    models: ["gemini-flash", "claude-haiku", "gpt-4o-mini"],
  };
}
