import { defineConfig } from 'tsup';
export default defineConfig({
  entry: { index: 'src/index.ts', react: 'src/react.tsx', auto: 'src/auto.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  minify: true,
  sourcemap: true,
  treeshake: true,
  target: 'es2019',
  external: ['react'],
});
