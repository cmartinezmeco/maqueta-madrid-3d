/**
 * The alerts of Renfe that concern the Cercanías of Madrid (RF-31 to RF-33).
 * Renfe sends them without a title: a text, the lines or the stations, and
 * when they start, which may be days ahead.
 */
import { isMadrid } from "./madrid.js";

/** Older than this, the alerts are given as not available (RF-33). */
export const ALERTS_LOST_S = 10 * 60;

export interface Alert {
  id: string;
  text: string;
  /** Lines of Madrid it names, such as «C5», in order. */
  lines: string[];
  /** The stations it names, of any city. */
  stops: string[];
  /** When it applies, in Unix seconds; null where it has no limit. No periods means always. */
  periods: [from: number | null, to: number | null][];
}

export interface AlertsFeed {
  /** Time of the feed. */
  ts: number;
  alerts: Alert[];
}

/** 64-bit times come from the decoder as an object. */
type Time = number | { toNumber(): number } | null;

export interface AlertEntity {
  id?: string | null;
  alert?: {
    activePeriod?: { start?: Time; end?: Time }[] | null;
    informedEntity?: { routeId?: string | null; stopId?: string | null }[] | null;
    descriptionText?: { translation?: { text?: string | null; language?: string | null }[] | null } | null;
  } | null;
}

const seconds = (time: Time | undefined): number | null => (typeof time === "object" ? time?.toNumber() : time) || null;

const byNumber = (a: string, b: string) => a.localeCompare(b, "es", { numeric: true });

const unique = (values: (string | null | undefined)[]) =>
  [...new Set(values.map((value) => value?.trim()).filter((value) => !!value))] as string[];

/** Without padding, nor the tag that repeats the line («#MadC5»), which goes apart. */
export const cleanText = (text: string): string =>
  text
    .replace(/^\s*#Mad\w*\s*/, "")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();

/** The alerts that name lines of Madrid, or only stations: which ones are of the model is known later. */
export function readAlerts(entities: AlertEntity[]): Alert[] {
  return entities.flatMap(({ id, alert }): Alert[] => {
    const informed = alert?.informedEntity ?? [];
    const routes = unique(informed.map(({ routeId }) => routeId));
    const translations = alert?.descriptionText?.translation ?? [];
    const spanish = translations.find(({ language }) => language === "es") ?? translations[0];
    const text = cleanText(spanish?.text ?? "");
    if (!text || !id || (routes.length > 0 && !routes.some(isMadrid))) return [];
    return [{
      id,
      text,
      lines: unique(routes.filter(isMadrid).map((route) => /C\d+[a-z]?$/.exec(route)?.[0])).sort(byNumber),
      stops: unique(informed.map(({ stopId }) => stopId)),
      periods: (alert?.activePeriod ?? []).map(({ start, end }) => [seconds(start), seconds(end)]),
    }];
  });
}

const isCurrent = ({ periods }: Alert, now: number): boolean =>
  periods.length === 0 || periods.some(([from, to]) => (from ?? 0) <= now && now < (to ?? Infinity));

export type AlertsShown =
  | { available: false }
  | { available: true; ts: number; lines: Alert[]; stations: Alert[] };

/**
 * What the panel shows, or null if there is nothing to tell (RF-32).
 * `inModel` says whether a station is inside the model.
 */
export function alertsNow(feed: AlertsFeed | null, now: number, inModel: (stopId: string) => boolean): AlertsShown | null {
  if (!feed || now - feed.ts > ALERTS_LOST_S) return { available: false };
  const current = feed.alerts.filter((alert) => isCurrent(alert, now));
  const lines = current.filter((alert) => alert.lines.length > 0);
  const stations = current
    .filter((alert) => alert.lines.length === 0)
    .map((alert) => ({ ...alert, stops: alert.stops.filter(inModel) }))
    .filter((alert) => alert.stops.length > 0);
  return lines.length + stations.length > 0 ? { available: true, ts: feed.ts, lines, stations } : null;
}
