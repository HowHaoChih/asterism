export type VisibleAlertPriority = "high" | "medium" | "low";

export interface VisibleAlertLike {
  eventId: string;
  priority: VisibleAlertPriority;
}

export interface VisibleAlertGroup<T extends VisibleAlertLike> {
  eventId: string;
  alerts: T[];
  /** The highest priority among the currently visible rules for this event. */
  priority: VisibleAlertPriority;
}

const PRIORITY_RANK: Record<VisibleAlertPriority, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

/** Groups only the alerts supplied by the caller, preserving first event and rule order. */
export function groupVisibleAlerts<T extends VisibleAlertLike>(
  visibleAlerts: readonly T[],
): VisibleAlertGroup<T>[] {
  const groups = new Map<string, VisibleAlertGroup<T>>();

  for (const alert of visibleAlerts) {
    const group = groups.get(alert.eventId);
    if (group) {
      group.alerts.push(alert);
      if (PRIORITY_RANK[alert.priority] > PRIORITY_RANK[group.priority]) {
        group.priority = alert.priority;
      }
    } else {
      groups.set(alert.eventId, {
        eventId: alert.eventId,
        alerts: [alert],
        priority: alert.priority,
      });
    }
  }

  return [...groups.values()];
}
