import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/**
 * Data table, matching the `table/th/td` rules in styles/components.css.
 *
 * The wrapper owns horizontal scrolling so a wide table never breaks the
 * page grid on a phone.
 */
export function Table({ className, ...props }: ComponentProps<"table">) {
  return (
    <div className="w-full overflow-x-auto overscroll-x-contain [scrollbar-width:thin]">
      <table className={cn("w-full border-collapse text-[13.5px]", className)} {...props} />
    </div>
  );
}

export function THead({ className, ...props }: ComponentProps<"thead">) {
  return <thead className={cn(className)} {...props} />;
}

export function TBody({ className, ...props }: ComponentProps<"tbody">) {
  return <tbody className={cn("[&>tr:last-child>td]:border-b-0", className)} {...props} />;
}

export function TR({ className, ...props }: ComponentProps<"tr">) {
  return <tr className={cn(className)} {...props} />;
}

export function TH({ className, ...props }: ComponentProps<"th">) {
  return (
    <th
      className={cn(
        "border-b border-line px-2.5 py-2.5 text-left text-[12.5px] font-semibold whitespace-nowrap text-ink-2",
        className,
      )}
      {...props}
    />
  );
}

export function TD({ className, ...props }: ComponentProps<"td">) {
  return (
    <td
      className={cn("border-b border-line px-2.5 py-2.5 align-middle", className)}
      {...props}
    />
  );
}
