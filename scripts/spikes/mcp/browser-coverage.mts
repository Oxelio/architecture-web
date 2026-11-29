import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { transform, type Plugin } from "esbuild";
import coverageLibrary, { type CoverageMapData } from "istanbul-lib-coverage";
import instrumentLibrary from "istanbul-lib-instrument";
import sourceMapLibrary from "istanbul-lib-source-maps";
import type { Locator } from "playwright-core";

export const browserCoveragePath = process.env["MCP_SPIKE_BROWSER_LCOV"];

export const browserInstrumentation: Plugin = {
  name: "spike-browser-coverage",
  setup(build) {
    build.onLoad(
      { filter: /(?:view\.tsx|view-host\.mts)$/ },
      async ({ path }) => {
        const source = await readFile(path, "utf8");
        const transformed = await transform(source, {
          loader: path.endsWith(".tsx") ? "tsx" : "ts",
          jsx: "automatic",
          sourcemap: "external",
          sourcefile: path,
        });
        const instrumenter = instrumentLibrary.createInstrumenter({
          esModules: true,
          coverageGlobalScope: "globalThis",
          coverageGlobalScopeFunc: false,
        });
        return {
          contents: instrumenter.instrumentSync(
            transformed.code,
            path,
            JSON.parse(transformed.map),
          ),
          resolveDir: dirname(path),
        };
      },
    );
  },
};

export function readBrowserCoverage(...targets: Locator[]) {
  return Promise.all(
    targets.map((target) =>
      target.evaluate(() => {
        const instrumented = globalThis as typeof globalThis & {
          __coverage__?: CoverageMapData;
        };
        return instrumented.__coverage__;
      }),
    ),
  );
}

export async function writeBrowserCoverage(
  reports: (CoverageMapData | undefined)[],
) {
  if (!browserCoveragePath) return;
  const coverage = coverageLibrary.createCoverageMap();
  for (const report of reports) {
    assert(
      report,
      "Expected browser coverage from the host and the sandboxed view",
    );
    coverage.merge(report);
  }
  const mapped = await sourceMapLibrary
    .createSourceMapStore()
    .transformCoverage(coverage);
  const records = ["view.tsx", "view-host.mts"].map((file) => {
    const path = mapped
      .files()
      .find((source) => source.replaceAll("\\", "/").endsWith(`/${file}`));
    assert(path, `Missing mapped browser coverage for ${file}`);
    const fileCoverage = mapped.fileCoverageFor(path);
    const lines = Object.entries(fileCoverage.getLineCoverage()).map(
      ([line, count]) => `DA:${line},${count}`,
    );
    const branches = Object.entries(fileCoverage.b).flatMap(([id, hits]) => {
      const line = fileCoverage.branchMap[id]?.loc.start.line;
      return line
        ? hits.map((count, index) => `BRDA:${line},${id},${index},${count}`)
        : [];
    });
    return [
      `SF:scripts/spikes/mcp/${file}`,
      ...lines,
      ...branches,
      "end_of_record",
    ].join("\n");
  });
  await mkdir(dirname(browserCoveragePath), { recursive: true });
  await writeFile(browserCoveragePath, records.join("\n") + "\n");
}
