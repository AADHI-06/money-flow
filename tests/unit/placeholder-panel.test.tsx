// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { PlaceholderPanel } from "@/components/common/placeholder-panel";

afterEach(cleanup);

describe("PlaceholderPanel", () => {
  it("states the roadmap phase and that no data is shown", () => {
    render(<PlaceholderPanel phase={3} />);
    expect(screen.getByText("Not built yet")).toBeDefined();
    expect(screen.getByText(/Planned for Phase 3/)).toBeDefined();
    expect(screen.getByText(/No data is shown or stored yet/)).toBeDefined();
  });
});
