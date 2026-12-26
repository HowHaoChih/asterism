import { describe, expect, it } from "vitest";
import { groupVisibleAlerts } from "./groupVisibleAlerts";

const alert = (eventId: string, watchId: string, priority: "high" | "medium" | "low") => ({
  eventId,
  watchId,
  priority,
});

describe("groupVisibleAlerts", () => {
  it("keeps the first event order and each rule order while selecting the highest priority", () => {
    const input = [
      alert("event-a", "rule-low", "low"),
      alert("event-b", "rule-medium", "medium"),
      alert("event-a", "rule-high", "high"),
      alert("event-a", "rule-medium", "medium"),
    ];

    expect(groupVisibleAlerts(input)).toEqual([
      { eventId: "event-a", alerts: [input[0], input[2], input[3]], priority: "high" },
      { eventId: "event-b", alerts: [input[1]], priority: "medium" },
    ]);
  });

  it("does not merge separate events from the same repository", () => {
    expect(
      groupVisibleAlerts([
        { ...alert("release:one@v1", "rule-a", "low"), repoFullName: "acme/repo" },
        { ...alert("release:one@v2", "rule-a", "high"), repoFullName: "acme/repo" },
      ]),
    ).toHaveLength(2);
  });

  it("uses only the alerts already filtered by the caller", () => {
    const visible = [alert("event-a", "high-rule", "high")];
    expect(groupVisibleAlerts(visible)[0].alerts).toEqual(visible);
  });
});
