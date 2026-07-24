import type { Actor } from '../domain/models.js';

export type ApiVariables = {
  actor: Actor;
  accessToken: string;
  requestId: string;
};

export type ApiEnv = {
  Variables: ApiVariables;
};
