import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Relative base so the build works from any sub-path, such as GitHub Pages.
export default defineConfig({
  base: './',
  plugins: [react()],
  // Minifying drops the libraries' license notices, which must ship with them.
  build: { license: { fileName: 'licenses/libraries.txt' } },
})
