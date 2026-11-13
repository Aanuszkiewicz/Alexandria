/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        studio: {
          bg: "#090a0d",
          panel: "#111319",
          card: "#181a22",
          border: "#242735",
          "border-subtle": "#1c1e28",
          accent: "#d97706",
          "accent-hover": "#f59e0b",
          "accent-light": "#fbbf24",
          "accent-muted": "rgba(217, 119, 6, 0.15)",
          text: "#f1f3f7",
          muted: "#8c94a4",
          citation: "#d97706",
        }
      }
    },
  },
  plugins: [],
}
