import { Slot } from "@radix-ui/react-slot";
import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/** Card shell: same background, border, radius and padding as the old `.card`. */
export function Card({ className, asChild = false, ...props }: ComponentProps<"div"> & { asChild?: boolean }) {
  const Component = asChild ? Slot : "div";
  return (
    <Component
      className={cn("min-w-0 rounded-lg border border-line bg-card p-[16px_18px] shadow-tile", className)}
      {...props}
    />
  );
}

/** Header row of a card: title on the left, actions pinned right. */
export function CardHeader({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("mb-3 flex flex-wrap items-center gap-[10px]", className)} {...props} />;
}

/** Card title with an optional leading icon. */
export function CardTitle({ className, ...props }: ComponentProps<"h2">) {
  return <h2 className={cn("m-0 flex items-center gap-2 text-base font-bold", className)} {...props} />;
}

export function CardActions({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("ml-auto flex items-center gap-2", className)} {...props} />;
}
