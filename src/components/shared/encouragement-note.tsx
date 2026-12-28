"use client";

import { encouragementForStatus, encouragementLine, type EncouragementScene } from "@/lib/encouragement";
import { useEncouragementMode } from "@/lib/encouragement-preference";
import type { ApplicationStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * Small encouragement copy. Renders nothing unless the user turned 鼓励模式 on.
 * Copy stays factual: it acknowledges the step taken, never the person's ability.
 */
export function EncouragementNote({
  scene,
  seed = 0,
  className,
}: {
  scene: EncouragementScene;
  seed?: number;
  className?: string;
}) {
  const enabled = useEncouragementMode();
  if (!enabled) return null;
  return (
    <p className={cn("text-sm leading-6 text-muted-foreground", className)}>
      {encouragementLine(scene, seed)}
    </p>
  );
}

/** Per-application line: acknowledged the step, never a verdict on the person. */
export function StatusEncouragement({
  status,
  seed = 0,
  className,
}: {
  status: ApplicationStatus;
  seed?: number;
  className?: string;
}) {
  const enabled = useEncouragementMode();
  if (!enabled) return null;
  const line = encouragementForStatus(status, seed);
  if (!line) return null;
  return <p className={cn("mt-2 text-xs leading-5 text-muted-foreground", className)}>{line}</p>;
}
