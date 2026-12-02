// Pure scene-state model: no three.js, no React. Serialised to JSON for APK builds and the AI copilot.

export type ResolutionPreset = "720p" | "1080p" | "1440p" | "4k" | "native";
export type AAMode = "msaa" | "smaa" | "fxaa" | "none";
export type ProfileId = "editor" | "apk" | "ultra";
export type ObjectKind = "building" | "car" | "sphere" | "model" | "lamp";

export interface SceneObject {
  id: string;
  name: string;
  kind: ObjectKind;
  position: [number, number, number];
  rotationY: number;
  scale: number;
  color: string;
  metalness: number;
  roughness: number;
  visible: boolean;
}

export interface SceneState {
  version: 1;
  profile: ProfileId;
  render: {
    resolution: ResolutionPreset;
    aa: AAMode;
    exposure: number;
    contrast: number;
    saturation: number;
    temperature: number; // -1 cold .. 1 warm
    vignette: number;
    bloom: { enabled: boolean; strength: number; radius: number; threshold: number };
    ao: { enabled: boolean; radius: number; intensity: number };
  };
  sun: {
    azimuth: number; // degrees
    elevation: number; // degrees
    intensity: number;
    color: string;
    shadowMapSize: 1024 | 2048 | 4096;
    shadowBias: number;
    shadowNormalBias: number;
    shadowRadius: number;
  };
  environment: {
    intensity: number;
    turbidity: number;
    rayleigh: number;
    fogDensity: number;
    fogColor: string;
    useHdri: boolean;
  };
  ground: { wetness: number; puddles: number; dust: number; roughness: number };
  camera: { fov: number; position: [number, number, number]; target: [number, number, number] };
  game: { playerSpeed: number; runMultiplier: number; jumpVelocity: number; cameraDistance: number; spawn: [number, number, number]; playerColor: string };
  objects: SceneObject[];
}

export interface Profile {
  id: ProfileId;
  label: string;
  budgetMB: number;
  resolution: ResolutionPreset;
  aa: AAMode;
  shadowMapSize: 1024 | 2048 | 4096;
  ao: boolean;
}

export const PROFILES: Record<ProfileId, Profile> = {
  editor: { id: "editor", label: "Éditeur 500 Mo+", budgetMB: 500, resolution: "1080p", aa: "fxaa", shadowMapSize: 2048, ao: false },
  apk: { id: "apk", label: "APK Haute Qualité ~750 Mo", budgetMB: 750, resolution: "1440p", aa: "smaa", shadowMapSize: 2048, ao: true },
  ultra: { id: "ultra", label: "4K Ultra ~1 Go", budgetMB: 1000, resolution: "4k", aa: "msaa", shadowMapSize: 4096, ao: true },
};

export const RESOLUTION_HEIGHT: Record<Exclude<ResolutionPreset, "native">, number> = {
  "720p": 720,
  "1080p": 1080,
  "1440p": 1440,
  "4k": 2160,
};

/** Pixel ratio needed so the drawing buffer's longest side reaches the preset (capped for GPU safety). */
export function pixelRatioFor(preset: ResolutionPreset, cssW: number, cssH: number, devicePR: number): number {
  if (preset === "native") return Math.min(devicePR, 3);
  const targetShort = RESOLUTION_HEIGHT[preset];
  const short = Math.max(1, Math.min(cssW, cssH));
  return Math.min(4, Math.max(0.5, targetShort / short));
}

export type BudgetLevel = "ok" | "warn" | "over";
export function budgetLevel(usedMB: number, budgetMB: number): BudgetLevel {
  if (usedMB > budgetMB) return "over";
  if (usedMB > budgetMB * 0.85) return "warn";
  return "ok";
}

export function applyProfile(state: SceneState, id: ProfileId): SceneState {
  const p = PROFILES[id];
  return {
    ...state,
    profile: id,
    render: { ...state.render, resolution: p.resolution, aa: p.aa, ao: { ...state.render.ao, enabled: p.ao } },
    sun: { ...state.sun, shadowMapSize: p.shadowMapSize },
  };
}

type DeepPartial<T> = T extends unknown[] ? T : T extends object ? { [K in keyof T]?: DeepPartial<T[K]> } : T;
export type ScenePatch = DeepPartial<Omit<SceneState, "objects" | "version">> & {
  objects?: Array<Partial<SceneObject> & { id: string }>;
  /** Ids of objects to delete (AI or UI). */
  removeObjects?: string[];
};

const KINDS: ObjectKind[] = ["building", "car", "sphere", "model", "lamp"];
/** Default object for a kind; used when a patch introduces a new id with a kind. */
export function newObject(id: string, kind: ObjectKind): SceneObject {
  return { id, name: id, kind, position: [0, kind === "sphere" ? 1 : 0, 0], rotationY: 0, scale: kind === "building" ? 10 : 1, color: kind === "car" ? "#1d3d6b" : "#b0a898", metalness: kind === "car" ? 0.6 : 0, roughness: kind === "car" ? 0.3 : 0.7, visible: true };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function mergeDeep(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in base) || v === undefined || v === null) continue; // ignore unknown keys from AI
    const b = base[k];
    if (isPlainObject(b) && isPlainObject(v)) out[k] = mergeDeep(b, v);
    else if (typeof b === typeof v || (Array.isArray(b) && Array.isArray(v))) out[k] = v;
  }
  return out;
}

/** Merge a partial patch (e.g. from the AI art director); objects merge by id, unknown keys ignored. */
export function applyPatch(state: SceneState, patch: ScenePatch): SceneState {
  const { objects, removeObjects, ...rest } = patch;
  const merged = mergeDeep(state as unknown as Record<string, unknown>, rest as Record<string, unknown>) as unknown as SceneState;
  let list = state.objects;
  if (objects) {
    list = list.map((o) => {
      const p = objects.find((x) => x.id === o.id);
      return p ? (mergeDeep(o as unknown as Record<string, unknown>, p) as unknown as SceneObject) : o;
    });
    // New ids create objects, except "model" (needs a loaded asset, handled by placeModel actions).
    for (const p of objects) {
      if (list.some((o) => o.id === p.id) || !p.kind || !KINDS.includes(p.kind) || p.kind === "model") continue;
      list = [...list, mergeDeep(newObject(p.id, p.kind) as unknown as Record<string, unknown>, p) as unknown as SceneObject];
    }
  }
  if (Array.isArray(removeObjects)) list = list.filter((o) => !removeObjects.includes(o.id));
  merged.objects = list;
  return clampState(merged);
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export function clampState(s: SceneState): SceneState {
  return {
    ...s,
    render: {
      ...s.render,
      exposure: clamp(s.render.exposure, 0.05, 4),
      contrast: clamp(s.render.contrast, 0.5, 1.5),
      saturation: clamp(s.render.saturation, 0, 2),
      temperature: clamp(s.render.temperature, -1, 1),
      vignette: clamp(s.render.vignette, 0, 1),
    },
    game: { ...s.game, playerSpeed: clamp(s.game.playerSpeed, 0.5, 30), runMultiplier: clamp(s.game.runMultiplier, 1, 4), jumpVelocity: clamp(s.game.jumpVelocity, 0, 20), cameraDistance: clamp(s.game.cameraDistance, 1.5, 20) },
    sun: { ...s.sun, elevation: clamp(s.sun.elevation, -10, 90), intensity: clamp(s.sun.intensity, 0, 20) },
    ground: {
      wetness: clamp(s.ground.wetness, 0, 1),
      puddles: clamp(s.ground.puddles, 0, 1),
      dust: clamp(s.ground.dust, 0, 1),
      roughness: clamp(s.ground.roughness, 0.05, 1),
    },
  };
}

function building(id: string, x: number, z: number, h: number, color: string): SceneObject {
  return { id, name: `Immeuble ${id}`, kind: "building", position: [x, 0, z], rotationY: 0, scale: h, color, metalness: 0, roughness: 0.85, visible: true };
}

export function defaultScene(): SceneState {
  return {
    version: 1,
    profile: "apk",
    render: {
      resolution: "1080p",
      aa: "smaa",
      exposure: 0.9,
      contrast: 1.06,
      saturation: 1.0,
      temperature: 0.1,
      vignette: 0.25,
      bloom: { enabled: true, strength: 0.18, radius: 0.4, threshold: 0.92 },
      ao: { enabled: true, radius: 0.6, intensity: 0.8 },
    },
    sun: { azimuth: 135, elevation: 18, intensity: 3.2, color: "#ffe2bf", shadowMapSize: 2048, shadowBias: -0.0004, shadowNormalBias: 0.03, shadowRadius: 3 },
    environment: { intensity: 0.9, turbidity: 6, rayleigh: 1.6, fogDensity: 0.006, fogColor: "#c9c2b8", useHdri: false },
    ground: { wetness: 0.35, puddles: 0.45, dust: 0.15, roughness: 0.85 },
    camera: { fov: 45, position: [14, 4.5, 18], target: [0, 1.5, 0] },
    game: { playerSpeed: 4.5, runMultiplier: 1.9, jumpVelocity: 5.5, cameraDistance: 5, spawn: [0, 0, 12], playerColor: "#c8553d" },
    objects: [
      building("b1", -11, -6, 14, "#b9a48c"),
      building("b2", -11, 6, 9, "#8d8478"),
      building("b3", 11, -8, 18, "#a7a19a"),
      building("b4", 11, 4, 11, "#c4b29a"),
      building("b5", -11, 18, 16, "#9b8f84"),
      building("b6", 11, 16, 8, "#b3aaa0"),
      { id: "car1", name: "Voiture rouge", kind: "car", position: [-2, 0, 2], rotationY: 0, scale: 1, color: "#7a1010", metalness: 0.6, roughness: 0.25, visible: true },
      { id: "car2", name: "Voiture grise", kind: "car", position: [2.4, 0, -6], rotationY: Math.PI, scale: 1, color: "#5b6168", metalness: 0.7, roughness: 0.3, visible: true },
      { id: "lamp1", name: "Lampadaire", kind: "lamp", position: [-5.5, 0, -2], rotationY: 0, scale: 1, color: "#2a2a2a", metalness: 0.8, roughness: 0.4, visible: true },
      { id: "lamp2", name: "Lampadaire 2", kind: "lamp", position: [5.5, 0, 10], rotationY: Math.PI, scale: 1, color: "#2a2a2a", metalness: 0.8, roughness: 0.4, visible: true },
      { id: "sphere1", name: "Sphère chrome (test)", kind: "sphere", position: [0, 0.8, 8], rotationY: 0, scale: 0.8, color: "#ffffff", metalness: 1, roughness: 0.05, visible: true },
    ],
  };
}
