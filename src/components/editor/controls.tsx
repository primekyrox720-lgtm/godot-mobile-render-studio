import type { ReactNode } from "react";

export function Slider({ label, value, min, max, step, onChange, unit, digits = 2 }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; unit?: string; digits?: number }) {
  return (
    <label className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 text-xs">
      <span className="truncate text-muted-foreground">{label}</span>
      <input
        type="number"
        value={Number(value.toFixed(digits))}
        step={step}
        min={min}
        max={max}
        onChange={(e) => { const v = parseFloat(e.target.value); if (!Number.isNaN(v)) onChange(v); }}
        className="w-20 rounded-sm border border-input bg-background px-1.5 py-0.5 text-right font-mono text-foreground"
        aria-label={`${label} valeur`}
      />
      <input type="range" className="slider col-span-2" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))} />
      {unit ? <span className="sr-only">{unit}</span> : null}
    </label>
  );
}

export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-2 py-1 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-[var(--primary)]" />
    </label>
  );
}

export function Select<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
  return (
    <label className="flex items-center justify-between gap-2 py-1 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <select
        value={String(value)}
        onChange={(e) => { const o = options.find((x) => String(x.value) === e.target.value); if (o) onChange(o.value); }}
        className="rounded-sm border border-input bg-background px-1.5 py-1 text-foreground"
      >
        {options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
      </select>
    </label>
  );
}

export function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex items-center justify-between gap-2 py-1 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="h-7 w-12 rounded-sm border border-input bg-background" />
    </label>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details open className="border-b border-border">
      <summary className="cursor-pointer select-none bg-secondary px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-secondary-foreground">{title}</summary>
      <div className="space-y-1.5 px-3 py-2">{children}</div>
    </details>
  );
}
