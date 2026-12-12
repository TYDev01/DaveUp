import type { Config } from "tailwindcss";

// Tokens from the DaveUp V3 redesign, "Midnight Obsidian & Glass" (DaveUp updates V3.html).
// Every app colour is a CSS variable (see globals.css), so the app can switch
// between dark and light while the public website keeps its own look.
const v = (name: string) => `rgb(var(--c-${name}) / <alpha-value>)`;

const palette = {
  // Errors and destructive actions stay red so they are never mistaken for normal actions.
  danger: { DEFAULT: v("danger"), dark: v("danger-dark"), soft: v("danger-soft"), line: v("danger-line") },
  ink: { DEFAULT: v("ink"), muted: v("ink-muted"), faint: v("ink-faint") },
  surface: { DEFAULT: v("surface"), card: v("card"), line: v("line") },
  /** Card and input background. */
  card: v("card"),
  /** Text on a brand-coloured fill. */
  "on-brand": v("on-brand"),
  page: v("page"),
  ok: { DEFAULT: v("ok"), soft: v("ok-soft") },
  warn: { DEFAULT: v("warn"), soft: v("warn-soft") },
  /** Blue: eyebrow labels, the step indicator, the Quick note and Meeting icons. */
  accent: { DEFAULT: v("accent"), soft: v("accent-soft") },
  /** Cyan: Win and the Key takeaway. */
  glow: { DEFAULT: v("glow"), ink: "#0891B2" },
  /** Orange: only the "Due today" checkboxes. */
  due: v("due"),
  // Public website (DaveUp.html): deep navy.
  night: { DEFAULT: "#041A4D", 2: "#06236B", 3: "#082F87", muted: "#B4C2E8" },
};

/**
 * One primary, brand navy (#123585): buttons, active tabs, step pills and
 * checkboxes are navy with white text. Navy text would vanish on the dark
 * background, so `text-brand` and `border-brand` use a soft blue-white in dark
 * mode while `bg-brand` stays navy.
 */
const brandFill = { DEFAULT: v("brand"), dark: v("brand-dark"), deep: v("brand-deep"), soft: v("brand-soft"), line: v("brand-line") };
const brandText = { ...brandFill, DEFAULT: v("brand-text"), dark: v("brand-text") };
const brandEdge = { ...brandFill, DEFAULT: v("brand-edge") };

export default {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: { ...palette, brand: brandFill },
      textColor: { brand: brandText },
      borderColor: { brand: brandEdge },
      ringColor: { brand: brandEdge },
      outlineColor: { brand: brandEdge },
      fontFamily: {
        sans: ["var(--font-inter)", "system-ui", "sans-serif"],
        display: ["var(--font-app-display)", "var(--font-inter)", "system-ui", "sans-serif"],
      },
      // Soft squircles (V3): small controls 12px, tiles 16px, cards 22px, sheets 28px.
      borderRadius: { xl: "12px", "2xl": "16px", "3xl": "24px", card: "22px", sheet: "28px" },
      boxShadow: {
        glass: "0 8px 20px -6px rgb(0 0 0 / 0.4), inset 0 1px 0 0 rgb(255 255 255 / 0.08)",
        fab: "0 14px 30px -8px rgb(18 53 133 / 0.75), 0 0 0 1px rgb(255 255 255 / 0.18)",
      },
    },
  },
  plugins: [],
} satisfies Config;
