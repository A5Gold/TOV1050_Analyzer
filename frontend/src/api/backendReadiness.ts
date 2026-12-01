import { createContext, useContext } from 'react';

export type BackendReadiness = 'connecting' | 'ready' | 'offline' | 'unknown';

export const BACKEND_HEALTH_URL = __TOV1050_BACKEND_HEALTH_URL__;

export const BackendReadinessContext = createContext<BackendReadiness>('unknown');

export function useBackendReadiness(): BackendReadiness {
  return useContext(BackendReadinessContext);
}
