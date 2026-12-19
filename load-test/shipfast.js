import http from 'k6/http';
import { check } from 'k6';

// Target base URL is passed with -e BASE_URL=... (default: the in-cluster service).
const BASE_URL = __ENV.BASE_URL || 'http://shipfast-app';

export const options = {
  scenarios: {
    steady: {
      executor: 'constant-vus',
      vus: Number(__ENV.VUS || 20),
      duration: __ENV.DURATION || '60s',
    },
  },
  // SLOs expressed as pass/fail thresholds.
  thresholds: {
    http_req_failed: ['rate<0.01'],      // availability SLI: under 1% errors
    http_req_duration: ['p(95)<300'],    // latency SLI: 95% of requests under 300 ms
  },
};

export default function () {
  const res = http.get(`${BASE_URL}/health`);
  check(res, { 'status is 200': (r) => r.status === 200 });
}
