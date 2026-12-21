/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './App.tsx', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Hell und sachlich wie eine Werkbank: kühles Steingrau, fast schwarze Schrift, Petrol aus dem Logo als einziger Akzent
        bg: '#F1F2F0',          // Seitengrund
        surface: '#FFFFFF',     // Flächen
        'surface-2': '#E6E8E5', // abgesetzte Flächen (gleiche Farbfamilie, etwas dunkler)
        fg: '#161A1D',          // Text
        'fg-muted': '#4A5258',  // Nebentext
        'fg-subtle': '#6E777E', // Hinweise, Labels
        cyan: '#0A7C95',        // Akzent (Petrol, lesbar auf Hell)
        'cyan-soft': '#DDF0F4',
        ink: '#FFFFFF',         // Text auf Akzent
        navy: '#EFECE5',
        deep: '#E6E2D8',
      },
      fontFamily: {
        sans: ['"IBM Plex Sans"', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Arial', 'sans-serif'],
        display: ['"Archivo Variable"', '"IBM Plex Sans"', 'system-ui', 'sans-serif'],
        mono: ['"Geist Mono Variable"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      // Radius-System: Flächen und Bilder 10px, Bedienelemente 8px. Eher Werkzeug als Spielzeug.
      borderRadius: {
        panel: '10px',
        media: '10px',
      },
      transitionTimingFunction: {
        out: 'cubic-bezier(0.23, 1, 0.32, 1)',
        'in-out': 'cubic-bezier(0.77, 0, 0.175, 1)',
      },
      zIndex: {
        nav: '40',
        progress: '45',
        grain: '60',
      },
    },
  },
  plugins: [],
};
