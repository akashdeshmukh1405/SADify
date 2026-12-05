/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        bg: {
          primary: '#0B0D12',
          elevated: '#141821',
          surface: '#1E2433',
        },
        accent: {
          primary: '#10B981',
          secondary: '#6366F1',
        },
        text: {
          primary: '#F8FAFC',
          muted: '#94A3B8',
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
