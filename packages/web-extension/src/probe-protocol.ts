import type { ProbedSource } from './source-resolver.js';

/** Events between the isolated content script and the MAIN-world page probe. */
export const PROBE_REQUEST_EVENT = 'point2ai:probe-element';
export const PROBE_RESPONSE_EVENT = 'point2ai:probe-element-result';
/** Dispatched on an <iframe> so the probe also listens inside its document. */
export const PROBE_ATTACH_EVENT = 'point2ai:probe-attach';

export interface ProbeRequestDetail {
  requestId: string;
}

export interface ProbeResponseDetail {
  requestId: string;
  source?: ProbedSource;
}
