"use client"

import { useTheme } from "next-themes"
import {
  ToasterPrimitive,
  type ToasterProps,
} from "./nexus-sonner"

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()

  return (
    <ToasterPrimitive
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
        } as React.CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
export { toast } from "./nexus-sonner"
export type {
  NexusToast,
  NexusToastOptions,
  ToasterProps,
} from "./nexus-sonner"
