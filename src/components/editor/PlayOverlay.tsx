import { useRef, useState } from "react";
import { X } from "lucide-react";
import type { Engine } from "@/engine/Engine";

export function PlayOverlay({ engine, onExit }: { engine: Engine | null; onExit: () => void }) {
  const look = useRef<{ id: number; x: number; y: number } | null>(null);
  const stick = useRef<{ id: number; cx: number; cy: number } | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const R = 48;

  return (
    <div
      className="absolute inset-0 z-[5] touch-none select-none"
      data-testid="play-overlay"
      onPointerDown={(e) => { if (!look.current) { look.current = { id: e.pointerId, x: e.clientX, y: e.clientY }; (e.target as HTMLElement).setPointerCapture(e.pointerId); } }}
      onPointerMove={(e) => { const l = look.current; if (!l || l.id !== e.pointerId) return; engine?.look(e.clientX - l.x, e.clientY - l.y); l.x = e.clientX; l.y = e.clientY; }}
      onPointerUp={(e) => { if (look.current?.id === e.pointerId) look.current = null; }}
      onPointerCancel={() => { look.current = null; }}
    >
      <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-sm bg-background/80 px-3 py-1 text-center text-[11px] text-muted-foreground backdrop-blur-sm">
        ZQSD / WASD · Maj = courir · Espace = sauter · glisser = regarder
      </div>
      <button onPointerDown={(e) => e.stopPropagation()} onClick={onExit} className="absolute right-2 top-2 flex items-center gap-1 rounded-sm bg-primary px-3 py-1.5 text-xs text-primary-foreground" aria-label="Quitter le jeu"><X className="h-3.5 w-3.5" />Quitter</button>
      <div
        className="absolute bottom-6 left-6 h-28 w-28 rounded-full border border-border bg-background/40 backdrop-blur-sm"
        aria-label="Joystick"
        onPointerDown={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); stick.current = { id: e.pointerId, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => {
          const s = stick.current; if (!s || s.id !== e.pointerId) return; e.stopPropagation();
          let dx = e.clientX - s.cx, dy = e.clientY - s.cy; const d = Math.hypot(dx, dy); if (d > R) { dx *= R / d; dy *= R / d; }
          setKnob({ x: dx, y: dy }); engine?.setMoveInput(dx / R, -dy / R);
        }}
        onPointerUp={(e) => { e.stopPropagation(); stick.current = null; setKnob({ x: 0, y: 0 }); engine?.setMoveInput(0, 0); }}
        onPointerCancel={() => { stick.current = null; setKnob({ x: 0, y: 0 }); engine?.setMoveInput(0, 0); }}
      >
        <div className="absolute left-1/2 top-1/2 h-12 w-12 rounded-full bg-primary/80" style={{ transform: `translate(calc(-50% + ${knob.x}px), calc(-50% + ${knob.y}px))` }} />
      </div>
      <button onPointerDown={(e) => { e.stopPropagation(); engine?.jump(); }} className="absolute bottom-8 right-6 h-20 w-20 rounded-full bg-primary/80 text-xs font-semibold text-primary-foreground" aria-label="Sauter">SAUT</button>
    </div>
  );
}
