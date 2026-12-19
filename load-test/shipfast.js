import http from 'k6/http';
import { check } from 'k6';

// The agreement we are testing (the SLA):
//   ShipFast must serve TARGET_TPS requests per second
//   with p95 latency under 300 ms and under 1% errors.
//
// MODE=target (default): hold exactly TARGET_TPS for 3 minutes. Pass = agreement met.
// MODE=stress: ramp far above the target to find the limit and trigger the autoscaler.
//
// Run:  k6 run shipfast.js -e BASE_URL=http://localhost:8080 -e TARGET_TPS=250 -e MODE=target
const BASE_URL = __ENV.BASE_URL || 'http://shipfast-app';
const TARGET = Number(__ENV.TARGET_TPS || 250);
const MODE = __ENV.MODE || 'target';
const STRESS_MAX = Number(__ENV.STRESS_MAX || TARGET * 10);

// Open model: k6 starts requests at a fixed RATE whatever the app does, which is
// the right way to test "can we serve N requests per second".
const scenarios = {
  target: {
    executor: 'ramping-arrival-rate',
    startRate: Math.round(TARGET * 0.2),
    timeUnit: '1s',
    preAllocatedVUs: 50,
    maxVUs: 1000,
    stages: [
      { target: TARGET, duration: '30s' },   // warm up to the agreed rate
      { target: TARGET, duration: '3m' },    // hold it: this is the proof
    ],
  },
  stress: {
    executor: 'ramping-arrival-rate',
    startRate: TARGET,
    timeUnit: '1s',
    preAllocatedVUs: 100,
    maxVUs: 2000,
    stages: [
      { target: TARGET, duration: '30s' },
      { target: Math.round(STRESS_MAX / 2), duration: '1m' },
      { target: STRESS_MAX, duration: '1m' },
      { target: STRESS_MAX, duration: '4m' }, // hold while the autoscaler reacts
    ],
  },
};

export const options = {
  scenarios: { [MODE]: scenarios[MODE] },
  thresholds: {
    http_req_failed: ['rate<0.01'],          // availability SLI
    http_req_duration: ['p(95)<300'],        // latency SLI
    dropped_iterations: ['count<1'],         // k6 could not keep up = rate not delivered
  },
};

// What ShipFast really serves: the web page, the API and the health endpoint.
export default function () {
  const r = Math.random();
  let res;
  if (r < 0.5) res = http.get(`${BASE_URL}/`, { tags: { page: 'home' } });
  else if (r < 0.9) res = http.get(`${BASE_URL}/api/info`, { tags: { page: 'info' } });
  else res = http.get(`${BASE_URL}/health`, { tags: { page: 'health' } });
  check(res, { 'status is 200': (x) => x.status === 200 });
}
