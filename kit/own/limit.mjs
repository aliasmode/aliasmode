// node --import limit.mjs <script>: the script ends after four minutes
setTimeout(() => { console.log("TIMEOUT"); process.exit(2); }, 240_000).unref();
