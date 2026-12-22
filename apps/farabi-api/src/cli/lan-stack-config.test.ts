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
  },
);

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
});
