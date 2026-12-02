import { streamResponse, listModels, GatewayError } from "@lovable.dev/ai-gateway";

/** Models with generated contracts; the live catalog of the hosting Lovable account decides which are offered. */
export const COPILOT_MODELS = ["openai/gpt-6-astra", "openai/gpt-6.2-sol", "openai/gpt-6.1-sol", "openai/gpt-6.1-terra"] as const;
export type CopilotModel = (typeof COPILOT_MODELS)[number];
export const DEFAULT_MODEL: CopilotModel = "openai/gpt-6-astra";

export async function availableCopilotModels(): Promise<{ models: string[]; default: string }> {
  try {
    const r = await listModels();
    const ids = new Set(r.data.filter((m) => m.supported_surfaces.includes("responses")).map((m) => m.id));
    const models = COPILOT_MODELS.filter((m) => ids.has(m));
    return { models: models.length ? models : [DEFAULT_MODEL], default: models.includes(DEFAULT_MODEL) ? DEFAULT_MODEL : (models[0] ?? DEFAULT_MODEL) };
  } catch (e) {
    console.error("listModels failed", e);
    return { models: [DEFAULT_MODEL], default: DEFAULT_MODEL };
  }
}

const SCHEMA_DOC = `SceneState fields (JSON): profile ("editor"|"apk"|"ultra");
render{resolution("720p"|"1080p"|"1440p"|"4k"|"native"), aa("msaa"|"smaa"|"fxaa"|"none"), exposure 0.05-4, contrast 0.5-1.5, saturation 0-2, temperature -1..1, vignette 0-1, bloom{enabled,strength 0-2,radius 0-1,threshold 0-1}, ao{enabled,radius 0.1-2,intensity 0-1}};
sun{azimuth deg 0-360, elevation deg -10..90 (below 0 = night, lamps and windows switch on), intensity 0-20, color hex, shadowMapSize 1024|2048|4096, shadowBias, shadowNormalBias, shadowRadius 0-10};
environment{intensity 0-3, turbidity 1-20, rayleigh 0-4, fogDensity 0-0.05, fogColor hex, useHdri};
ground{wetness 0-1, puddles 0-1, dust 0-1, roughness 0.05-1};
camera{fov, position[x,y,z], target[x,y,z]};
game{playerSpeed 0.5-30 m/s, runMultiplier 1-4, jumpVelocity 0-20, cameraDistance 1.5-20, spawn[x,y,z], playerColor hex} (third-person playable preview);
objects[{id, name, kind("building"|"car"|"lamp"|"sphere"|"model"), position, rotationY (radians), scale, color, metalness, roughness, visible}]. Units are metres; the road runs along Z, x in -5..5, sidewalks to |x|=8, buildings sit at |x|>=10.`;

const ACTIONS_DOC = `"actions" (optional array) lets you use the user's real uploaded assets, referenced ONLY by assetId from the ASSETS list:
{"type":"placeModel","assetId","name","position":[x,y,z],"rotationY","scale"} (models are normalised to ~4 m, scale multiplies),
{"type":"applyTexture","assetId","slot":"map"|"normalMap"|"roughnessMap"|"metalnessMap"|"aoMap","target": objectId or null for the road},
{"type":"loadHdri","assetId"}.
To add procedural objects, put them in patch.objects with a NEW unique id AND a kind (not "model"). To delete, patch.removeObjects:[ids].`;

const UI_DOC = `Inspector tabs in the app: "Rendu" (resolution, anti-aliasing, exposure, contrast, saturation, temperature, vignette, bloom, AO), "Soleil" (azimuth, elevation, intensity, color, shadow map size, bias, normal bias, softness), "Environnement" (IBL intensity, turbidity, rayleigh, fog, HDRI), "Sol" (wetness, puddles, dust, roughness), "Caméra" (FOV), "Objet" (selected object's transform and PBR material). Memory profiles sit in the top bar.`;

export async function runCopilot(input: { mode: "coach" | "director"; prompt: string; scene: string; assets: string; model?: string | undefined; screenshot?: string | undefined }): Promise<{ text: string; patch: string | null; actions: string | null; error?: string }> {
  const model: CopilotModel = (COPILOT_MODELS as readonly string[]).includes(input.model ?? "") ? (input.model as CopilotModel) : DEFAULT_MODEL;
  const instructions =
    input.mode === "coach"
      ? `You are a senior lighting/look-dev artist coaching a user inside a mobile Godot-like 3D editor aiming for photorealism. ${UI_DOC} ${SCHEMA_DOC}
Reply in the user's language (default French). Give a short diagnosis, then numbered steps: which tab to open, which slider, the exact target value and why. Be concrete, max 8 steps. Mention memory/performance trade-offs for Android when relevant.`
      : `You are the lead technical artist and game designer with full control of a mobile 3D engine (Godot/Unity/UE-like) and its playable third-person preview. You can relight, restyle, build the level layout, place the user's assets, texture them and tune gameplay. ${SCHEMA_DOC}
${ACTIONS_DOC}
Respond ONLY with a JSON object: {"explanation": string (user's language, default French, 2-5 sentences saying what you built), "patch": object, "actions": array}. "patch" is a partial SceneState with only the fields to change (existing objects merge by id). Aim for physically plausible, photoreal values and keep walkable space on the road for the player.`;

  const content: Array<{ type: "input_text"; text: string } | { type: "input_image"; image_url: string; detail: "auto" }> = [
    { type: "input_text", text: `${input.mode === "director" ? "Return JSON. " : ""}Current scene JSON:\n${input.scene}\n\nASSETS (uploaded by the user):\n${input.assets}\n\nUser request: ${input.prompt}` },
  ];
  if (input.screenshot) content.push({ type: "input_image", image_url: input.screenshot, detail: "auto" });

  try {
    const common = {
      instructions,
      input: [{ role: "user" as const, content }],
      ...(input.mode === "director" ? { text: { format: { type: "json_object" as const } } } : {}),
    };
    const stream =
      model === "openai/gpt-6.2-sol" ? await streamResponse({ ...common, model: "openai/gpt-6.2-sol" })
      : model === "openai/gpt-6.1-sol" ? await streamResponse({ ...common, model: "openai/gpt-6.1-sol" })
      : model === "openai/gpt-6.1-terra" ? await streamResponse({ ...common, model: "openai/gpt-6.1-terra" })
      : await streamResponse({ ...common, model: "openai/gpt-6-astra" });
    let text = "";
    for await (const ev of stream) {
      if (ev.type === "response.output_text.delta") text += ev.delta;
    }
    if (input.mode === "coach") return { text, patch: null, actions: null };
    try {
      const parsed = JSON.parse(text) as { explanation?: unknown; patch?: unknown; actions?: unknown };
      const patch = parsed.patch && typeof parsed.patch === "object" ? JSON.stringify(parsed.patch) : null;
      const actions = Array.isArray(parsed.actions) && parsed.actions.length ? JSON.stringify(parsed.actions) : null;
      return { text: typeof parsed.explanation === "string" ? parsed.explanation : "Réglages appliqués.", patch, actions };
    } catch {
      return { text, patch: null, actions: null, error: "Réponse IA illisible" };
    }
  } catch (e) {
    if (e instanceof GatewayError) {
      console.error("copilot gateway error", e.code, e.httpStatus, e.ids);
      const msg = e.httpStatus === 402 ? "Crédits IA épuisés." : e.httpStatus === 429 ? "Trop de requêtes, réessaie dans un instant." : "Le copilote IA est indisponible pour le moment.";
      return { text: "", patch: null, actions: null, error: msg };
    }
    throw e;
  }
}
