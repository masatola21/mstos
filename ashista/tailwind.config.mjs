/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{astro,html,js,jsx,md,mdx,svelte,ts,tsx,vue}'],
  theme: {
    extend: {
      colors: {
        ashista: {
          50: '#FFF7ED',
          100: '#FFEDD5',
          200: '#FED7AA',
          300: '#FDBA74',
          400: '#FB923C',
          500: '#F97316',
          600: '#EA580C',
          700: '#C2410C',
          800: '#9A3412',
          900: '#7C2D12',
        },
        warm: {
          50: '#FFFDFB',
          100: '#FAF6F0',
          200: '#F2EBE1',
          300: '#E5DACB',
          700: '#4F4844',
          800: '#38322E',
          900: '#241F1C',
        },
        line: {
          500: '#06C755',
          600: '#05B34C',
        },
      },
      fontFamily: {
        sans: [
          '"Hiragino Sans"',
          '"Hiragino Kaku Gothic ProN"',
          '"Noto Sans JP"',
          '"Yu Gothic"',
          'Meiryo',
          'sans-serif',
        ],
      },
    },
  },
  plugins: [],
};
