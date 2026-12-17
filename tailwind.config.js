/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './App.tsx', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Hell und ruhig: Papierton, dunkle Schrift, Petrol aus dem Logo nur als Akzent
        bg: '#F6F4EF',          // Seitengrund (warmes Off-White)
        surface: '#FFFFFF',     // Karten
        'surface-2': '#EDEAE3', // abgesetzte Flächen
        fg: '#1C1E20',          // Text
        'fg-muted': '#4F555B',  // Nebentext
        'fg-subtle': '#7A8188', // Hinweise, Labels
        cyan: '#0A7C95',        // Akzent (Petrol, lesbar auf Hell)
        'cyan-soft': '#DDF0F4',
        ink: '#FFFFFF',         // Text auf Akzent
        navy: '#EFECE5',
        deep: '#E6E2D8',
      },
      fontFamily: {
        sans: ['"IBM Plex Sans"', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Arial', 'sans-serif'],
        mono: ['"Geist Mono Variable"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      // Radius-System: Flächen 24px, Medien 16px, Bedienelemente 12px
      borderRadius: {
        panel: '1.5rem',
        media: '1rem',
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
