import { describe, expect, it } from "vitest";
// @ts-expect-error Node built-in types are not part of the frontend bundle.
import { readFileSync } from "node:fs";

declare const process: { cwd(): string };

const globalCss = readFileSync(
  `${process.cwd()}/src/styles/global.css`,
  "utf8"
);

function ruleBody(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = globalCss.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  return match?.[1] ?? "";
}

describe("Zuno sidebar layout fixes", () => {
  it("keeps the sidebar fixed while the main content owns vertical scrolling", () => {
    const shell = ruleBody(".app-shell");
    expect(shell).toMatch(/height:\s*100vh/);
    expect(shell).toMatch(/height:\s*100dvh/);
    expect(shell).toMatch(/overflow:\s*hidden/);

    const sidebar = ruleBody(".sidebar");
    expect(sidebar).toMatch(/position:\s*relative/);
    expect(sidebar).toMatch(/height:\s*100%/);
    expect(sidebar).toMatch(/min-height:\s*0/);

    const main = ruleBody(".app-main");
    expect(main).toMatch(/overflow-y:\s*auto/);
    expect(main).toMatch(/min-height:\s*0/);

    expect(ruleBody(".sidebar-nav")).toMatch(/overflow-y:\s*auto/);
    expect(ruleBody(".topbar")).toMatch(/flex-shrink:\s*0/);
  });

  it("pins the collapse toggle to the sidebar right edge in both states", () => {
    const toggle = ruleBody(".sidebar .sidebar-toggle");
    expect(toggle).toMatch(/position:\s*absolute/);
    expect(toggle).toMatch(/right:\s*-15px/);
    expect(toggle).toMatch(/top:\s*138px/);
    expect(ruleBody(".sidebar.collapsed .sidebar-toggle")).toMatch(/right:\s*-14px/);
  });
});
