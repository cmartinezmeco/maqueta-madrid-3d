import { describe, expect, it } from "vitest";
import { alertsNow, cleanText, readAlerts, type AlertEntity, type AlertsFeed } from "../../src/core/alerts.js";
import { decodeFixture } from "../support/renfe.js";

const NOW = Date.UTC(2026, 10, 9, 8, 30) / 1000;
const inModel = (stopId: string) => ["18000", "18101"].includes(stopId);
const entity = (id: string, text: string, informed: { routeId?: string; stopId?: string }[], start?: number, end?: number): AlertEntity => ({
  id, alert: { informedEntity: informed, activePeriod: [{ start, end }], descriptionText: { translation: [{ text, language: "es" }] } },
});
const shown = (...entities: AlertEntity[]) => alertsNow({ ts: NOW - 30, alerts: readAlerts(entities) }, NOW, inModel);

describe("cleanText", () => {
  it("takes off the padding and the tag of the line, and keeps the paragraphs", () => {
    expect(cleanText("#MadC5 Por obras, los trenes   circularán\r\n\r\n- Con menos frecuencia. ")).toBe("Por obras, los trenes circularán\n- Con menos frecuencia.");
  });
});

describe("the alerts of a real feed (09/11/2026)", () => {
  const message = decodeFixture("alerts-20261109T082627Z.pb");
  const feed: AlertsFeed = { ts: Number(message.header.timestamp), alerts: readAlerts(message.entity) };

  it("gives the ones of Madrid's lines, with their text and their lines in order", () => {
    const now = alertsNow(feed, feed.ts + 30, () => false);
    if (!now?.available) throw new Error("no alerts");
    expect(now.lines.length).toBeGreaterThan(0);
    expect(now.stations).toEqual([]);
    for (const { text, lines } of now.lines) {
      expect(text).toBe(text.trim());
      expect(text).not.toMatch(/^#/);
      expect(lines.every((line) => /^C\d+[a-z]?$/.test(line))).toBe(true);
    }
    const all = now.lines.find(({ lines }) => lines.length > 5)!;
    expect(all.lines.indexOf("C2")).toBeLessThan(all.lines.indexOf("C10"));
  });
});

describe("alertsNow", () => {
  it("leaves out the ones that are over or have not started, which Renfe sends days ahead", () => {
    const c5 = [{ routeId: "10T0017C5" }];
    const now = shown(entity("now", "a", c5, NOW - 60), entity("ahead", "b", c5, NOW + 60), entity("over", "c", c5, NOW - 600, NOW - 60));
    expect(now).toMatchObject({ available: true, lines: [{ id: "now" }], stations: [] });
  });

  it("takes the ones without a period as always current", () => {
    expect(alertsNow({ ts: NOW, alerts: [{ id: "x", text: "a", lines: ["C1"], stops: [], periods: [] }] }, NOW, inModel)).not.toBeNull();
  });

  it("puts apart the ones that only name stations, and only of the model", () => {
    const now = shown(
      entity("lift", "Ascensor averiado", [{ stopId: "18101" }, { stopId: "99999" }]),
      entity("far", "Ascensor averiado", [{ stopId: "35009" }]),
      entity("asturias", "Obras", [{ routeId: "20T0001C1" }, { stopId: "18000" }]),
    );
    expect(now).toMatchObject({ available: true, lines: [], stations: [{ id: "lift", stops: ["18101"] }] });
  });

  it("is nothing without alerts (RF-32), and not available with an old feed or none (RF-33)", () => {
    expect(shown()).toBeNull();
    expect(alertsNow({ ts: NOW - 600, alerts: [] }, NOW, inModel)).toBeNull();
    expect(alertsNow({ ts: NOW - 601, alerts: [] }, NOW, inModel)).toEqual({ available: false });
    expect(alertsNow(null, NOW, inModel)).toEqual({ available: false });
  });
});
