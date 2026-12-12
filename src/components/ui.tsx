"use client";
import type { ReactNode } from "react";
import { isImageAvatar } from "@/lib/profile";
import type { RiderStatus } from "@/lib/types";

export function Avatar({ value, color, size = 36 }: { value: string | null; color?: string; size?: number }) {
  const style = { width: size, height: size, borderColor: color ?? "#1c2533" };
  if (isImageAvatar(value))
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={value!} alt="" style={style} className="rounded-full border-2 object-cover shrink-0" />;
  return (
    <span style={{ ...style, fontSize: size * 0.5 }} className="rounded-full border-2 grid place-items-center bg-panel shrink-0">
      {value || "🏍️"}
    </span>
  );
}

const STATUS: Record<RiderStatus, { label: string; cls: string }> = {
  online: { label: "Live", cls: "bg-neon/15 text-neon" },
  stale: { label: "Weak signal", cls: "bg-warn/15 text-warn" },
  offline: { label: "Offline", cls: "bg-white/10 text-white/50" },
  paused: { label: "Paused", cls: "bg-white/10 text-white/60" },
  stopped: { label: "Not sharing", cls: "bg-danger/15 text-danger" },
  waiting: { label: "No GPS yet", cls: "bg-white/10 text-white/50" },
};

export function StatusPill({ status }: { status: RiderStatus }) {
  const s = STATUS[status];
  return <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${s.cls}`}>{s.label}</span>;
}

export function Button({
  children,
  onClick,
  variant = "primary",
  disabled,
  type = "button",
  className = "",
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "ghost" | "danger" | "volt";
  disabled?: boolean;
  type?: "button" | "submit";
  className?: string;
}) {
  const v = {
    primary: "bg-neon text-bg shadow-neon",
    volt: "bg-volt text-bg shadow-volt",
    ghost: "bg-white/5 text-white border border-line",
    danger: "bg-danger text-[#fff]",
  }[variant];
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`h-12 px-5 rounded-2xl font-bold text-[15px] active:scale-[.98] transition disabled:opacity-40 ${v} ${className}`}
    >
      {children}
    </button>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`bg-panel/90 border border-line rounded-2xl ${className}`}>{children}</div>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[13px] font-semibold text-white/60 mb-1.5">{label}</span>
      {children}
    </label>
  );
}

export const inputCls =
  "w-full h-12 px-4 rounded-2xl bg-bg border border-line text-white placeholder:text-white/30 focus:outline-none focus:border-neon";
