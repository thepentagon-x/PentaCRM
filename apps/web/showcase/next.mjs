/** Runs Next.js as the showcase. This is the one switch: nothing else sets the variable. See docs/SHOWCASE.md. */
process.env.NEXT_PUBLIC_SHOWCASE = 'true';
await import('next/dist/bin/next');
