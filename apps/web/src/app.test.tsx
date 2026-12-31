import { render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "./app.tsx";

function setup() {
  const user = userEvent.setup();
  render(<App />);
  const input = screen.getByRole<HTMLInputElement>("textbox", { name: "選手名字" });
  const button = screen.getByRole("button", { name: "加入" });
  const list = within(screen.getByRole("region", { name: "等待名單" }));
  const names = () => list.queryAllByRole("listitem").map((item) => item.textContent);
  return { user, input, button, list, names };
}

describe("App", () => {
  it("一開始顯示標題與「還沒有選手」，沒有重複提示", () => {
    const { list, names } = setup();

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Open Play 看板");
    expect(list.getByText("還沒有選手")).toBeDefined();
    expect(names()).toEqual([]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("按「加入」後選手出現在等待名單、場數為 0，輸入框清空", async () => {
    const { user, input, button, list, names } = setup();

    await user.type(input, "  小明  ");
    await user.click(button);

    expect(names()).toEqual(["小明 0 場"]);
    expect(input.value).toBe("");
    expect(list.queryByText("還沒有選手")).toBeNull();
  });

  it("按 Enter 也能加入", async () => {
    const { user, input, names } = setup();

    await user.type(input, "小明{Enter}");
    await user.type(input, "小華{Enter}");

    expect(names()).toEqual(["小明 0 場", "小華 0 場"]);
    expect(input.value).toBe("");
  });

  it("只有空白時不加入", async () => {
    const { user, input, list, names } = setup();

    await user.type(input, "   {Enter}");

    expect(names()).toEqual([]);
    expect(list.getByText("還沒有選手")).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("名字重複時不加入並顯示提示，下一次成功加入後提示消失", async () => {
    const { user, input, names } = setup();

    await user.type(input, "小明{Enter}");
    await user.type(input, "小明{Enter}");

    expect(screen.getByRole("alert").textContent).toBe("這個名字已經在名單裡");
    expect(names()).toEqual(["小明 0 場"]);

    await user.clear(input);
    await user.type(input, "小華{Enter}");

    expect(screen.queryByRole("alert")).toBeNull();
    expect(names()).toEqual(["小明 0 場", "小華 0 場"]);
  });
});
