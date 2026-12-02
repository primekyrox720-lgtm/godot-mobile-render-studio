import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ImagePlus, Package, Sun } from "lucide-react";
import { askCopilot, getCopilotModels } from "@/lib/copilot.functions";
import type { ScenePatch, SceneState } from "@/engine/types";
import type { AssetInfo } from "@/engine/assets";
import type { AiAction } from "./Editor";

type Msg = { role: "user" | "ai"; text: string; applied?: boolean };

export function Copilot({ state, assets, onAddAssets, screenshot, onApply, onActions }: { state: SceneState; assets: AssetInfo[]; onAddAssets: (f: FileList) => unknown; screenshot: () => string | null; onApply: (p: ScenePatch) => void; onActions: (a: AiAction[]) => Promise<number> }) {
  const ask = useServerFn(askCopilot);
  const fetchModels = useServerFn(getCopilotModels);
  const models = useQuery({ queryKey: ["copilot-models"], queryFn: () => fetchModels(), staleTime: 600_000 });
  const [model, setModel] = useState<string | null>(null);
  const activeModel = model ?? models.data?.default;
  const [mode, setMode] = useState<"coach" | "director">("coach");
  const [prompt, setPrompt] = useState("");
  const [withShot, setWithShot] = useState(true);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const m = useMutation({
    mutationFn: (v: { prompt: string }) => {
      const shot = withShot ? screenshot() : null;
      const assetList = JSON.stringify(assets.map(({ id, name, type, sizeKB }) => ({ id, name, type, sizeKB })));
      return ask({ data: { mode, prompt: v.prompt, scene: JSON.stringify(state), assets: assetList, ...(activeModel ? { model: activeModel } : {}), ...(shot ? { screenshot: shot } : {}) } });
    },
    onSuccess: async (res) => {
      if (res.error) { setMsgs((x) => [...x, { role: "ai", text: `⚠ ${res.error}` }]); return; }
      if (res.patch) onApply(JSON.parse(res.patch) as ScenePatch);
      const n = res.actions ? await onActions(JSON.parse(res.actions) as AiAction[]) : 0;
      setMsgs((x) => [...x, { role: "ai", text: res.text + (n ? `\n\n🧩 ${n} asset${n > 1 ? "s" : ""} intégré${n > 1 ? "s" : ""}` : ""), applied: !!res.patch || n > 0 }]);
    },
    onError: () => setMsgs((x) => [...x, { role: "ai", text: "⚠ Le copilote n'a pas pu répondre." }]),
  });
  const send = () => {
    const p = prompt.trim(); if (!p || m.isPending) return;
    setMsgs((x) => [...x, { role: "user", text: p }]); setPrompt(""); m.mutate({ prompt: p });
  };
  const suggestions = mode === "coach"
    ? ["Comment rendre cette rue plus photoréaliste ?", "Mes ombres semblent fausses, aide-moi", "Optimise pour un téléphone milieu de gamme"]
    : ["Utilise mes assets pour construire une rue jouable", "Nuit pluvieuse, lampadaires, ambiance cinéma", "Ajoute une rangée d'immeubles et des voitures garées", "Rends le perso plus rapide et la caméra plus proche"];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 gap-1 border-b border-border bg-card p-2">
        <button onClick={() => setMode("coach")} className={`flex-1 rounded-sm px-2 py-1.5 text-xs ${mode === "coach" ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground"}`}>Coach pas à pas</button>
        <button onClick={() => setMode("director")} className={`flex-1 rounded-sm px-2 py-1.5 text-xs ${mode === "director" ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground"}`}>Directeur / Créateur</button>
      </div>
      <div className="shrink-0 space-y-1.5 border-b border-border p-2 text-[11px]">
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">Modèle IA</span>
          <select value={activeModel ?? ""} onChange={(e) => setModel(e.target.value)} aria-label="Modèle IA" className="min-w-0 flex-1 rounded-sm border border-input bg-background px-1.5 py-1">
            {(models.data?.models ?? []).map((m) => <option key={m} value={m}>{m.replace("openai/", "")}</option>)}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex shrink-0 cursor-pointer items-center gap-1 rounded-sm bg-secondary px-2 py-1 hover:bg-accent"><ImagePlus className="h-3.5 w-3.5" />Ajouter assets
            <input type="file" multiple accept=".glb,.gltf,.hdr,image/*" className="hidden" aria-label="Ajouter assets" onChange={(e) => { if (e.target.files?.length) onAddAssets(e.target.files); e.target.value = ""; }} />
          </label>
          <span className="truncate text-muted-foreground">{assets.length ? `${assets.length} asset${assets.length > 1 ? "s" : ""} pour l'IA` : "Modèles .glb, textures, HDRI"}</span>
        </div>
        {assets.length > 0 && <div className="flex max-h-16 flex-wrap gap-1 overflow-y-auto">{assets.map((a) => { const I = a.type === "model" ? Package : a.type === "hdri" ? Sun : ImagePlus; return <span key={a.id} title={a.name} className="flex max-w-[9rem] items-center gap-1 rounded-sm bg-accent px-1.5 py-0.5"><I className="h-3 w-3 shrink-0" /><span className="truncate">{a.name}</span></span>; })}</div>}
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2 text-xs">
        {msgs.length === 0 && (
          <div className="space-y-1.5">
            <p className="text-muted-foreground">{mode === "coach" ? "L'IA lit ta scène et te guide réglage par réglage." : "L'IA construit la scène : lumière, météo, objets, tes assets et textures, réglages de jeu."}</p>
            {suggestions.map((s) => <button key={s} onClick={() => setPrompt(s)} className="block w-full rounded-sm border border-border px-2 py-1.5 text-left hover:bg-accent">{s}</button>)}
          </div>
        )}
        {msgs.map((x, i) => (
          <div key={i} className={`whitespace-pre-wrap rounded-sm px-2 py-1.5 ${x.role === "user" ? "ml-6 bg-accent" : "mr-2 bg-secondary"}`}>
            {x.text}{x.applied ? <span className="mt-1 block text-[10px] text-success">✓ Réglages appliqués à la scène</span> : null}
          </div>
        ))}
        {m.isPending && <div className="animate-pulse text-muted-foreground">Analyse de la scène…</div>}
      </div>
      <div className="shrink-0 space-y-1 border-t border-border p-2">
        <label className="flex items-center gap-2 text-[11px] text-muted-foreground"><input type="checkbox" checked={withShot} onChange={(e) => setWithShot(e.target.checked)} /> Joindre une capture du viewport</label>
        <div className="flex gap-1">
          <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} rows={2} placeholder="Décris l'ambiance ou pose une question…" className="min-w-0 flex-1 resize-none rounded-sm border border-input bg-background px-2 py-1 text-xs" />
          <button onClick={send} disabled={m.isPending || !prompt.trim()} className="rounded-sm bg-primary px-3 text-xs text-primary-foreground disabled:opacity-50">Envoyer</button>
        </div>
      </div>
    </div>
  );
}
