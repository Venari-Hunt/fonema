/** Types for bug-report.js (what each option means is written there). */
type Lazy = string | (() => string | Promise<string>);
export type BugReportOptions = {
  button: HTMLElement; app: string; version?: Lazy; os?: Lazy; place?: () => string; log?: (() => string | Promise<string>) | null;
  capture?: (() => Promise<Blob | string | null>) | null; clicks?: (names: string[]) => string[]; sheet?: boolean; text?: Record<string, unknown>; icon?: (name: 'x' | 'eye' | 'eye-off' | 'chevron-right' | 'circle-check' | 'clock') => string;
};
export type BugReportForm = { open(words?: string): Promise<void>; close(): void; destroy(): void; el: HTMLElement };
declare global { interface Window { BugReport: { attach(options: BugReportOptions): BugReportForm; flush(): Promise<void>; scrub(text: string): string } } }
