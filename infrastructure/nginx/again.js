// Holds a request for about eight seconds while no copy of a service answers, instead of failing it at once.
// Nginx allows ten internal steps for a request and each turn takes two, so there can be only four.
const WAITS = [500, 1500, 3000, 3000];

async function wait(r) {
  const tries = r.variables.upstream_connect_time || '';
  // A time means that a copy took the request. It may have done the work, so only reading is tried again, and not after
  // a long wait for an answer.
  const isTaken = /\d/.test(tries) && (!/^(GET|HEAD)$/.test(r.method) || Number(r.variables.request_time) > 10);
  const turn = tries.split(' : ').length - 1;
  if (!isTaken && turn < WAITS.length) {
    await new Promise((resolve) => setTimeout(resolve, WAITS[turn]));
    return r.internalRedirect('@again');
  }
  const message = 'The CRM is not answering right now. Try again in a minute.';
  r.headersOut['Retry-After'] = '10';
  r.headersOut['Cache-Control'] = 'no-store';
  if (r.variables.service === 'api') {
    r.headersOut['Content-Type'] = 'application/json; charset=utf-8';
    return r.return(503, JSON.stringify({ error: { code: 'UNAVAILABLE', message } }));
  }
  r.headersOut['Content-Type'] = 'text/plain; charset=utf-8';
  r.return(503, message);
}

export default { wait };
