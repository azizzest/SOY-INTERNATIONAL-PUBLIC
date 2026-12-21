import type { ReactNode, SVGProps } from "react";

export type AppIconName = "home" | "learn" | "universities" | "account";

const iconPaths: Record<AppIconName, ReactNode> = {
  home: <><path d="m3 10 9-7 9 7" /><path d="M5 9.5V21h14V9.5" /><path d="M9 21v-6h6v6" /></>,
  learn: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z" /><path d="M4 5.5v16" /><path d="M8 7h8M8 11h8" /></>,
  universities: <><path d="m3 8 9-5 9 5" /><path d="M4 9h16M5 20h14" /><path d="M7 10v8M12 10v8M17 10v8" /><path d="M3 21h18" /></>,
  account: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
};

export function AppIcon({ name, ...props }: SVGProps<SVGSVGElement> & { readonly name: AppIconName }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...props}>{iconPaths[name]}</svg>;
}
