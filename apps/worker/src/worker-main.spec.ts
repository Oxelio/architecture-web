import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  start: vi.fn(),
  log: vi.fn(),
  load: vi.fn(),
  signals: new Map<string, (signal: NodeJS.Signals) => void>(),
}));
vi.mock("./worker.js", () => ({
  startWorker: state.start,
  workerDiagnostic: state.log,
}));
vi.mock("./config.js", () => ({ loadWorkerConfig: state.load }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  vi.resetAllMocks();
  state.signals.clear();
  const on = process.on.bind(process);
  vi.spyOn(process, "on").mockImplementation((event, listener) => {
    if (event === "SIGINT" || event === "SIGTERM") {
      state.signals.set(event, listener);
      return process;
    }
    return on(event, listener);
  });
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  process.exitCode = 0;
});

it("drains once after repeated termination signals and clears the watchdog", async () => {
  const close = vi.fn().mockResolvedValue(undefined);
  state.start.mockResolvedValue({ close });
  await import("./main.js");
  state.signals.get("SIGTERM")?.("SIGTERM");
  state.signals.get("SIGINT")?.("SIGINT");
  await vi.advanceTimersByTimeAsync(0);
  expect(close).toHaveBeenCalledOnce();
  expect(state.start.mock.calls[0]?.[1].aborted).toBe(true);
  expect(state.log).toHaveBeenCalledWith("worker.stopped");
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["startup", "cleanup"] as const)(
  "terminates at the total deadline when %s hangs",
  async (blocked) => {
    const never = new Promise(() => undefined);
    const close = vi.fn(() => never);
    state.start.mockReturnValue(
      blocked === "startup" ? never : Promise.resolve({ close }),
    );
    const hardExit = new Error("forced exit");
    const exit = vi.spyOn(process, "exit").mockImplementation(() => {
      throw hardExit;
    });
    await import("./main.js");
    state.signals.get("SIGTERM")?.("SIGTERM");
    await vi.advanceTimersByTimeAsync(59_999);
    expect(exit).not.toHaveBeenCalled();
    await expect(vi.advanceTimersByTimeAsync(1)).rejects.toBe(hardExit);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(state.log).toHaveBeenCalledWith("worker.shutdown_timeout");
  },
);

it("minimizes startup errors and removes the liveness timer on failure", async () => {
  state.start.mockRejectedValue(new Error("synthetic-secret-sentinel"));
  await import("./main.js");
  await vi.advanceTimersByTimeAsync(0);
  expect(state.log).toHaveBeenCalledExactlyOnceWith("worker.startup_failed", {
    prerequisite: "configuration_or_composition",
  });
  expect(vi.getTimerCount()).toBe(0);
  expect(process.exitCode).toBe(1);
});
