import { config } from "dotenv";
import { expect, it, vi } from "vitest";

import {
  loadDatabasePreparationConfig,
  loadRuntimeLogins,
} from "./preparation-config.js";

vi.mock("dotenv", () => ({ config: vi.fn() }));

const base = {
  DATABASE_HOST: "postgres",
  DATABASE_PORT: "5432",
  DATABASE_NAME: "fixture",
  PREPARATION_DATABASE_USER: "fixture_owner",
  PREPARATION_DATABASE_PASSWORD: "owner-sentinel",
  API_DATABASE_USER: "fixture_api",
  API_DATABASE_PASSWORD: "api-sentinel",
  WORKER_DATABASE_USER: "fixture_worker",
  WORKER_DATABASE_PASSWORD: "worker-sentinel",
};

it("loads owner and runtime values without requiring any API or provider configuration", () => {
  expect(loadDatabasePreparationConfig(base)).toEqual({
    host: "postgres",
    port: 5432,
    database: "fixture",
    user: "fixture_owner",
    password: "owner-sentinel",
  });
  expect(config).toHaveBeenCalledWith({
    path: expect.objectContaining({
      pathname: expect.stringMatching(/\/apps\/api\/\.env\.preparation$/),
    }),
    quiet: true,
  });
  expect(loadRuntimeLogins(base)).toEqual({
    api: { user: "fixture_api", password: "api-sentinel" },
    worker: { user: "fixture_worker", password: "worker-sentinel" },
  });
});

it("rejects API-only credentials and missing separate Worker credentials", () => {
  expect(() =>
    loadDatabasePreparationConfig({
      ...base,
      PREPARATION_DATABASE_USER: undefined,
      DATABASE_USER: "fixture_api",
      DATABASE_PASSWORD: "api-sentinel",
    }),
  ).toThrow(/^Invalid database preparation configuration$/);
  expect(() =>
    loadRuntimeLogins({
      ...base,
      WORKER_DATABASE_PASSWORD: undefined,
    }),
  ).toThrow(/^Invalid runtime login configuration$/);
});
