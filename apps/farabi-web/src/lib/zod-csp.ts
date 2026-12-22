import { config } from "zod";

// Zod compiles object parsers with `new Function`, and tests for it while schemas are being
// defined. The Content-Security-Policy forbids that, so this must be imported before any schema.
config({ jitless: true });
