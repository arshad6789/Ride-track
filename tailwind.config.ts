import type { Config } from "tailwindcss";

export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#07090d",
        panel: "#0e131b",
        line: "#1c2533",
        neon: "#39ff88",
        volt: "#2ec5ff",
        warn: "#ffb020",
        danger: "#ff4d5e",
      },
      fontFamily: {
        hud: ["'Nunito'", "system-ui", "sans-serif"],
        body: ["'Nunito'", "'Inter'", "system-ui", "sans-serif"],
      },
      boxShadow: {
        neon: "0 4px 14px rgba(57,255,136,.22)",
        volt: "0 4px 14px rgba(46,197,255,.22)",
      },
    },
  },
  plugins: [],
} satisfies Config;
