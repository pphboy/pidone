import { describe, expect, it } from "vitest";
import { ApiError } from "../src/web/api";
import { presentError, presentRuntimeFact } from "../src/web/presentation";
import { logIdentityName } from "../src/web/logs";

describe("localized product facts and diagnostics", () => {
  it("localizes known API codes while retaining the original diagnostic", () => {
    const error = new ApiError(409, "模型配置已变化: 原始诊断", "MODEL_SETTINGS_CONFLICT");
    expect(presentError("en", error)).toContain("Model settings have changed");
    expect(presentError("en", error)).toContain(error.message);
    expect(presentError("zh-CN", error)).toContain("模型配置已更新");
  });
  it("passes unknown codes and third-party errors through unchanged", () => {
    expect(presentError("en", new ApiError(502, "upstream 模型错误", "OTHER"))).toBe("upstream 模型错误");
    expect(presentError("en", new Error("任务已暂停: agent summary"))).toBe("任务已暂停: agent summary");
  });
  it("localizes generated identity labels without changing agent names", () => {
    expect(logIdentityName({ kind: "user", name: "用户" }, "en")).toBe("User");
    expect(logIdentityName({ kind: "unknown", name: "未知执行者 · W-123" }, "en")).toBe("Unknown actor · W-123");
    expect(logIdentityName({ kind: "agent", name: "用户", seed: "1" }, "en")).toBe("用户");
    expect(presentError("en", new ApiError(500, ""))).toBe("Request failed.");
  });
  it("translates only exact fixed runtime strings, not surrounding content", () => {
    expect(presentRuntimeFact("en", "正在准备工程工作区")).toBe("Preparing the project workspace");
    expect(presentRuntimeFact("zh-CN", "正在准备工程工作区")).toBe("正在准备工程工作区");
    expect(presentRuntimeFact("en", "Agent: 正在准备工程工作区")).toBe("Agent: 正在准备工程工作区");
  });
});
