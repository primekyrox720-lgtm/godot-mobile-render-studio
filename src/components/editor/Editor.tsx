import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Box, Car, Cpu, Download, FolderTree, Lamp, Move3d, Rotate3d, Scale3d, SlidersHorizontal, Sparkles, Sun, Trash2, Upload, Building2, Camera, Circle, Package, X, Play } from "lucide-react";
import { Engine, type MemoryReport } from "@/engine/Engine";
import { applyPatch, applyProfile, budgetLevel, defaultScene, PROFILES, type ObjectKind, type ProfileId, type SceneObject, type ScenePatch, type SceneState } from "@/engine/types";
import { Inspector, type InspectorTab } from "./Inspector";
import { Copilot } from "./Copilot";
import { PlayOverlay } from "./PlayOverlay";
import { classifyAsset, guessSlot, type AssetInfo } from "@/engine/assets";

export type AiAction =
  | { type: "placeModel"; assetId: string; name?: string; position?: [number, number, number]; rotationY?: number; scale?: number }
  | { type: "applyTexture"; assetId: string; slot?: "map" | "normalMap" | "roughnessMap" | "metalnessMap" | "aoMap"; target?: string | null }
  | { type: "loadHdri"; assetId: string };

const STORE = "lumen-scene-v2"; // v2: empty starting scene (old demo street saves are ignored)
const KIND_ICON: Record<ObjectKind, typeof Box> = { building: Building2, car: Car, sphere: Circle, model: Package, sculpt: Sparkles, lamp: Lamp };
type Panel = "tree" | "inspector" | "ai" | null;

export default function Editor() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const [state, setState] = useState<SceneState>(() => {
    const isMobile = typeof navigator !== "undefined" && (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 0 && window.matchMedia("(pointer: coarse)").matches));
    try {
      const raw = localStorage.getItem(STORE);
      if (raw) {
        const s = applyPatch(defaultScene(), JSON.parse(raw) as ScenePatch);
        if (isMobile) {
          // Automatic optimization for Motorola G7 Power (Adreno 506) and mobile devices
          s.render.resolution = "720p";
          s.render.aa = "fxaa";
          s.render.ao.enabled = false;
          s.sun.shadowMapSize = 1024;
          s.profile = "apk";
        }
        return s;
      }
    } catch { /* ignore */ }
    return defaultScene();
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<InspectorTab>("render");
  const [panel, setPanel] = useState<Panel>(null);
  const [mem, setMem] = useState<MemoryReport | null>(null);
  const [gizmo, setGizmo] = useState<"translate" | "rotate" | "scale">("translate");
  const [toast, setToast] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [assets, setAssets] = useState<Array<AssetInfo & { file: File }>>([]);
  const update = useCallback((fn: (s: SceneState) => SceneState) => setState(fn), []);
  const flash = (t: string) => { setToast(t); setTimeout(() => setToast(null), 2500); };

  useEffect(() => {
    const c = canvasRef.current; if (!c) return;
    const e = new Engine(c, {
      onSelect: (id) => { setSelectedId(id); if (id) setTab("object"); },
      onObjectTransform: (id, position, rotationY, scale) => setState((s) => ({ ...s, objects: s.objects.map((o) => (o.id === id ? { ...o, position, rotationY, scale } : o)) })),
      onCamera: (position, target) => setState((s) => ({ ...s, camera: { ...s.camera, position, target } })),
    });
    engineRef.current = e;
    const t = setInterval(() => setMem(e.memory()), 1000);
    return () => { clearInterval(t); e.dispose(); engineRef.current = null; };
  }, []);

  useEffect(() => {
    engineRef.current?.setState(state);
    const t = setTimeout(() => { try { localStorage.setItem(STORE, JSON.stringify({ ...state, objects: state.objects.filter((o) => o.kind !== "model") })); } catch { /* quota */ } }, 400);
    return () => clearTimeout(t);
  }, [state]);

  useEffect(() => { engineRef.current?.select(selectedId); }, [selectedId]);
  useEffect(() => { engineRef.current?.setPlaying(playing); }, [playing]);
  useEffect(() => { engineRef.current?.setGizmoMode(gizmo); }, [gizmo]);

  const selected = useMemo(() => state.objects.find((o) => o.id === selectedId) ?? null, [state.objects, selectedId]);
  const budget = PROFILES[state.profile].budgetMB;
  const level = mem ? budgetLevel(mem.totalMB, budget) : "ok";

  const addObject = (kind: ObjectKind) => {
    const id = `${kind}-${Date.now().toString(36)}`;
    const base: SceneObject = { id, name: { building: "Immeuble", car: "Voiture", sphere: "Sphère", lamp: "Lampadaire", model: "Modèle", sculpt: "Modèle IA" }[kind], kind, position: [0, kind === "sphere" ? 1 : 0, 0], rotationY: 0, scale: kind === "building" ? 10 : 1, color: kind === "car" ? "#1d3d6b" : "#b0a898", metalness: kind === "car" ? 0.6 : 0, roughness: kind === "car" ? 0.3 : 0.7, visible: true };
    setState((s) => ({ ...s, objects: [...s.objects, base] }));
    setSelectedId(id); setTab("object");
  };
  const removeSelected = () => { if (!selectedId) return; setState((s) => ({ ...s, objects: s.objects.filter((o) => o.id !== selectedId) })); setSelectedId(null); };

  const placeModel = async (f: File, opts: { name?: string; position?: [number, number, number]; rotationY?: number; scale?: number } = {}) => {
    const e = engineRef.current; if (!e) return false;
    const id = `model-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    try {
      await e.importGLB(f, id);
      const pos = Array.isArray(opts.position) && opts.position.length === 3 && opts.position.every((n) => typeof n === "number") ? opts.position : [0, 0, 4] as [number, number, number];
      setState((s) => ({ ...s, objects: [...s.objects, { id, name: opts.name ?? f.name.replace(/\.(glb|gltf)$/i, ""), kind: "model", position: pos, rotationY: opts.rotationY ?? 0, scale: opts.scale ?? 1, color: "#ffffff", metalness: 0, roughness: 0.5, visible: true }] }));
      setSelectedId(id); return true;
    } catch { return false; }
  };
  const addAssets = (files: FileList | File[]) => {
    const added: Array<AssetInfo & { file: File }> = [];
    for (const f of Array.from(files)) {
      const type = classifyAsset(f.name, f.type);
      if (type) added.push({ id: `a${(assets.length + added.length + 1).toString()}-${f.name.replace(/[^a-z0-9]+/gi, "_").slice(0, 40)}`, name: f.name, type, sizeKB: Math.round(f.size / 1024), file: f });
    }
    setAssets((a) => [...a, ...added]);
    flash(added.length ? `${added.length} asset${added.length > 1 ? "s" : ""} ajouté${added.length > 1 ? "s" : ""}` : "Format non pris en charge");
    return added;
  };
  const importGlb = async (f: File) => {
    addAssets([f]);
    flash((await placeModel(f)) ? "Modèle importé" : "Ce fichier 3D n'a pas pu être lu (.glb conseillé)");
  };
  const runActions = async (actions: AiAction[]) => {
    const e = engineRef.current; if (!e) return 0;
    let done = 0;
    for (const a of actions) {
      const asset = assets.find((x) => x.id === a.assetId); if (!asset) continue;
      try {
        if (a.type === "placeModel" && asset.type === "model") { if (await placeModel(asset.file, a)) done++; }
        else if (a.type === "applyTexture" && asset.type === "texture") { await e.applyTexture(asset.file, a.slot ?? guessSlot(asset.name), a.target ?? null); done++; }
        else if (a.type === "loadHdri" && asset.type === "hdri") { await e.loadHdri(asset.file); setState((s) => ({ ...s, environment: { ...s.environment, useHdri: true } })); done++; }
      } catch { /* skip unreadable asset */ }
    }
    return done;
  };
  const exportJson = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "scene.lumen.json"; a.click(); URL.revokeObjectURL(a.href);
  };
  const importJson = async (f: File) => {
    try { const p = JSON.parse(await f.text()) as ScenePatch; setState(applyPatch(defaultScene(), p)); flash("Scène chargée"); } catch { flash("Fichier JSON invalide"); }
  };
  const exportStill = () => { const url = engineRef.current?.exportStill(); if (!url) return; const a = document.createElement("a"); a.href = url; a.download = `rendu-${state.render.resolution}.png`; a.click(); };
  const cleanup = () => { const n = engineRef.current?.cleanup() ?? 0; flash(`Ressources libérées (${n} modèle${n > 1 ? "s" : ""} orphelin${n > 1 ? "s" : ""})`); };

  const fileBtn = (label: string, accept: string, onFile: (f: File) => void, Icon: typeof Box) => (
    <label className="flex cursor-pointer items-center gap-1 rounded-sm px-2 py-1.5 text-xs hover:bg-accent">
      <Icon className="h-3.5 w-3.5 shrink-0" /><span className="hidden sm:inline">{label}</span>
      <input type="file" accept={accept} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} aria-label={label} />
    </label>
  );

  const tree = (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-border bg-card px-3 py-2 text-[11px] font-semibold uppercase tracking-wider">Arbre de scène</div>
      <div className="min-h-0 flex-1 overflow-y-auto py-1 text-xs">
        <TreeGroup label="Environnement" icon={Sun}>
          <TreeItem label="Soleil (DirectionalLight)" onClick={() => { setTab("sun"); setPanel("inspector"); }} />
          <TreeItem label="Ciel / HDRI (PMREM)" onClick={() => { setTab("env"); setPanel("inspector"); }} />
          <TreeItem label="Caméra" onClick={() => { setTab("camera"); setPanel("inspector"); }} />
          <TreeItem label="Sol" onClick={() => { setTab("ground"); setPanel("inspector"); }} />
          <TreeItem label="Post-processing" onClick={() => { setTab("render"); setPanel("inspector"); }} />
        </TreeGroup>
        {(["building", "car", "lamp", "sphere", "model", "sculpt"] as ObjectKind[]).map((k) => {
          const list = state.objects.filter((o) => o.kind === k); if (!list.length) return null;
          const Icon = KIND_ICON[k];
          return (
            <TreeGroup key={k} label={{ building: "Bâtiments", car: "Véhicules", lamp: "Éclairage urbain", sphere: "Sondes", model: "Modèles importés", sculpt: "Modèles IA (3D)" }[k]} icon={Icon}>
              {list.map((o) => <TreeItem key={o.id} label={o.name} active={o.id === selectedId} dim={!o.visible} onClick={() => { setSelectedId(o.id); setTab("object"); }} />)}
            </TreeGroup>
          );
        })}
      </div>
      <div className="grid shrink-0 grid-cols-4 gap-1 border-t border-border p-2">
        {(["building", "car", "lamp", "sphere"] as ObjectKind[]).map((k) => { const I = KIND_ICON[k]; return <button key={k} onClick={() => addObject(k)} className="flex justify-center rounded-sm bg-secondary py-1.5 hover:bg-accent" aria-label={`Ajouter ${k}`}><I className="h-4 w-4" /></button>; })}
      </div>
    </div>
  );

  const inspector = (
    <Inspector
      state={state}
      update={update}
      tab={tab}
      setTab={setTab}
      selected={selected}
      onTexture={(slot, f, t) => void engineRef.current?.applyTexture(f, slot, t)}
      onHdri={(f) => {
        void engineRef.current?.loadHdri(f).then(() => {
          setState((s) => ({ ...s, environment: { ...s.environment, useHdri: true } }));
          flash("HDRI chargé");
        }).catch(() => flash("HDRI illisible"));
      }}
      onRefineAi={(id) => {
        setSelectedId(id);
        setPanel("ai");
      }}
    />
  );
  const copilot = (
    <Copilot
      state={state}
      selectedId={selectedId}
      assets={assets}
      onAddAssets={addAssets}
      screenshot={() => engineRef.current?.screenshot() ?? null}
      onApply={(p) => setState((s) => applyPatch(s, p))}
      onActions={runActions}
    />
  );

  return (
    <div className="fixed inset-0 flex flex-col bg-background text-foreground">
      {/* Top bar */}
      <header className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-card px-2 py-1">
        <span className="mr-1 shrink-0 font-mono text-sm font-bold tracking-tight text-primary">LUMEN</span>
        <select value={state.profile} onChange={(e) => setState((s) => applyProfile(s, e.target.value as ProfileId))} aria-label="Profil mémoire" className="shrink-0 rounded-sm border border-input bg-background px-1.5 py-1 text-xs">
          {Object.values(PROFILES).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <div className="mx-1 h-5 w-px shrink-0 bg-border" />
        {fileBtn("Import GLB", ".glb,.gltf", (f) => void importGlb(f), Upload)}
        {fileBtn("Ouvrir JSON", ".json,application/json", (f) => void importJson(f), FolderTree)}
        <button onClick={exportJson} className="flex shrink-0 items-center gap-1 rounded-sm px-2 py-1.5 text-xs hover:bg-accent"><Download className="h-3.5 w-3.5" /><span className="hidden sm:inline">Export JSON</span></button>
        <button onClick={exportStill} className="flex shrink-0 items-center gap-1 rounded-sm px-2 py-1.5 text-xs hover:bg-accent"><Camera className="h-3.5 w-3.5" /><span className="hidden sm:inline">Rendu PNG</span></button>
        <button onClick={() => setPanel(panel === "ai" ? null : "ai")} className={`flex shrink-0 items-center gap-1 rounded-sm px-2 py-1.5 text-xs font-semibold ${panel === "ai" ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground hover:bg-accent"}`}><Sparkles className="h-3.5 w-3.5" />IA Studio</button>
        <button onClick={() => { setPlaying(true); setPanel(null); }} className="flex shrink-0 items-center gap-1 rounded-sm bg-primary px-2 py-1.5 text-xs font-semibold text-primary-foreground"><Play className="h-3.5 w-3.5" />Jouer</button>
        <div className="ml-auto flex shrink-0 gap-1 lg:hidden">
          <PanelBtn active={panel === "tree"} onClick={() => setPanel(panel === "tree" ? null : "tree")} label="Arbre"><FolderTree className="h-4 w-4" /></PanelBtn>
          <PanelBtn active={panel === "inspector"} onClick={() => setPanel(panel === "inspector" ? null : "inspector")} label="Inspecteur"><SlidersHorizontal className="h-4 w-4" /></PanelBtn>
        </div>
        <PanelBtn active={panel === "ai"} onClick={() => setPanel(panel === "ai" ? null : "ai")} label="Copilote IA"><Sparkles className="h-4 w-4" /></PanelBtn>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <aside className="hidden w-60 shrink-0 border-r border-border bg-card lg:block">{tree}</aside>

        <main className="relative min-w-0 flex-1 bg-black" data-testid="viewport">
          <canvas ref={canvasRef} className="block h-full w-full touch-none" />
          {/* memory monitor */}
          <div className={`absolute left-2 top-2 rounded-sm border bg-background/80 px-2 py-1 font-mono text-[10px] leading-tight backdrop-blur-sm ${level === "over" ? "border-destructive text-destructive" : level === "warn" ? "border-warning text-warning" : "border-border text-muted-foreground"}`} data-testid="memory-monitor">
            <div className="flex items-center gap-1 font-semibold"><Cpu className="h-3 w-3" />{mem ? mem.totalMB.toFixed(0) : "–"} / {budget} Mo {level === "over" ? "⚠ BUDGET DÉPASSÉ" : ""}</div>
            {mem && <>
              <div>tex {mem.texturesMB.toFixed(0)} · géo {mem.geometryMB.toFixed(1)} · RT {mem.targetsMB.toFixed(0)}{mem.jsHeapMB !== null ? ` · JS ${mem.jsHeapMB.toFixed(0)}` : ""}</div>
              <div>{mem.bufferW}×{mem.bufferH} · {mem.fps.toFixed(0)} ips · {mem.drawCalls} draws · {(mem.triangles / 1000).toFixed(0)}k tri</div>
            </>}
            <button onClick={cleanup} className="mt-1 flex items-center gap-1 text-foreground underline-offset-2 hover:underline"><Trash2 className="h-3 w-3" />Nettoyer (dispose)</button>
          </div>
          {playing && <PlayOverlay engine={engineRef.current} onExit={() => setPlaying(false)} />}
          {/* gizmo bar */}
          {!playing && <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1 rounded-md border border-border bg-background/85 p-1 backdrop-blur-sm">
            <PanelBtn active={gizmo === "translate"} onClick={() => setGizmo("translate")} label="Déplacer"><Move3d className="h-4 w-4" /></PanelBtn>
            <PanelBtn active={gizmo === "rotate"} onClick={() => setGizmo("rotate")} label="Pivoter"><Rotate3d className="h-4 w-4" /></PanelBtn>
            <PanelBtn active={gizmo === "scale"} onClick={() => setGizmo("scale")} label="Échelle"><Scale3d className="h-4 w-4" /></PanelBtn>
            {selectedId && <PanelBtn active={false} onClick={removeSelected} label="Supprimer"><Trash2 className="h-4 w-4 text-destructive" /></PanelBtn>}
          </div>}
          {!playing && (
            <button
              onClick={() => setPanel(panel === "ai" ? null : "ai")}
              className="absolute bottom-16 right-3 z-[5] flex items-center gap-1.5 rounded-full bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground shadow-lg hover:bg-primary/90"
            >
              <Sparkles className="h-4 w-4" />
              {panel === "ai" ? "Fermer l'IA" : "IA · Retouche 3D"}
            </button>
          )}
          {toast && <div className="absolute right-2 top-2 rounded-sm bg-primary px-3 py-1.5 text-xs text-primary-foreground">{toast}</div>}
        </main>

        <aside className="hidden w-80 shrink-0 border-l border-border bg-card lg:block">{panel === "ai" ? copilot : inspector}</aside>

        {/* mobile drawers */}
        {panel && (
          <div className={`absolute inset-x-0 bottom-0 z-10 flex h-[58%] flex-col border-t border-border bg-card shadow-lg ${panel === "ai" ? "lg:hidden" : "lg:hidden"}`}>
            <button onClick={() => setPanel(null)} className="absolute right-2 top-1.5 z-10 rounded-sm p-1 hover:bg-accent" aria-label="Fermer le panneau"><X className="h-4 w-4" /></button>
            <div className="min-h-0 flex-1">{panel === "tree" ? tree : panel === "inspector" ? inspector : copilot}</div>
          </div>
        )}
      </div>
    </div>
  );
}

function PanelBtn({ active, onClick, label, children }: { active: boolean; onClick: () => void; label: string; children: React.ReactNode }) {
  return <button onClick={onClick} aria-label={label} title={label} className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-sm ${active ? "bg-primary text-primary-foreground" : "hover:bg-accent"}`}>{children}</button>;
}
function TreeGroup({ label, icon: Icon, children }: { label: string; icon: typeof Box; children: React.ReactNode }) {
  return (
    <details open className="px-1">
      <summary className="flex cursor-pointer items-center gap-1.5 rounded-sm px-2 py-1 font-medium hover:bg-accent"><Icon className="h-3.5 w-3.5 text-primary" />{label}</summary>
      <div className="ml-4 border-l border-border pl-1">{children}</div>
    </details>
  );
}
function TreeItem({ label, onClick, active, dim }: { label: string; onClick: () => void; active?: boolean; dim?: boolean }) {
  return <button onClick={onClick} className={`block w-full truncate rounded-sm px-2 py-1 text-left ${active ? "bg-primary text-primary-foreground" : "hover:bg-accent"} ${dim ? "opacity-50" : ""}`}>{label}</button>;
}
