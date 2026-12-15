"use client";

/* ==========================================================================
   Skeleton loaders — one set of placeholders for every loading state:
   session check, first farm-data load (shell), charts with no points yet,
   and tables/forms. Sizes mirror the real cards so layout does not jump
   when data arrives. Motion respects prefers-reduced-motion (Skeleton).
   ========================================================================== */

import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

function Bars({ widths = ["w-1/3", "w-full", "w-5/6"], bar = "h-3.5" }: { widths?: string[]; bar?: string }) {
  return (
    <div className="grid gap-2" aria-hidden="true">
      {widths.map((w, i) => (
        <Skeleton key={i} className={cn(bar, w)} />
      ))}
    </div>
  );
}

export function ChartSkeleton({ height = 260, className }: { height?: number; className?: string }) {
  return (
    <div role="status" aria-label="Loading chart" className={className}>
      <span className="sr-only">Loading chart…</span>
      <Skeleton className="w-full rounded-lg" style={{ height }} />
    </div>
  );
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading table" className="grid gap-2">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-10 w-full rounded-md" />
      ))}
    </div>
  );
}

export function FormSkeleton({ fields = 3 }: { fields?: number }) {
  return (
    <div role="status" aria-label="Loading form" className="grid gap-3">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: fields }).map((_, i) => (
        <div key={i} className="grid gap-1.5" aria-hidden="true">
          <Skeleton className="h-3.5 w-1/4" />
          <Skeleton className="h-[54px] w-full rounded-lg" />
        </div>
      ))}
    </div>
  );
}

function TileSkeleton() {
  return (
    <Card className="flex items-start gap-3 p-3.5">
      <Skeleton className="size-10 flex-none rounded-full" />
      <div className="grid flex-1 gap-2">
        <Skeleton className="h-3.5 w-2/3" />
        <Skeleton className="h-7 w-4/5" />
        <Skeleton className="h-3.5 w-1/2" />
      </div>
    </Card>
  );
}

/** Full-page placeholder shown inside the shell until farm data is ready. */
export function DashboardSkeleton() {
  return (
    <div role="status" aria-label="Loading dashboard" className="grid gap-4">
      <span className="sr-only">Loading dashboard…</span>
      <Card aria-hidden="true">
        <div className="grid gap-2">
          <Skeleton className="h-7 w-1/3" />
          <Skeleton className="h-3.5 w-2/3" />
          <Skeleton className="h-2.5 w-full rounded-full" />
        </div>
      </Card>
      <div className="tiles" aria-hidden="true">
        <TileSkeleton />
        <TileSkeleton />
        <TileSkeleton />
        <TileSkeleton />
      </div>
      <div className="grid g-main" aria-hidden="true">
        <Card>
          <Bars widths={["w-1/4", "w-full"]} />
          <div className="mt-3">
            <Skeleton className="h-56 w-full rounded-lg" />
          </div>
        </Card>
        <Card>
          <Bars widths={["w-2/5", "w-full", "w-5/6", "w-3/5"]} />
        </Card>
      </div>
      <Card aria-hidden="true">
        <Bars widths={["w-1/5", "w-full", "w-4/5"]} />
      </Card>
    </div>
  );
}

/** Centered placeholder while the session check runs (auth gate). */
export function SessionSkeleton() {
  return (
    <div role="status" aria-label="Checking your session" className="grid min-h-[100dvh] place-items-center p-4">
      <span className="sr-only">Checking your session…</span>
      <Card className="w-full max-w-[420px] p-6" aria-hidden="true">
        <div className="grid gap-4">
          <Skeleton className="mx-auto h-8 w-16 rounded-full" />
          <Skeleton className="mx-auto h-6 w-2/3" />
          <Skeleton className="mx-auto h-3.5 w-1/2" />
          <FormSkeleton fields={2} />
          <Skeleton className="h-12 w-full rounded-lg" />
        </div>
      </Card>
    </div>
  );
}
