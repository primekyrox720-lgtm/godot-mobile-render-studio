import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

const Editor = lazy(() => import("@/components/editor/Editor"));

export const Route = createFileRoute("/")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Lumen — moteur 3D photoréaliste mobile" },
      { name: "description", content: "Éditeur 3D mobile-first inspiré de Godot : rendu HDR 4K, ombres douces, sols mouillés et copilote IA." },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <Suspense fallback={<div className="fixed inset-0 flex items-center justify-center bg-background font-mono text-sm text-muted-foreground">Initialisation du moteur…</div>}>
      <Editor />
    </Suspense>
  );
}
