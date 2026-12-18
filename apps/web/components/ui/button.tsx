import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/**
 * The dashboard's button, as a typed variant surface.
 *
 * Values are the existing `.btn` rules from styles/components.css, so a
 * swapped `<button className="btn">` renders pixel-identically.
 */
const buttonVariants = cva(
  "inline-flex cursor-pointer items-center gap-1.5 rounded-sm border font-semibold whitespace-nowrap no-underline " +
    "transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-leaf-2 " +
    "disabled:cursor-not-allowed disabled:opacity-60",
  {
    variants: {
      variant: {
        default: "border-line bg-card text-ink hover:border-leaf",
        primary: "border-leaf bg-leaf text-on-leaf hover:border-leaf-2 hover:bg-leaf-2",
        ghost: "border-transparent bg-transparent text-leaf hover:border-transparent hover:text-leaf-2",
        destructive: "border-crit bg-crit text-on-leaf hover:border-crit hover:bg-crit/90",
      },
      size: {
        default: "px-[13px] py-[7px] text-[13.5px]",
        sm: "px-2.5 py-1 text-[12.5px]",
        icon: "size-8 justify-center p-0",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export type ButtonProps = ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    /** Render the child element (e.g. an `<a>` or `<label>`) with button styling. */
    asChild?: boolean;
  };

export function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
  const Component = asChild ? Slot : "button";
  return <Component className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

export { buttonVariants };
