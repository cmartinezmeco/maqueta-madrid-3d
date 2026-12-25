/**
 * Keeps the trains up to date: asks for a snapshot every 20 s while the page
 * is in sight, loads the schedule of the day and tells the page what to draw.
 * All the decisions are in core/live.ts; here are only the requests and timers.
 */
import { FleetSender } from "../core/fleetMessage.js";
import { needsPast, NEW_VISIT, onFailure, onHide, onOffline, onReading, onTick, statusOf, type Live, type Timetables } from "../core/live.js";
import { PathBuilder } from "../core/placement.js";
import type { Reading } from "../core/reading.js";
import { copyDay, daysToLoad, keepGoing, serviceStatus, type ScheduleDay } from "../core/schedule.js";
import { TripBook } from "../core/tracking.js";
import type { FromWorker } from "./messages.js";
import { Unreachable, type Source } from "./source.js";

export const POLL_MS = 20_000;
/** A first failure is checked again soon, to tell a hiccup from a cut. */
export const RETRY_MS = 5_000;
const TICK_MS = 1_000;

export class Engine {
  private live: Live = NEW_VISIT;
  private tables: Timetables | null = null;
  private loadedDays = "";
  private paths: PathBuilder | null = null;
  private sender: FleetSender | null = null;
  private namesAsked = false;
  private visible = false;
  private polling = false;
  private nextPoll: ReturnType<typeof setTimeout> | undefined;
  private ticker: ReturnType<typeof setInterval> | undefined;
  /** Undefined without alerts, null before the first answer. */
  private alertsTs: number | null | undefined = null;
  private lastStatus = "";
  private lastFleet: Live["fleet"] | null = null;

  constructor(
    private readonly source: Source,
    private readonly post: (message: FromWorker) => void,
  ) {}

  setVisible(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    clearTimeout(this.nextPoll);
    clearInterval(this.ticker);
    if (visible) {
      this.change(onTick(this.live, this.tables, Date.now())); // how old everything is by now
      this.ticker = setInterval(() => this.change(onTick(this.live, this.tables, Date.now())), TICK_MS);
      void this.poll();
    } else {
      this.change(onHide(this.live, Date.now()));
    }
  }

  /** What the device says about its network. */
  setOnline(online: boolean): void {
    if (!this.visible) return;
    if (online) void this.poll();
    else this.change(onOffline(this.live, this.tables, Date.now()));
  }

  private async poll(): Promise<void> {
    clearTimeout(this.nextPoll);
    if (this.polling) return; // it sets the next one when it ends
    this.polling = true;
    const sentAtMs = Date.now();
    void this.loadNames();
    try {
      const answer = this.source.snapshot().then((reading) => ({ reading, receivedAtMs: Date.now() }));
      const [{ reading, receivedAtMs }, past] = await Promise.all([answer, this.loadPast(), this.tryTracks()]);
      // While the page is hidden nothing is applied: coming back asks again.
      if (this.visible) await this.apply(reading, past, { sentAtMs, receivedAtMs });
    } catch (error) {
      if (!(error instanceof Unreachable)) console.warn("snapshot:", error);
      this.change(onFailure(this.live, error instanceof Unreachable ? "unreachable" : "unusable", this.tables, Date.now()));
    }
    this.polling = false;
    if (!this.visible) return;
    const { failed, unplaced } = this.live;
    const wait = failed === 1 || (failed === 0 && unplaced === 1) ? RETRY_MS : POLL_MS - (Date.now() - sentAtMs);
    this.nextPoll = setTimeout(() => void this.poll(), Math.max(0, wait));
  }

  private async apply(reading: Reading, past: Reading[], times: { sentAtMs: number; receivedAtMs: number }): Promise<void> {
    const now = reading.serverTimeMs / 1000;
    const alerts = reading.alerts ?? null;
    if (alerts?.ts !== this.alertsTs) {
      this.alertsTs = alerts?.ts;
      this.post({ type: "alerts", feed: alerts });
    }
    try {
      if (this.paths) await this.loadSchedule(now);
    } catch (error) {
      // The days already loaded still serve; if there are none, it is tried again with the next snapshot.
      console.warn("schedule:", error);
    }
    if (this.visible) this.change(onReading(this.live, reading, { ...times, appliedAtMs: Date.now() }, this.tables, past, this.paths ? "schedule" : "tracks"));
  }

  private async loadPast(): Promise<Reading[]> {
    if (!needsPast(this.live)) return [];
    try {
      return await this.source.past();
    } catch (error) {
      console.warn("recent positions:", error);
      return []; // the trains start from still
    }
  }

  /** Without the tracks there are data all the same, and the notice says what is missing. */
  private async tryTracks(): Promise<void> {
    try {
      await this.loadTracks();
    } catch (error) {
      console.warn("tracks:", error);
    }
  }

  private async loadTracks(): Promise<void> {
    if (this.paths) return;
    const [tracks, outline] = await Promise.all([this.source.tracks(), this.source.outline()]);
    this.paths = new PathBuilder(tracks, outline);
    this.sender = new FleetSender(tracks);
    this.post({ type: "tracks", tracks });
  }

  /** The names of the stations are only for the texts: the trains do not wait for them. */
  private async loadNames(): Promise<void> {
    if (this.namesAsked) return;
    this.namesAsked = true;
    try {
      this.post({ type: "stations", stations: await this.source.stations() });
    } catch (error) {
      console.warn("station names:", error);
      this.namesAsked = false; // again with the next snapshot
    }
  }

  /** The days in service now, loaded again when another one begins. */
  private async loadSchedule(now: number): Promise<void> {
    if (this.tables && this.daysWanted(now) === this.loadedDays) return;
    const published = await this.source.scheduleIndex();
    const index = keepGoing(published, now);
    const dates = daysToLoad(index, now);
    const days: ScheduleDay[] = await Promise.all(
      dates.map(async (date) => {
        const { copyOf } = index.days.find((day) => day.date === date)!;
        return copyOf ? copyDay(await this.source.scheduleDay(copyOf), date) : this.source.scheduleDay(date);
      }),
    );
    this.daysWanted = (at) => daysToLoad(keepGoing(published, at), at).join();
    this.loadedDays = dates.join();
    this.tables = { book: new TripBook(days, this.paths!), serviceAt: (at) => serviceStatus(keepGoing(published, at), at) };
  }
  private daysWanted: (now: number) => string = () => "";

  /** Take the new state and tell the page what is different in it. */
  private change(live: Live): void {
    this.live = live;
    const { notice, look } = statusOf(live, this.tables, Date.now());
    const status = { offsetMs: live.clock?.offsetMs ?? null, feedTs: live.feedTs, notice, look, stillAt: live.stillAt };
    const text = JSON.stringify(status);
    const moved = live.fleet !== this.lastFleet && this.sender;
    if (!moved && text === this.lastStatus) return;
    this.lastStatus = text;
    this.lastFleet = live.fleet;
    this.post({ type: "state", ...status, ...(moved ? { fleet: this.sender!.pack(live.fleet) } : {}) });
  }
}
