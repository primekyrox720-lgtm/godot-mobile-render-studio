import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Box, ImagePlus, Package, Sparkles, Sun, Wrench } from "lucide-react";
import { askCopilot, getCopilotModels, sculptFromImage, refineSculptWithImage } from "@/lib/copilot.functions";
import { objectToParts, sanitizeParts } from "@/engine/types";
import type { ScenePatch, SceneState } from "@/engine/types";
import type { AssetInfo } from "@/engine/assets";
import type { AiAction } from "./Editor";

type Msg = { role: "user" | "ai"; text: string; applied?: boolean };

export function Copilot({
  state,
  selectedId,
  assets,
  onAddAssets,
  screenshot,
  onApply,
  onActions,
  initialMode = "director",
}: {
  state: SceneState;
  selectedId: string | null;
  assets: AssetInfo[];
  onAddAssets: (f: FileList) => unknown;
  screenshot: () => string | null;
  onApply: (p: ScenePatch) => void;
  onActions: (a: AiAction[]) => Promise<number>;
  initialMode?: "coach" | "director" | "sculpt" | "refine";
}) {
  const ask = useServerFn(askCopilot);
  const fetchModels = useServerFn(getCopilotModels);
  const models = useQuery({ queryKey: ["copilot-models"], queryFn: () => fetchModels(), staleTime: 600_000 });
  const [model, setModel] = useState<string | null>(null);
  const activeModel = model ?? models.data?.default;
  const [mode, setMode] = useState<"coach" | "director" | "sculpt" | "refine">(initialMode);

  const sculpt = useServerFn(sculptFromImage);
  const refine = useServerFn(refineSculptWithImage);

  const [photo, setPhoto] = useState<string | null>(null);
  const [targetIdOverride, setTargetIdOverride] = useState<string | null>(null);
  const effectiveTargetId = targetIdOverride ?? selectedId ?? state.objects[0]?.id ?? null;
  const targetObject = state.objects.find((o) => o.id === effectiveTargetId) ?? null;

  const loadPhoto = (f: File) => {
    const img = new Image();
    const url = URL.createObjectURL(f);
    img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext("2d")?.drawImage(img, 0, 0, c.width, c.height);
      setPhoto(c.toDataURL("image/jpeg", 0.85));
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  // Sculpt Mutation (Create new 3D model)
  const sm = useMutation({
    mutationFn: (hint: string) => sculpt({ data: { image: photo!, hint, ...(activeModel ? { model: activeModel } : {}) } }),
    onSuccess: (res: any) => {
      if (res.error || !res.parts) {
        setMsgs((x) => [...x, { role: "ai", text: `⚠ ${res.error ?? "Aucun modèle produit"}` }]);
        return;
      }
      const parts = sanitizeParts(JSON.parse(res.parts));
      if (!parts.length) {
        setMsgs((x) => [...x, { role: "ai", text: "⚠ L'IA n'a pas pu décomposer cette image." }]);
        return;
      }
      const n = state.objects.filter((o) => o.kind === "sculpt").length;
      onApply({
        objects: [{ id: `sculpt-${Date.now().toString(36)}`, kind: "sculpt", name: res.name || "Modèle IA", parts, position: [n % 2 ? 3 : -3, 0, 4 - n * 5] }],
      });
      setMsgs((x) => [...x, { role: "ai", text: `${res.text}\n\n🧱 ${parts.length} pièces assemblées en 3D dans la scène.`, applied: true }]);
    },
    onError: () => setMsgs((x) => [...x, { role: "ai", text: "⚠ La modélisation a échoué." }]),
  });

  // Refine Mutation (Refine geometry & parts of existing model with Image + Retouching instructions)
  const rm = useMutation({
    mutationFn: (hint: string) => {
      const existingParts = targetObject ? objectToParts(targetObject) : [];
      return refine({
        data: {
          image: photo || undefined,
          hint,
          objectName: targetObject?.name || "Modèle 3D",
          existingParts,
          ...(activeModel ? { model: activeModel } : {}),
        },
      });
    },
    onSuccess: (res: any) => {
      if (res.error || !res.parts) {
        setMsgs((x) => [...x, { role: "ai", text: `⚠ ${res.error ?? "Affinage impossible"}` }]);
        return;
      }
      const refinedParts = sanitizeParts(JSON.parse(res.parts));
      if (!refinedParts.length) {
        setMsgs((x) => [...x, { role: "ai", text: "⚠ Impossible d'assembler la géométrie affinée." }]);
        return;
      }
      const targetId = targetObject?.id || `sculpt-${Date.now().toString(36)}`;
      onApply({
        objects: [{ id: targetId, kind: "sculpt", name: res.name || targetObject?.name || "Modèle affiné", parts: refinedParts }],
      });
      setMsgs((x) => [
        ...x,
        {
          role: "ai",
          text: `✨ ${res.text}\n\n📐 Géométrie affinée : ${refinedParts.length} pièces mises à jour sur "${targetObject?.name || targetId}".`,
          applied: true,
        },
      ]);
    },
    onError: () => setMsgs((x) => [...x, { role: "ai", text: "⚠ L'affinage de la géométrie a échoué." }]),
  });

  const [prompt, setPrompt] = useState("");
  const [withShot, setWithShot] = useState(true);
  const [msgs, setMsgs] = useState<Msg[]>([]);

  const m = useMutation({
    mutationFn: (v: { prompt: string }) => {
      const shot = withShot ? screenshot() : null;
      const assetList = JSON.stringify(assets.map(({ id, name, type, sizeKB }) => ({ id, name, type, sizeKB })));
      return ask({ data: { mode, prompt: v.prompt, scene: JSON.stringify(state), assets: assetList, ...(activeModel ? { model: activeModel } : {}), ...(shot ? { screenshot: shot } : {}) } });
    },
    onSuccess: async (res: any) => {
      if (res.error) {
        setMsgs((x) => [...x, { role: "ai", text: `⚠ ${res.error}` }]);
        return;
      }
      if (res.patch) onApply(JSON.parse(res.patch) as ScenePatch);
      const n = res.actions ? await onActions(JSON.parse(res.actions) as AiAction[]) : 0;
      setMsgs((x) => [...x, { role: "ai", text: res.text + (n ? `\n\n🧩 ${n} asset${n > 1 ? "s" : ""} intégré${n > 1 ? "s" : ""}` : ""), applied: !!res.patch || n > 0 }]);
    },
    onError: () => setMsgs((x) => [...x, { role: "ai", text: "⚠ Le copilote n'a pas pu répondre." }]),
  });

  const busy = m.isPending || sm.isPending || rm.isPending;

  const send = () => {
    const p = prompt.trim();
    if (mode === "refine") {
      if (!p && !photo) return;
      setMsgs((x) => [
        ...x,
        {
          role: "user",
          text: `🛠 Retouche 3D sur "${targetObject?.name || "Modèle"}": ${p || "Ajuster selon l'image fournie"}${photo ? " [Photo jointe]" : ""}`,
        },
      ]);
      setPrompt("");
      rm.mutate(p);
      return;
    }
    if (mode === "sculpt") {
      if (!photo || busy) return;
      setMsgs((x) => [...x, { role: "user", text: `📷 Modéliser en 3D${p ? ` : ${p}` : ""}` }]);
      setPrompt("");
      sm.mutate(p);
      return;
    }
    if (!p || busy) return;
    setMsgs((x) => [...x, { role: "user", text: p }]);
    setPrompt("");
    m.mutate({ prompt: p });
  };

  const suggestions =
    mode === "refine"
      ? [
          "Élargir les roues et le châssis, abaisser la garde au sol",
          "Ajouter un aileron arrière imposant et des entrées d'air",
          "Arrondir la carrosserie et affiner les proportions",
          "Finition métallisée chrome sombre avec optiques détaillées",
        ]
      : mode === "sculpt"
      ? ["Voiture de sport profilée, garde les proportions", "Personnage debout, taille 1,80 m avec membres articulés", "Moto futuriste vue de profil"]
      : mode === "coach"
      ? ["Comment rendre cette rue plus photoréaliste ?", "Mes ombres semblent fausses, aide-moi", "Optimise pour un téléphone milieu de gamme"]
      : [
          "Utilise mes assets pour construire une rue jouable",
          "Nuit pluvieuse, lampadaires, ambiance cinéma",
          "Ajoute une rangée d'immeubles et des voitures garées",
          "Rends le perso plus rapide et la caméra plus proche",
        ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 gap-1 border-b border-border bg-card p-1.5 pr-8 lg:pr-2">
        <button
          onClick={() => setMode("coach")}
          className={`flex-1 rounded-sm px-1.5 py-1 text-[11px] font-medium ${mode === "coach" ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground hover:bg-accent"}`}
        >
          Coach
        </button>
        <button
          onClick={() => setMode("director")}
          className={`flex-1 rounded-sm px-1.5 py-1 text-[11px] font-medium ${mode === "director" ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground hover:bg-accent"}`}
        >
          Créer
        </button>
        <button
          onClick={() => setMode("sculpt")}
          className={`flex-1 rounded-sm px-1.5 py-1 text-[11px] font-medium ${mode === "sculpt" ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground hover:bg-accent"}`}
        >
          Photo→3D
        </button>
        <button
          onClick={() => setMode("refine")}
          className={`flex-1 rounded-sm px-1.5 py-1 text-[11px] font-medium flex items-center justify-center gap-1 ${mode === "refine" ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground hover:bg-accent"}`}
        >
          <Sparkles className="h-3 w-3" />
          Affiner
        </button>
      </div>

      <div className="shrink-0 space-y-1.5 border-b border-border p-2 text-[11px]">
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">Modèle IA</span>
          <select value={activeModel ?? ""} onChange={(e) => setModel(e.target.value)} aria-label="Modèle IA" className="min-w-0 flex-1 rounded-sm border border-input bg-background px-1.5 py-1">
            {(models.data?.models ?? []).map((m) => (
              <option key={m} value={m}>
                {m.replace("openai/", "")}
              </option>
            ))}
          </select>
        </div>

        {mode === "refine" && (
          <div className="flex items-center gap-2 rounded-sm bg-accent/50 p-1.5">
            <Wrench className="h-3.5 w-3.5 shrink-0 text-primary" />
            <span className="shrink-0 font-medium text-foreground">Objet :</span>
            <select
              value={effectiveTargetId ?? ""}
              onChange={(e) => setTargetIdOverride(e.target.value)}
              className="min-w-0 flex-1 rounded-sm border border-input bg-background px-1 py-0.5 text-[11px]"
            >
              {state.objects.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} {o.kind === "sculpt" ? `(${o.parts?.length ?? 0} pièces)` : `[${o.kind}]`}
                </option>
              ))}
            </select>
          </div>
        )}

        {(mode === "coach" || mode === "director") && (
          <div className="flex items-center gap-2">
            <label className="flex shrink-0 cursor-pointer items-center gap-1 rounded-sm bg-secondary px-2 py-1 hover:bg-accent">
              <ImagePlus className="h-3.5 w-3.5" />
              Ajouter assets
              <input type="file" multiple accept=".glb,.gltf,.hdr,image/*" className="hidden" aria-label="Ajouter assets" onChange={(e) => { if (e.target.files?.length) onAddAssets(e.target.files); e.target.value = ""; }} />
            </label>
            <span className="truncate text-muted-foreground">{assets.length ? `${assets.length} asset${assets.length > 1 ? "s" : ""} pour l'IA` : "Modèles .glb, textures, HDRI"}</span>
          </div>
        )}

        {assets.length > 0 && (mode === "coach" || mode === "director") && (
          <div className="flex max-h-16 flex-wrap gap-1 overflow-y-auto">
            {assets.map((a) => {
              const I = a.type === "model" ? Package : a.type === "hdri" ? Sun : ImagePlus;
              return (
                <span key={a.id} title={a.name} className="flex max-w-[9rem] items-center gap-1 rounded-sm bg-accent px-1.5 py-0.5">
                  <I className="h-3 w-3 shrink-0" />
                  <span className="truncate">{a.name}</span>
                </span>
              );
            })}
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2 text-xs">
        {msgs.length === 0 && (
          <div className="space-y-1.5">
            <p className="text-muted-foreground">
              {mode === "refine"
                ? "Fournis une photo/croquis de référence et des consignes de retouche : l'IA affine et réassemble les pièces et la géométrie de l'objet sélectionné en 3D."
                : mode === "sculpt"
                ? "Importe une photo ou capture d'un véhicule ou perso : l'IA le décompose en pièces et le réassemble en modèle 3D dans la scène."
                : mode === "coach"
                ? "L'IA lit ta scène et te guide réglage par réglage."
                : "L'IA construit la scène : lumière, météo, objets, tes assets et textures, réglages de jeu."}
            </p>
            {suggestions.map((s) => (
              <button key={s} onClick={() => setPrompt(s)} className="block w-full rounded-sm border border-border px-2 py-1.5 text-left hover:bg-accent text-[11px]">
                {s}
              </button>
            ))}
          </div>
        )}
        {msgs.map((x, i) => (
          <div key={i} className={`whitespace-pre-wrap rounded-sm px-2 py-1.5 ${x.role === "user" ? "ml-6 bg-accent" : "mr-2 bg-secondary"}`}>
            {x.text}
            {x.applied ? <span className="mt-1 block text-[10px] text-success font-medium">✓ Appliqué à la scène</span> : null}
          </div>
        ))}
        {m.isPending && <div className="animate-pulse text-muted-foreground text-xs">Analyse de la scène…</div>}
        {sm.isPending && <div className="animate-pulse text-muted-foreground text-xs">Décomposition de la photo et assemblage des polygones…</div>}
        {rm.isPending && <div className="animate-pulse text-muted-foreground text-xs">Affinage de la géométrie et des pièces via AI Gateway…</div>}
      </div>

      <div className="shrink-0 space-y-1.5 border-t border-border p-2">
        {mode === "sculpt" || mode === "refine" ? (
          <div className="flex items-center gap-2 text-[11px]">
            <label className="flex shrink-0 cursor-pointer items-center gap-1 rounded-sm bg-secondary px-2 py-1 hover:bg-accent">
              <Box className="h-3.5 w-3.5" />
              {photo ? "Changer la photo" : mode === "refine" ? "Photo/croquis de retouche" : "Choisir une photo"}
              <input
                type="file"
                accept="image/*"
                className="hidden"
                aria-label="Photo de référence"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) loadPhoto(f);
                  e.target.value = "";
                }}
              />
            </label>
            {photo && (
              <div className="relative">
                <img src={photo} alt="Référence de retouche" className="h-10 w-14 rounded-sm object-cover border border-border" />
                <button
                  onClick={() => setPhoto(null)}
                  className="absolute -top-1 -right-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-destructive text-[9px] text-destructive-foreground"
                  title="Supprimer la photo"
                >
                  ×
                </button>
              </div>
            )}
            {mode === "refine" && !photo && (
              <span className="text-[10px] text-muted-foreground truncate">Optionnel si consigne textuelle</span>
            )}
          </div>
        ) : (
          <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <input type="checkbox" checked={withShot} onChange={(e) => setWithShot(e.target.checked)} /> Joindre une capture du viewport
          </label>
        )}

        <div className="flex gap-1">
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            rows={2}
            placeholder={
              mode === "refine"
                ? "Consignes de retouche géométrique (ex: élargir le châssis, aileron arrière, phares arrondis...)"
                : mode === "sculpt"
                ? "Précisions (optionnel) : type, proportions, détails..."
                : mode === "director"
                ? "Décris le jeu ou la scène à créer…"
                : "Pose une question…"
            }
            className="min-w-0 flex-1 resize-none rounded-sm border border-input bg-background px-2 py-1 text-xs"
          />
          <button
            onClick={send}
            disabled={busy || (mode === "sculpt" ? !photo : mode === "refine" ? !prompt.trim() && !photo : !prompt.trim())}
            className="rounded-sm bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-50"
          >
            {mode === "refine" ? "Affiner" : mode === "sculpt" ? "Modéliser" : "Envoyer"}
          </button>
        </div>
      </div>
    </div>
  );
}
