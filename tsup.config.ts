import { defineConfig } from 'tsup';
import pkg from './package.json';

const define = { __VERSION__: JSON.stringify(pkg.version) };

export default defineConfig([
  {
    entry: { index: 'src/index.ts', react: 'src/react.tsx', vue: 'src/vue.ts', auto: 'src/auto.ts' },
    format: ['esm', 'cjs'],
    dts: true,
    clean: true,
    minify: true,
    sourcemap: true,
    treeshake: true,
    target: 'es2019',
    external: ['react'],
    define,
  },
  {
    entry: { rastro: 'src/browser.ts' },
    format: ['iife'],
    globalName: 'RastroBundle',
    outExtension: () => ({ js: '.global.js' }),
    minify: true,
    sourcemap: true,
    target: 'es2017',
    define,
  },
]);
