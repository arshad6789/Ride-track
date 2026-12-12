import type { Config } from "tailwindcss";

export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        white: "#202124", // ink: existing text-white/bg-white/xx utilities become dark-on-light
        bg: "#ffffff",
        panel: "#ffffff",
        line: "#e0e3e7",
        neon: "#1a73e8", // Google blue
        volt: "#188038", // Google green
        warn: "#e37400",
        danger: "#d93025",
      },
      fontFamily: {
        hud: ["'Roboto'", "system-ui", "sans-serif"],
        body: ["'Roboto'", "system-ui", "sans-serif"],
      },
      boxShadow: {
        neon: "0 1px 3px rgba(60,64,67,.3), 0 4px 8px 3px rgba(60,64,67,.15)",
        volt: "0 1px 3px rgba(60,64,67,.3), 0 4px 8px 3px rgba(60,64,67,.15)",
      },
    },
  },
  plugins: [],
} satisfies Config;
