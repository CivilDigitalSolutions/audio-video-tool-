export interface HostedModel {
  repo: string;
  revision: string;
  /** Size in bytes, then SHA-256. */
  files: Record<string, [number, string]>;
}
export const models: HostedModel[];
export function modelDir(model: Pick<HostedModel, 'repo' | 'revision'>): string;
