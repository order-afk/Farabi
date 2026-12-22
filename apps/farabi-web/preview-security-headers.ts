import { readFileSync } from "node:fs";
import type { Plugin } from "vite";

const NGINX_HEADERS = new URL(
  "../../docker/nginx/security-headers.conf",
  import.meta.url,
);

/**
 * `vite preview` sends the headers of the production nginx, read from the same file, so the E2E
 * tests run under the policy that schools get. The file is not there while the Docker image is
 * built, hence reading it only when a preview server starts.
 */
export function previewSecurityHeaders(): Plugin {
  return {
    name: "farabi-preview-security-headers",
    configurePreviewServer(server) {
      const headers = [
        ...readFileSync(NGINX_HEADERS, "utf8").matchAll(
          /^add_header (\S+) "([^"]*)" always;$/gm,
        ),
      ];
      server.middlewares.use((_req, res, next) => {
        for (const [, name, value] of headers) {
          res.setHeader(name!, value!);
        }
        next();
      });
    },
  };
}
