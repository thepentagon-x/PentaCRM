// Bundles a service with its workspace packages. Usage: node build-service.mjs <entry>
import { build } from 'esbuild';

const entry = process.argv[2];
await build({
  entryPoints: [`src/${entry}.ts`],
  outfile: `dist/${entry}.js`,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  sourcemap: true,
  // Native code, packages that read their own files at run time, and optional ones that are never loaded.
  external: ['@node-rs/argon2', '@fastify/swagger-ui', 'pg-native', '@aws-sdk/client-s3'],
  // Lets bundled CommonJS packages call require() from an ES module.
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url); const __filename = import.meta.filename; const __dirname = import.meta.dirname;",
  },
  logLevel: 'warning',
});
