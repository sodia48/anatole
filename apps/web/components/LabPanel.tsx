"use client";
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { useAccount } from "@/components/providers/AccountProvider";

// Keep the server's loading state until React has committed this particular boundary.
export function LabPanel({ children, alerts }: { children: ReactNode; alerts?: boolean }) {
  const { user } = useAccount();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (alerts && ref.current) ref.current.dataset.account = user?.id ?? "";
    ref.current?.setAttribute("data-ready", "");
  }, [alerts, user?.id]);
  return <div ref={ref} data-lab-panel className="lab-content">{children}</div>;
}
