import type { FlightDependencies, FlightJob } from '../flight/ports.ts';
import type {
  CrawlJob,
  EmailState,
  JobKind,
  PropertyDependencies,
  PropertyStore,
  ValidationSummary,
} from '../property/ports.ts';

export type CommandKind = JobKind | 'worker';
export type JobState = 'succeeded' | 'partial' | 'failed';
export type WorkerJob = CrawlJob | FlightJob;

export type JobResult = {
  job_id: string | null;
  state: JobState | 'idle' | 'busy';
  summary: string;
  validation?: ValidationSummary;
};

type ScheduleResult = { outcome: string; scheduled_at?: string };

export interface WorkerStore extends PropertyStore {
  activeJobId?(): Promise<string | null>;
  schedule?(): Promise<ScheduleResult>;
  scheduleTogether?(): Promise<ScheduleResult | null>;
  claim(kind: CommandKind, flightsEnabled?: boolean): Promise<WorkerJob | null>;
  renew(run: WorkerJob): Promise<unknown>;
  finish(
    run: WorkerJob,
    state: JobState,
    email: EmailState,
    error?: string,
  ): Promise<unknown>;
  heartbeat(): Promise<unknown>;
}

export type WorkerDependencies = PropertyDependencies & {
  flights?: FlightDependencies;
  schedule?: WorkerStore['schedule'];
  scheduleTogether?: WorkerStore['scheduleTogether'];
  store: WorkerStore;
};
