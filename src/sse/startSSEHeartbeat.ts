import { sseBroker } from './sseBroker';

export function startSSEHeartbeat(intervalMs = 20000) {
  setInterval(() => {
    sseBroker.ping();
  }, intervalMs);
}
