"use client";
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

// Keep the server's loading state until React has committed this particular boundary.
export function LabPanel({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.setAttribute("data-ready", "");
  }, []);
  return <div ref={ref} data-lab-panel className="lab-content">{children}</div>;
}
