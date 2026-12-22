import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

function readRepoFile(relativePath: string): string {
  return readFileSync(path.join(REPO_ROOT, relativePath), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"))
    .join("\n");
}

function countMatches(text: string, pattern: RegExp): number {
  return [...text.matchAll(pattern)].length;
}

describe.each(["docker/nginx.lan.conf", "docker/nginx/default.tls.conf"])(
  "%s",
  (file) => {
    const conf = readRepoFile(file);
    const serverCount = countMatches(conf, /^server \{/gm);

    it("overwrites X-Forwarded-For in every proxied location", () => {
      expect(conf).not.toContain("$proxy_add_x_forwarded_for");
      expect(countMatches(conf, /proxy_pass /g)).toBeGreaterThan(0);
      expect(
        countMatches(conf, /proxy_set_header X-Forwarded-For \$remote_addr;/g),
      ).toBe(countMatches(conf, /proxy_pass /g));
    });

    it("writes access logs without query strings or referrers", () => {
      const format = /log_format farabi_no_query ([\s\S]*?);/.exec(conf)?.[1];
      expect(format).toBeDefined();
      expect(format).toContain("$farabi_log_path");
      expect(format).not.toMatch(
        /\$(request|request_uri|args|query_string|http_referer|arg_\w+)\b/,
      );
      const activeLogs = [...conf.matchAll(/access_log ([^;]+);/g)]
        .map((m) => m[1])
        .filter((target) => target !== "off");
      expect(activeLogs).toEqual(
        Array(serverCount).fill("/var/log/nginx/access.log farabi_no_query"),
      );
    });

    it("keeps nginx error lines, which quote the full request, out of the log", () => {
      expect(
        countMatches(conf, /^ {4}error_log \/var\/log\/nginx\/error\.log crit;/gm),
      ).toBe(serverCount);
      expect(
        countMatches(conf, /^ {8}error_log \/var\/log\/nginx\/error\.log emerg;/gm),
      ).toBe(serverCount);
    });

    it("sends the security headers from every location", () => {
      const include = "include /etc/nginx/farabi/security-headers.conf;";
      expect(countMatches(conf, /^ {4}include \/etc\/nginx\/farabi\/security-headers\.conf;$/gm)).toBe(
        serverCount,
      );
      // An add_header of its own makes a location lose the inherited ones.
      const locations = [...conf.matchAll(/^ {4}location [\s\S]*?^ {4}\}/gm)].map((m) => m[0]);
      expect(locations.length).toBeGreaterThan(serverCount * 3);
      for (const location of locations) {
        if (location.includes("add_header")) {
          expect(location).toContain(include);
        }
      }
    });
  },
);

describe("Content-Security-Policy of the web app", () => {
  const policy =
    /^add_header Content-Security-Policy "([^"]+)" always;$/m.exec(
      readRepoFile("docker/nginx/security-headers.conf"),
    )?.[1] ?? "";

  it("allows our own files, and images from data: and blob: only", () => {
    expect(Object.fromEntries(
      policy.split("; ").map((directive) => {
        const [name, ...sources] = directive.split(" ");
        return [name, sources.join(" ")];
      }),
    )).toEqual({
      "default-src": "'none'",
      "script-src": "'self'",
      "style-src": "'self'",
      "img-src": "'self' data: blob:",
      "connect-src": "'self'",
      "base-uri": "'none'",
      "form-action": "'none'",
      "frame-ancestors": "'none'",
    });
  });

  it("is not undermined by inline code in index.html", () => {
    const html = readRepoFile("apps/farabi-web/index.html");
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)|<style|\sstyle=|\son\w+=/i);
  });

  it("is part of the web image", () => {
    expect(readRepoFile("docker/Dockerfile.web")).toContain(
      "COPY docker/nginx/security-headers.conf /etc/nginx/farabi/security-headers.conf",
    );
  });
});

describe("HTTP next to HTTPS", () => {
  it("moves pages to HTTPS only in the TLS profile", () => {
    expect(readRepoFile("docker/nginx.lan.conf")).not.toContain("https://");
    const tls = readRepoFile("docker/nginx/default.tls.conf");
    expect(countMatches(tls, /return 302 https:/g)).toBe(1);
    expect(tls).toContain("return 302 https://$host:${FARABI_TLS_PORT}$request_uri;");
    // Redirected files would be blocked by the policy of a kiosk page that stays on HTTP.
    expect(tls).toMatch(/location \/ \{\s+try_files \$uri @page;/);
    expect(readRepoFile("docker-compose.lan.tls.yml")).toContain(
      "./docker/nginx/default.tls.conf:/etc/nginx/templates/default.conf.template:ro",
    );
  });
});

describe("docker-compose.lan.yml", () => {
  const compose = readRepoFile("docker-compose.lan.yml");

  it("rotates the logs of every service", () => {
    expect(compose).toMatch(/max-size: "?\d+m"?/);
    expect(compose).toMatch(/max-file: "?\d+"?/);
    const services = compose.slice(
      compose.indexOf("\nservices:"),
      compose.indexOf("\nnetworks:"),
    );
    const names = [...services.matchAll(/^ {2}([\w-]+):$/gm)].map((m) => m[1]);
    expect(names).toEqual(["postgres", "farabi-api", "farabi-web"]);
    expect(countMatches(services, /^ {4}logging: \*default-logging$/gm)).toBe(
      names.length,
    );
  });

  it("stops PostgreSQL from logging row values in error details", () => {
    expect(compose).toContain("log_error_verbosity=terse");
  });

  it("opens the kiosk over HTTPS where a staff session may be open there", () => {
    const tls = readRepoFile("docker/nginx/default.tls.conf");
    const [http, https] = tls.split("listen 443 ssl;");
    expect(http).toContain('map "$host|$cookie_farabi_https|$arg_kiosk" $farabi_to_https {');
    expect(http).not.toContain("Set-Cookie");
    expect(https).toMatch(/add_header Set-Cookie "farabi_https=1; (?!.*Secure)/);
  });
});
