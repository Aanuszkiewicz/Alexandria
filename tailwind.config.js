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
          bg: "#0f1117",
          panel: "#161922",
          card: "#1e2230",
          border: "#2a2f42",
          accent: "#3b82f6",
          text: "#f3f4f6",
          muted: "#9ca3af",
          citation: "#2563eb",
        }
      }
    },
  },
  plugins: [],
}
