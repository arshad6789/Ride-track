"use client";
import { supabase, ensureSession } from "./supabase";

export interface Profile {
  name: string;
  avatar: string; // emoji or small data URL
}

const KEY = "ridetrack-profile";
export const AVATARS = ["🏍️", "🔥", "⚡", "🦅", "🐺", "🐯", "🚀", "💀", "👑", "🌪️", "🛡️", "🎯"];

export function loadProfile(): Profile {
  if (typeof window === "undefined") return { name: "", avatar: AVATARS[0] };
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || "null");
    if (p && typeof p.name === "string") return p;
  } catch {}
  return { name: "", avatar: AVATARS[0] };
}

export async function saveProfile(p: Profile): Promise<void> {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {}
  const session = await ensureSession();
  await supabase()
    .from("users")
    .upsert({ id: session.user.id, display_name: p.name || "Rider", avatar: p.avatar, updated_at: new Date().toISOString() });
}

/** Resize a picked photo to a 96px JPEG data URL (~5 KB) so it can live in the profile row. */
export function resizeImage(file: File, size = 96): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = c.height = size;
      const ctx = c.getContext("2d")!;
      const s = Math.min(img.width, img.height);
      ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = () => reject(new Error("Could not read image"));
    img.src = url;
  });
}

export const isImageAvatar = (a: string | null | undefined) => !!a && a.startsWith("data:image");
