"use client";

import { ThemeProvider, ToastProvider, TooltipProvider } from "@knitted/ui";
import { LoadBar } from "@/components/LoadBar";
import { FollowBar } from "@/components/FollowBar";
import { HydratedMark } from "@/components/HydratedMark";
import { ModelDone } from "@/components/ModelDone";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <TooltipProvider>
        <ToastProvider><HydratedMark /><LoadBar />{children}<ModelDone /><FollowBar /></ToastProvider>
      </TooltipProvider>
    </ThemeProvider>
  );
}
