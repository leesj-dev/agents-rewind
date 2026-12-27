import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { twMerge } from "tailwind-merge";

const buttonVariants = cva(
  "relative inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-[var(--control-radius,10px)] font-semibold whitespace-nowrap transition-opacity select-none disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--contrast-ring,currentColor)]",
  {
    variants: {
      variant: {
        default:
          "bg-[var(--primary,#3B1A9E)] text-[var(--contrast-primary-foreground,#FFFFFF)] hover:opacity-90",
        secondary:
          "bg-[var(--secondary,rgba(255,255,255,0.12))] text-[var(--contrast-secondary-foreground,currentColor)] hover:opacity-90",
        ghost:
          "bg-transparent text-[var(--contrast-foreground,currentColor)] hover:bg-[var(--contrast-accent,rgba(128,128,128,0.14))]",
      },
      size: {
        sm: "h-8 px-3 text-xs",
        md: "h-9 px-3.5 text-sm",
        lg: "h-10 px-4 text-sm",
        touch: "h-11 px-4 text-sm",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "md",
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, type = "button", ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={twMerge(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
