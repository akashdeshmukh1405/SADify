/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        bg: {
          primary: '#080B0A',
          elevated: '#101813',
          surface: '#1A251E',
        },
        accent: {
          primary: '#43E3A5',
          secondary: '#397F6C',
        },
        text: {
          primary: '#F1F7F2',
          muted: '#A6B5AA',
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
        glow: '0 0 24px -4px rgba(16, 185, 129, 0.35)',
        'glow-indigo': '0 0 24px -4px rgba(99, 102, 241, 0.35)',
      },
    },
  },
  plugins: [],
};
