import type {
  ModelAttemptOutcome, ModelAttemptPurpose, ModelProgressKind, MonitorModelPhase,
} from "../shared/contracts.js";
import type { ModelActivityRecord, ModelActivityStore } from "./model-activity-store.js";
import type { ModelTransportProgress } from "./model-retry.js";

const sampleIntervalMs = 5_000;

class ActivityInterval {
  readonly record: ModelActivityRecord;
  private readonly started = performance.now();
  private checkpoint = this.started;

  constructor(seed: Pick<ModelActivityRecord, "id" | "kind" | "purpose" | "parentId" | "retryOf">,
    private readonly save: (record: ModelActivityRecord) => void) {
    const startedAt = new Date().toISOString();
    this.record = {
      ...seed, revision: 0, startedAt, sampledAt: startedAt, endedAt: null, elapsedMs: 0,
      requests: null, responseHeadersAt: null, outcome: null,
      firstProgressAt: null, firstProgressKind: null, lastProgressAt: null, lastProgressKind: null,
    };
    save(this.record);
  }

  sample(force: boolean) {
    const current = performance.now();
    if (!force && current - this.checkpoint < sampleIntervalMs) return;
    this.checkpoint = current;
    this.record.sampledAt = this.record.endedAt ?? new Date().toISOString();
    this.record.elapsedMs = Math.round(Math.max(0, current - this.started));
    this.record.revision++;
    this.save(this.record);
  }

  finish(outcome: ModelActivityRecord["outcome"]) {
    if (this.record.endedAt) return;
    this.record.outcome = outcome;
    this.record.endedAt = new Date().toISOString();
    this.sample(true);
  }
}

export class ModelActivityCollector {
  private sequence = 0;
  private compaction?: ActivityInterval;
  private retry?: ActivityInterval;
  private summaryRetry?: ActivityInterval;
  private lastTurn?: number;
  private lastSummary?: number;

  constructor(private readonly store: ModelActivityStore,
    private readonly owner: { taskId: string; executionId: string }) {
    store.register(owner);
  }

  private open(kind: ModelActivityRecord["kind"], purpose: ModelAttemptPurpose | null, parentId: number | null, retryOf: number | null = null) {
    return new ActivityInterval({ id: ++this.sequence, kind, purpose, parentId, retryOf },
      row => this.store.write(this.owner, row));
  }

  startCompaction() {
    this.compaction = this.open("compaction", null, null);
    this.lastSummary = undefined;
  }

  finishCompaction(outcome: NonNullable<MonitorModelPhase["outcome"]>) {
    this.summaryRetry?.finish(outcome);
    this.summaryRetry = undefined;
    this.compaction?.finish(outcome);
    this.compaction = undefined;
  }

  scheduleRetry(summary: boolean) {
    const parent = summary ? this.lastSummary : this.lastTurn;
    const phase = this.open("sdk_retry", null, parent ?? null);
    if (summary) this.summaryRetry = phase;
    else this.retry = phase;
  }

  finishRetry(summary: boolean) {
    const phase = summary ? this.summaryRetry : this.retry;
    phase?.finish("cancelled"); // A scheduled wait that did not lead to another request.
    if (summary) this.summaryRetry = undefined;
    else this.retry = undefined;
  }

  get willRetryTurn() {
    return !!this.retry;
  }

  startAttempt(purpose: ModelAttemptPurpose, turn: boolean) {
    if (!turn && this.compaction) purpose = "compaction";
    const retry = turn ? this.retry : this.summaryRetry;
    const interval = this.open("attempt", purpose, turn ? null : this.compaction?.record.id ?? null,
      retry?.record.parentId ?? null);
    retry?.finish("completed");
    if (turn) {
      this.retry = undefined;
      this.lastTurn = interval.record.id;
    } else {
      this.summaryRetry = undefined;
      this.lastSummary = interval.record.id;
    }

    let waiting: ActivityInterval | undefined;
    return {
      retryOf: interval.record.retryOf,
      transport: (event: ModelTransportProgress) => {
        if (event === "request") {
          interval.record.requests = (interval.record.requests ?? 0) + 1;
          waiting?.finish("completed");
          waiting = undefined;
          interval.sample(true);
        } else if (event === "response_headers") {
          interval.record.responseHeadersAt ??= new Date().toISOString();
          interval.sample(true);
        } else {
          waiting = this.open("http_503", null, interval.record.id);
        }
      },
      progress: (kind: ModelProgressKind) => {
        const first = interval.record.firstProgressAt === null;
        const at = new Date().toISOString();
        interval.record.firstProgressAt ??= at;
        interval.record.firstProgressKind ??= kind;
        interval.record.lastProgressAt = at;
        interval.record.lastProgressKind = kind;
        interval.sample(first);
      },
      finish: (outcome: ModelAttemptOutcome) => {
        waiting?.finish(outcome === "cancelled" ? "cancelled" : "failed");
        interval.finish(outcome);
      },
    };
  }
}
