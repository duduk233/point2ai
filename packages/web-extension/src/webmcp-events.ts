/** Events between the MAIN-world WebMCP bridge and the isolated content script. */
export const WEBMCP_REQUEST_EVENT = 'point2ai:webmcp-request';
export const WEBMCP_RESPONSE_EVENT = 'point2ai:webmcp-response';

export type WebMcpAction = 'push_overlay' | 'clear_overlay' | 'get_annotations';

export interface WebMcpRequestDetail {
  requestId?: string;
  action?: WebMcpAction;
  payload?: Record<string, unknown>;
}
