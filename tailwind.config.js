/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        bg: {
          primary: 'rgb(var(--rgb-bg-primary) / <alpha-value>)',
          elevated: 'rgb(var(--rgb-bg-elevated) / <alpha-value>)',
          surface: 'rgb(var(--rgb-bg-surface) / <alpha-value>)',
        },
        accent: {
          primary: 'rgb(var(--rgb-accent-primary) / <alpha-value>)',
          secondary: 'rgb(var(--rgb-accent-secondary) / <alpha-value>)',
        },
        text: {
          primary: 'rgb(var(--rgb-text-primary) / <alpha-value>)',
          muted: 'rgb(var(--rgb-text-muted) / <alpha-value>)',
        },
      },
      fontFamily: {
        sans: [
          'Inter',
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          'Segoe UI',
          'Roboto',
          'sans-serif',
        ],
      },
      spacing: {
        'safe-top': 'env(safe-area-inset-top)',
        'safe-bottom': 'env(safe-area-inset-bottom)',
        'safe-left': 'env(safe-area-inset-left)',
        'safe-right': 'env(safe-area-inset-right)',
      },
      boxShadow: {
        glow: '0 0 24px -4px rgb(var(--rgb-accent-primary) / 0.35)',
        'glow-indigo': '0 0 24px -4px rgba(99, 102, 241, 0.35)',
      },
    },
  },
  plugins: [],
};
