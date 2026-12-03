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

/** Photo → 3D: the model decomposes the subject into primitives that the engine reassembles into a mesh. */
export async function runSculpt(input: { image: string; hint: string; model?: string | undefined }): Promise<{ name: string; parts: string | null; text: string; error?: string }> {
  const model: CopilotModel = (COPILOT_MODELS as readonly string[]).includes(input.model ?? "") ? (input.model as CopilotModel) : DEFAULT_MODEL;
  const instructions = `You are a senior 3D modeller. From the photo, reconstruct the main subject (vehicle, character, prop...) as a 3D model built from 25-120 primitives.
Decompose it into parts (body panels, wheels, windows, lights, limbs, head, clothing...), estimate real-world dimensions in metres, and reassemble them with accurate proportions, curves (use spheres/capsules/cylinders/tori for rounded forms) and colours sampled from the photo.
Coordinates: Y up, ground at y=0 (the model stands on it), front faces +Z, centred on x=0,z=0.
Shapes and "size" meaning: box [w,h,d]; sphere [w,h,d] ellipsoid diameters; cylinder [diameter,height,_] along Y; cone [diameter,height,_]; torus [outer diameter,_,tube diameter] in XY plane; capsule [diameter,total height,_] along Y. "rotation" [x,y,z] radians (e.g. wheels: cylinder rotated z=1.5708).
Respond ONLY with JSON: {"name": string, "explanation": string (user's language, default French, 2-4 sentences describing the decomposition), "parts": [{"shape","position":[x,y,z],"rotation":[x,y,z],"size":[a,b,c],"color":"#rrggbb","metalness":0-1,"roughness":0-1}]}.`;
  try {
    const common = {
      instructions,
      input: [{ role: "user" as const, content: [
        { type: "input_text" as const, text: `Return JSON. Build the 3D model of this subject.${input.hint ? ` User notes: ${input.hint}` : ""}` },
        { type: "input_image" as const, image_url: input.image, detail: "high" as const },
      ] }],
      text: { format: { type: "json_object" as const } },
    };
    const stream =
      model === "openai/gpt-6.2-sol" ? await streamResponse({ ...common, model: "openai/gpt-6.2-sol" })
      : model === "openai/gpt-6.1-sol" ? await streamResponse({ ...common, model: "openai/gpt-6.1-sol" })
      : model === "openai/gpt-6.1-terra" ? await streamResponse({ ...common, model: "openai/gpt-6.1-terra" })
      : await streamResponse({ ...common, model: "openai/gpt-6-astra" });
    let text = "";
    for await (const ev of stream) if (ev.type === "response.output_text.delta") text += ev.delta;
    try {
      const p = JSON.parse(text) as { name?: unknown; explanation?: unknown; parts?: unknown };
      return { name: typeof p.name === "string" ? p.name.slice(0, 60) : "Modèle IA", text: typeof p.explanation === "string" ? p.explanation : "Modèle créé.", parts: Array.isArray(p.parts) ? JSON.stringify(p.parts) : null };
    } catch {
      return { name: "", text: "", parts: null, error: "Réponse IA illisible" };
    }
  } catch (e) {
    if (e instanceof GatewayError) {
      console.error("sculpt gateway error", e.code, e.httpStatus, e.ids);
      return { name: "", text: "", parts: null, error: e.httpStatus === 402 ? "Crédits IA épuisés." : e.httpStatus === 429 ? "Trop de requêtes, réessaie dans un instant." : "L'IA de modélisation est indisponible pour le moment." };
    }
    throw e;
  }
}

/** Image + Consignes de retouche → Affinage 3D: affine et ajuste la géométrie et les pièces d'un modèle 3D existant. */
export async function runRefineSculpt(input: {
  image?: string;
  hint: string;
  existingParts: any[];
  objectName?: string;
  model?: string | undefined;
}): Promise<{ name: string; parts: string | null; text: string; error?: string }> {
  const model: CopilotModel = (COPILOT_MODELS as readonly string[]).includes(input.model ?? "") ? (input.model as CopilotModel) : DEFAULT_MODEL;
  const instructions = `You are a lead 3D technical artist in a game engine studio.
Your task is to refine, modify, and upgrade the geometry and pieces of an existing 3D model according to the game creator's retouching instructions and optional reference image.

You are provided with:
1) The current 3D primitive pieces of the model (shape, position [x,y,z], rotation [x,y,z], size [sx,sy,sz], color, metalness, roughness).
2) The creator's retouching guidelines ("consignes de retouche"), e.g., refining curves, adding pieces like spoilers, mirrors, headlights, modifying proportions, adjusting materials.
3) An optional reference image showing the desired look or specific details.

Rules:
- Adapt and refine the geometry: keep the identity of the model, modify existing pieces where requested, add new pieces for missing details, or remove obsolete ones.
- Produce between 25 and 140 solid primitives with harmonious proportions.
- Coordinate system: Y up, ground at y=0 (stands on ground), front faces +Z, centered around x=0, z=0.
- Shape sizes: box [w,h,d]; sphere [w,h,d]; cylinder [diameter,height,_] along Y; cone [diameter,height,_]; torus [outer diameter,_,tube diameter] in XY plane; capsule [diameter,total height,_] along Y.
- Rotation [x,y,z] in radians.
- Colors: hex #rrggbb. Metalness 0..1, Roughness 0..1.
- Respond ONLY with valid JSON:
{
  "name": string (short descriptive name),
  "explanation": string (in French, 2-4 sentences explaining specifically which geometric parts were modified, added, or refined according to instructions and image),
  "parts": [
    { "shape": "box"|"sphere"|"cylinder"|"cone"|"torus"|"capsule", "position": [x,y,z], "rotation": [x,y,z], "size": [x,y,z], "color": "#rrggbb", "metalness": 0-1, "roughness": 0-1 }
  ]
}`;

  try {
    const userContent: Array<{ type: "input_text"; text: string } | { type: "input_image"; image_url: string; detail: "high" }> = [];
    const partsSummary = JSON.stringify(input.existingParts.slice(0, 90));
    userContent.push({
      type: "input_text",
      text: `Return JSON only. Refine the 3D model geometry "${input.objectName ?? "Modèle"}".
Current parts (${input.existingParts.length}): ${partsSummary}
User retouching guidelines: ${input.hint || "Affine la géométrie, améliore les détails et les proportions selon l'image."}`,
    });

    if (input.image) {
      userContent.push({
        type: "input_image",
        image_url: input.image,
        detail: "high",
      });
    }

    const common = {
      instructions,
      input: [{ role: "user" as const, content: userContent }],
      text: { format: { type: "json_object" as const } },
    };

    const stream =
      model === "openai/gpt-6.2-sol" ? await streamResponse({ ...common, model: "openai/gpt-6.2-sol" })
      : model === "openai/gpt-6.1-sol" ? await streamResponse({ ...common, model: "openai/gpt-6.1-sol" })
      : model === "openai/gpt-6.1-terra" ? await streamResponse({ ...common, model: "openai/gpt-6.1-terra" })
      : await streamResponse({ ...common, model: "openai/gpt-6-astra" });

    let text = "";
    for await (const ev of stream) if (ev.type === "response.output_text.delta") text += ev.delta;

    try {
      const p = JSON.parse(text) as { name?: unknown; explanation?: unknown; parts?: unknown };
      return {
        name: typeof p.name === "string" ? p.name.slice(0, 60) : input.objectName ?? "Modèle affiné",
        text: typeof p.explanation === "string" ? p.explanation : "Géométrie affinée avec succès.",
        parts: Array.isArray(p.parts) ? JSON.stringify(p.parts) : null,
      };
    } catch {
      return { name: "", text: "", parts: null, error: "Réponse IA illisible" };
    }
  } catch (e) {
    if (e instanceof GatewayError) {
      console.error("refine sculpt gateway error", e.code, e.httpStatus, e.ids);
      return {
        name: "",
        text: "",
        parts: null,
        error: e.httpStatus === 402 ? "Crédits IA épuisés." : e.httpStatus === 429 ? "Trop de requêtes, réessaie dans un instant." : "L'IA de retouche géométrique est indisponible pour le moment.",
      };
    }
    throw e;
  }
}
