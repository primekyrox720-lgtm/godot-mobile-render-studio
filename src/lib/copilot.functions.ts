// Real AI only: every call goes to the Lovable-hosted backend, which calls Lovable AI Gateway server-side.
// No simulated / offline answers: if the backend is unreachable, the user sees the real error.
const API_BASE = ((import.meta as any).env?.VITE_AI_API_BASE as string | undefined)?.replace(/\/$/, "") || "https://mobile-render-workshop.lovable.app";

type AiError = { error: string };

async function callAi<T>(path: string, data: unknown): Promise<T | AiError> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(data),
    });
  } catch {
    return { error: "Impossible de joindre le serveur IA (pas de réseau, ou backend IA pas encore déployé)." };
  }
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("application/json")) {
    return { error: `Serveur IA introuvable (${res.status} sur ${path}). Le backend IA n'est pas encore déployé.` };
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!body) return { error: "Réponse IA illisible." };
  if (!res.ok) return { error: body.error ?? `Erreur serveur IA (${res.status}).` };
  return body;
}

export function askCopilot(data: unknown) {
  return callAi<{ text: string; patch: string | null; actions: string | null; error?: string }>("/api/copilot", data);
}

export async function getCopilotModels(): Promise<{ models: string[]; default: string }> {
  try {
    const res = await fetch(`${API_BASE}/api/copilot-models`, { headers: { Accept: "application/json" } });
    if (res.ok && (res.headers.get("content-type") ?? "").includes("application/json")) {
      const body = await res.json();
      if (Array.isArray(body?.models) && body.models.length) return body;
    }
  } catch { /* use the server's default model */ }
  return { default: "openai/gpt-6-astra", models: ["openai/gpt-6-astra"] };
}

export function sculptFromImage(data: unknown) {
  return callAi<{ name?: string; parts: string | null; text: string; error?: string }>("/api/sculpt", data);
}

export function refineSculptWithImage(data: unknown) {
  return callAi<{ name?: string; parts: string | null; text: string; error?: string }>("/api/refine-sculpt", data);
}
