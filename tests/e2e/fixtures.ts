import { expect, test as base, type BrowserContext } from "@playwright/test";

export * from "@playwright/test";

interface SecurityFixtures {
  /** Violations seen so far. A test that provokes one on purpose empties the list. */
  cspViolations: string[];
}

/**
 * Every spec uses this `test`: it fails when a page is served without a Content-Security-Policy
 * or when the browser reports a violation, in any tab or context the test opens.
 */
export const test = base.extend<SecurityFixtures>({
  cspViolations: [
    async ({ browser }, use) => {
      const violations: string[] = [];
      const watch = (context: BrowserContext) => {
        // The browser prints no message when the page catches the error, as with a blocked eval.
        void context.addInitScript(() => {
          window.addEventListener("securitypolicyviolation", (event) => {
            console.warn(
              `Content Security Policy violation: ${event.violatedDirective} blocked ${event.blockedURI}`,
            );
          });
        });
        context.on("console", (message) => {
          if (/content security policy/i.test(message.text())) {
            violations.push(`${message.page()?.url()}: ${message.text()}`);
          }
        });
        context.on("response", (response) => {
          if (
            response.request().resourceType() === "document" &&
            response.status() === 200 &&
            !response.headers()["content-security-policy"]
          ) {
            violations.push(`${response.url()}: served without a policy`);
          }
        });
      };
      browser.contexts().forEach(watch);
      browser.on("context", watch);
      await use(violations);
      browser.off("context", watch);
      expect(violations, "Content-Security-Policy violations").toEqual([]);
    },
    { auto: true },
  ],
});
