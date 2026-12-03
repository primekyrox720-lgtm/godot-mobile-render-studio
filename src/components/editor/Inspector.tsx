import type { SceneObject, SceneState } from "@/engine/types";
import { ColorField, Section, Select, Slider, Toggle } from "./controls";
import { Sparkles } from "lucide-react";

export type InspectorTab = "render" | "sun" | "env" | "ground" | "camera" | "object";
export const TAB_LABELS: Record<InspectorTab, string> = { render: "Rendu", sun: "Soleil", env: "Environnement", ground: "Sol", camera: "Caméra", object: "Objet" };

type Upd = (fn: (s: SceneState) => SceneState) => void;

export function Inspector({ state, update, tab, setTab, selected, onTexture, onHdri, onRefineAi }: {
  state: SceneState; update: Upd; tab: InspectorTab; setTab: (t: InspectorTab) => void; selected: SceneObject | null;
  onTexture: (slot: "map" | "normalMap" | "roughnessMap" | "metalnessMap" | "aoMap", file: File, target: string | null) => void;
  onHdri: (file: File) => void;
  onRefineAi?: (id: string) => void;
}) {
  const r = state.render, sun = state.sun, env = state.environment, g = state.ground;
  const setR = (p: Partial<SceneState["render"]>) => update((s) => ({ ...s, render: { ...s.render, ...p } }));
  const setSun = (p: Partial<SceneState["sun"]>) => update((s) => ({ ...s, sun: { ...s.sun, ...p } }));
  const setEnv = (p: Partial<SceneState["environment"]>) => update((s) => ({ ...s, environment: { ...s.environment, ...p } }));
  const setG = (p: Partial<SceneState["ground"]>) => update((s) => ({ ...s, ground: { ...s.ground, ...p } }));
  const setObj = (p: Partial<SceneObject>) => selected && update((s) => ({ ...s, objects: s.objects.map((o) => (o.id === selected.id ? { ...o, ...p } : o)) }));

  const texInput = (slot: "map" | "normalMap" | "roughnessMap" | "metalnessMap" | "aoMap", label: string, target: string | null) => (
    <label className="flex items-center justify-between gap-2 py-0.5 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <input type="file" accept="image/*" className="w-36 text-[10px] file:mr-1 file:rounded-sm file:border-0 file:bg-accent file:px-2 file:py-1 file:text-accent-foreground" onChange={(e) => { const f = e.target.files?.[0]; if (f) onTexture(slot, f, target); e.target.value = ""; }} />
    </label>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 overflow-x-auto border-b border-border bg-card">
        {(Object.keys(TAB_LABELS) as InspectorTab[]).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`shrink-0 px-3 py-2 text-xs ${tab === t ? "border-b-2 border-primary text-foreground" : "text-muted-foreground"}`}>{TAB_LABELS[t]}</button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "render" && (<>
          <Section title="Résolution & AA">
            <Select label="Résolution de rendu" value={r.resolution} onChange={(v) => setR({ resolution: v })} options={[{ value: "720p", label: "720p" }, { value: "1080p", label: "1080p" }, { value: "1440p", label: "1440p" }, { value: "4k", label: "4K Ultra (2160p)" }, { value: "native", label: "Natif écran" }]} />
            <Select label="Anti-aliasing" value={r.aa} onChange={(v) => setR({ aa: v })} options={[{ value: "msaa", label: "MSAA 4x" }, { value: "smaa", label: "SMAA" }, { value: "fxaa", label: "FXAA" }, { value: "none", label: "Aucun" }]} />
          </Section>
          <Section title="Tonemapping ACES (HDR 16 bits)">
            <Slider label="Exposition" value={r.exposure} min={0.05} max={4} step={0.01} onChange={(v) => setR({ exposure: v })} />
            <Slider label="Contraste" value={r.contrast} min={0.5} max={1.5} step={0.01} onChange={(v) => setR({ contrast: v })} />
            <Slider label="Saturation" value={r.saturation} min={0} max={2} step={0.01} onChange={(v) => setR({ saturation: v })} />
            <Slider label="Température" value={r.temperature} min={-1} max={1} step={0.01} onChange={(v) => setR({ temperature: v })} />
            <Slider label="Vignettage" value={r.vignette} min={0} max={1} step={0.01} onChange={(v) => setR({ vignette: v })} />
          </Section>
          <Section title="Bloom">
            <Toggle label="Activé" checked={r.bloom.enabled} onChange={(v) => setR({ bloom: { ...r.bloom, enabled: v } })} />
            <Slider label="Intensité" value={r.bloom.strength} min={0} max={2} step={0.01} onChange={(v) => setR({ bloom: { ...r.bloom, strength: v } })} />
            <Slider label="Rayon" value={r.bloom.radius} min={0} max={1} step={0.01} onChange={(v) => setR({ bloom: { ...r.bloom, radius: v } })} />
            <Slider label="Seuil" value={r.bloom.threshold} min={0} max={1} step={0.01} onChange={(v) => setR({ bloom: { ...r.bloom, threshold: v } })} />
          </Section>
          <Section title="Occlusion ambiante (GTAO)">
            <Toggle label="Activée" checked={r.ao.enabled} onChange={(v) => setR({ ao: { ...r.ao, enabled: v } })} />
            <Slider label="Rayon" value={r.ao.radius} min={0.1} max={2} step={0.01} onChange={(v) => setR({ ao: { ...r.ao, radius: v } })} />
            <Slider label="Intensité" value={r.ao.intensity} min={0} max={1} step={0.01} onChange={(v) => setR({ ao: { ...r.ao, intensity: v } })} />
          </Section>
        </>)}
        {tab === "sun" && (<>
          <Section title="Lumière directionnelle">
            <Slider label="Azimut (°)" value={sun.azimuth} min={0} max={360} step={0.5} digits={1} onChange={(v) => setSun({ azimuth: v })} />
            <Slider label="Élévation (°)" value={sun.elevation} min={-10} max={90} step={0.25} digits={2} onChange={(v) => setSun({ elevation: v })} />
            <Slider label="Intensité" value={sun.intensity} min={0} max={20} step={0.05} onChange={(v) => setSun({ intensity: v })} />
            <ColorField label="Couleur" value={sun.color} onChange={(v) => setSun({ color: v })} />
          </Section>
          <Section title="Ombres douces">
            <Select label="Résolution shadow map" value={sun.shadowMapSize} onChange={(v) => setSun({ shadowMapSize: v })} options={[{ value: 1024, label: "1024²" }, { value: 2048, label: "2048²" }, { value: 4096, label: "4096²" }]} />
            <Slider label="Bias" value={sun.shadowBias} min={-0.005} max={0.005} step={0.0001} digits={4} onChange={(v) => setSun({ shadowBias: v })} />
            <Slider label="Normal bias" value={sun.shadowNormalBias} min={0} max={0.2} step={0.001} digits={3} onChange={(v) => setSun({ shadowNormalBias: v })} />
            <Slider label="Douceur" value={sun.shadowRadius} min={0} max={10} step={0.1} onChange={(v) => setSun({ shadowRadius: v })} />
          </Section>
        </>)}
        {tab === "env" && (<>
          <Section title="Ciel & éclairage IBL (PMREM)">
            <Slider label="Intensité IBL" value={env.intensity} min={0} max={3} step={0.01} onChange={(v) => setEnv({ intensity: v })} />
            <Slider label="Turbidité" value={env.turbidity} min={1} max={20} step={0.1} onChange={(v) => setEnv({ turbidity: v })} />
            <Slider label="Rayleigh" value={env.rayleigh} min={0} max={4} step={0.01} onChange={(v) => setEnv({ rayleigh: v })} />
          </Section>
          <Section title="Atmosphère">
            <Slider label="Densité brouillard" value={env.fogDensity} min={0} max={0.05} step={0.0005} digits={4} onChange={(v) => setEnv({ fogDensity: v })} />
            <ColorField label="Couleur brouillard" value={env.fogColor} onChange={(v) => setEnv({ fogColor: v })} />
          </Section>
          <Section title="HDRI">
            <label className="flex items-center justify-between gap-2 text-xs">
              <span className="text-muted-foreground">Importer .hdr</span>
              <input type="file" accept=".hdr" className="w-36 text-[10px] file:mr-1 file:rounded-sm file:border-0 file:bg-accent file:px-2 file:py-1 file:text-accent-foreground" onChange={(e) => { const f = e.target.files?.[0]; if (f) onHdri(f); e.target.value = ""; }} />
            </label>
            <Toggle label="Utiliser l'HDRI" checked={env.useHdri} onChange={(v) => setEnv({ useHdri: v })} />
          </Section>
        </>)}
        {tab === "ground" && (<>
          <Section title="Route / asphalte">
            <Slider label="Mouillé" value={g.wetness} min={0} max={1} step={0.01} onChange={(v) => setG({ wetness: v })} />
            <Slider label="Flaques" value={g.puddles} min={0} max={1} step={0.01} onChange={(v) => setG({ puddles: v })} />
            <Slider label="Poussière" value={g.dust} min={0} max={1} step={0.01} onChange={(v) => setG({ dust: v })} />
            <Slider label="Rugosité" value={g.roughness} min={0.05} max={1} step={0.01} onChange={(v) => setG({ roughness: v })} />
          </Section>
          <Section title="Textures PBR de la route">
            {texInput("map", "Albedo", null)}
            {texInput("normalMap", "Normal", null)}
            {texInput("roughnessMap", "Roughness", null)}
          </Section>
        </>)}
        {tab === "camera" && (
          <Section title="Caméra">
            <Slider label="Champ de vision (°)" value={state.camera.fov} min={15} max={100} step={0.5} digits={1} onChange={(v) => update((s) => ({ ...s, camera: { ...s.camera, fov: v } }))} />
            <p className="text-[11px] text-muted-foreground">1 doigt : orbite · 2 doigts : zoom pincement + déplacement · touche un objet pour le sélectionner.</p>
          </Section>
        )}
        {tab === "object" && (selected ? (<>
          <div className="m-2 rounded-sm border border-border bg-accent/40 p-2.5">
            <div className="mb-1 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                Affinage 3D par IA
              </span>
              {selected.kind === "sculpt" && (
                <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                  {selected.parts?.length ?? 0} pièces
                </span>
              )}
            </div>
            <p className="mb-2 text-[11px] text-muted-foreground">
              Fournis une image et des consignes pour affiner la géométrie et les pièces via AI Gateway.
            </p>
            <button
              type="button"
              onClick={() => onRefineAi?.(selected.id)}
              className="flex w-full items-center justify-center gap-1.5 rounded-sm bg-primary px-2.5 py-1.5 text-xs font-semibold text-primary-foreground shadow-sm hover:bg-primary/90"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Affiner avec image & retouche
            </button>
          </div>
          <Section title={selected.name}>
            <Slider label="Position X" value={selected.position[0]} min={-60} max={60} step={0.05} onChange={(v) => setObj({ position: [v, selected.position[1], selected.position[2]] })} />
            <Slider label="Position Y" value={selected.position[1]} min={0} max={30} step={0.05} onChange={(v) => setObj({ position: [selected.position[0], v, selected.position[2]] })} />
            <Slider label="Position Z" value={selected.position[2]} min={-100} max={100} step={0.05} onChange={(v) => setObj({ position: [selected.position[0], selected.position[1], v] })} />
            <Slider label="Rotation Y (°)" value={(selected.rotationY * 180) / Math.PI} min={-180} max={180} step={0.5} digits={1} onChange={(v) => setObj({ rotationY: (v * Math.PI) / 180 })} />
            <Slider label={selected.kind === "building" ? "Hauteur (m)" : "Échelle"} value={selected.scale} min={0.1} max={selected.kind === "building" ? 60 : 10} step={0.05} onChange={(v) => setObj({ scale: v })} />
            <Toggle label="Visible" checked={selected.visible} onChange={(v) => setObj({ visible: v })} />
          </Section>
          <Section title="Matériau PBR">
            <ColorField label="Albedo" value={selected.color} onChange={(v) => setObj({ color: v })} />
            <Slider label="Metalness" value={selected.metalness} min={0} max={1} step={0.01} onChange={(v) => setObj({ metalness: v })} />
            <Slider label="Roughness" value={selected.roughness} min={0} max={1} step={0.01} onChange={(v) => setObj({ roughness: v })} />
            {texInput("map", "Carte Albedo", selected.id)}
            {texInput("normalMap", "Normal map", selected.id)}
            {texInput("roughnessMap", "Roughness map", selected.id)}
            {texInput("metalnessMap", "Metalness map", selected.id)}
            {texInput("aoMap", "AO map", selected.id)}
          </Section>
        </>) : <p className="p-3 text-xs text-muted-foreground">Touche un objet dans la vue ou l'arbre de scène.</p>)}
      </div>
    </div>
  );
}
