"use client"

import * as React from "react"

import { cn } from "@/lib/utils"
import { ProgressPrimitive } from "./nexus-primitives"

function Progress({
  className,
  value,
  ...props
}: React.ComponentProps<typeof ProgressPrimitive>) {
  return (
    <ProgressPrimitive
      data-slot="progress"
      value={value}
      indicatorSlot="progress-indicator"
      indicatorClassName="bg-primary absolute top-0 h-full transition-all"
      className={cn(
        "bg-primary/20 relative h-2 w-full overflow-hidden rounded-full",
        className
      )}
      {...props}
    />
  )
}

export { Progress }
