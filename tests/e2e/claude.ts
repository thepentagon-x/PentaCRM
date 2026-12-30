/** A pretend Claude for the browser tests. What it answers depends on what it is asked for. */
import { createServer } from 'node:http';
import { fakeClaude, refuse, say, use, type Reply, type Sent } from '../../apps/api/tests/claude';

export const DRAFT = 'Hello, thank you for your message. The price is [add: price]. Shall we talk on Tuesday?';

function answer({ system, messages }: Sent): Reply {
  const task = system?.[0]?.text ?? '';
  const said = JSON.stringify(messages.at(-1)?.content);
  if (said.includes('expired key')) return refuse(401, 'authentication_error');
  if (task.includes('Write a message')) return say(DRAFT);
  if (task.includes('Sort one new enquiry')) return say('{"label":"hot","reason":"Asks for a call this week"}');
  if (task.includes('Summarise the record')) return say('**Now:** waiting for our offer.\n\n- Asked for a price');
  if (task.includes('plan for today')) return say('Nothing is urgent today.');
  if (task.includes('one automation'))
    return say(
      JSON.stringify({
        automation: {
          name: 'Call new leads',
          trigger: 'lead.created',
          steps: [{ type: 'create_task', title: 'Call them', dueInHours: 2, priority: 'HIGH' }],
          isEnabled: true,
        },
        explanation: 'Adds a task to call each new lead within 2 hours.',
        questions: [],
        notPossible: ['Send a text message'],
      }),
    );
  if (said.includes('tool_result')) return say('I prepared a task. Please confirm below.');
  if (said.includes('Remind me')) return use(['propose_task', { title: 'Call Ana', dueAt: '2031-05-02T10:00' }]);
  return say('You have **three** open leads.');
}

export async function startClaude(): Promise<string> {
  const { fetch } = fakeClaude(answer);
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (part) => (body += part));
    request.on('end', () => {
      void fetch('http://claude', { method: 'POST', body }).then(async (reply) => {
        response.writeHead(reply.status, Object.fromEntries(reply.headers)).end(await reply.text());
      });
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The pretend Claude did not start');
  return `http://127.0.0.1:${address.port}`;
}
