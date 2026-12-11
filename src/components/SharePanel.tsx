"use client";
import { useEffect, useState } from "react";
import QRCode from "qrcode";

export default function SharePanel({ code, tripName, onClose }: { code: string; tripName: string; onClose: () => void }) {
  const [qr, setQr] = useState<string>("");
  const [copied, setCopied] = useState(false);
  const url = typeof window !== "undefined" ? `${window.location.origin}/join?code=${code}` : "";

  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: 240, color: { dark: "#07090d", light: "#ffffff" } }).then(setQr);
  }, [url]);

  const share = async () => {
    const text = `Join my ride "${tripName}" on RideTrack — code ${code}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: tripName, text, url });
        return;
      } catch {}
    }
    await navigator.clipboard.writeText(`${text}\n${url}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 grid place-items-center p-4" onClick={onClose}>
      <div className="hud-panel p-5 w-full max-w-sm text-center" onClick={(e) => e.stopPropagation()}>
        <div className="text-sm text-white/60">Trip code</div>
        <div className="font-hud text-4xl font-black tracking-[.25em] text-neon my-2 select-all">{code}</div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {qr && <img src={qr} alt={`QR code to join trip ${code}`} className="mx-auto rounded-xl w-48 h-48" />}
        <p className="text-xs text-white/50 mt-3">Riders scan this or enter the code on the Join screen.</p>
        <div className="flex gap-2 mt-4">
          <button onClick={share} className="flex-1 h-11 rounded-2xl bg-neon text-bg font-bold text-[14px]">
            {copied ? "Copied!" : "Share invite"}
          </button>
          <button onClick={onClose} className="flex-1 h-11 rounded-2xl bg-white/5 border border-line font-semibold text-[14px]">
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
