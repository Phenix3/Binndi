/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        forest: {
          50: '#F0F6F2',
          100: '#DCECE2',
          200: '#B8D8C6',
          300: '#8DBDA5',
          400: '#5E9C7E',
          500: '#3C7A5E',
          600: '#2C6048',
          700: '#1E4A38',
          800: '#14382B',
          900: '#0C271E',
          950: '#071A14',
        },
        sand: {
          50: '#FBF9F4',
          100: '#F7F2E9',
          200: '#EFE6D4',
          300: '#E3D4B8',
          400: '#D4BF96',
          500: '#C2A572',
        },
        clay: {
          400: '#E08B5B',
          500: '#D16A3C',
          600: '#B5512A',
          700: '#944022',
        },
        gold: {
          400: '#E9C46A',
          500: '#D9A441',
          600: '#B8892F',
        },
        ink: {
          DEFAULT: '#1C1A17',
          soft: '#4A463E',
        },
      },
      fontFamily: {
        display: ['Fraunces', 'Georgia', 'serif'],
        body: ['Manrope', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(28,26,23,0.04), 0 8px 24px -8px rgba(28,26,23,0.10)',
        lift: '0 2px 4px rgba(28,26,23,0.05), 0 18px 40px -12px rgba(28,26,23,0.18)',
        glow: '0 0 0 4px rgba(209,106,60,0.18)',
      },
      borderRadius: {
        xl2: '1.25rem',
      },
      backgroundImage: {
        'adinkra-fade': 'radial-gradient(1200px 600px at 80% -10%, rgba(209,106,60,0.10), transparent 60%), radial-gradient(900px 500px at -10% 30%, rgba(60,122,94,0.10), transparent 55%)',
        'hero-pattern':
          'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.09) 1px, transparent 0)',
      },
      keyframes: {
        'fade-up': {
          '0%': { opacity: '0', transform: 'translateY(14px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        float: {
          '0%,100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-8px)' },
        },
      },
      animation: {
        'fade-up': 'fade-up 0.5s ease-out both',
        float: 'float 5s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
