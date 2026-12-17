import type { Config } from 'tailwindcss';

const config: Config = {
  content: { relative: true, files: ['./src/**/*.{ts,tsx}'] },
  theme: {
    extend: {
      colors: {
        nexus: {
          base: '#0b1020',
          surface: '#11182c',
          elevated: '#18223d',
          border: '#273459',
          cyan: '#38bdf8',
          emerald: '#34d399',
          amber: '#fbbf24',
          rose: '#fb7185',
        },
      },
    },
  },
  plugins: [],
};

export default config;
