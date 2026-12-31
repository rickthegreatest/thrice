/** MCP over streamable HTTP: the one line an agent needs. Stateless, JSON responses. */
import { ask, knownKinds, Oops, result, TOPICS, wait } from './core.ts';
import { makeToken } from './auth.ts';
import type { Row } from './db.ts';

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const HOLD = 45_000;   // shorter than the usual 60s client timeout

const instructions = `Thrice puts your questions in front of the right person on the team and brings back the answer.
Use the "ask" tool whenever you would otherwise stop, guess, or wait for a person. Typical moments:
- the brief leaves something open that users will notice (what happens when someone cancels halfway?)
- there are two good ways to do it, or two versions exist and someone should pick by looking (upload both with "picture" first)
- the answer is policy, not code: a library's license, storing personal data, spending money
- you are stuck or burning budget, and going on may be a waste
- your work collides with another agent's
- a plan, a merge or a release needs a yes
Do not ask what the code, the docs or a quick test can tell you, or what you can safely decide yourself.
Do not end your turn with a question in the chat: the person who can answer is usually not watching this session. Ask it here instead.
Never guess an answer that is still waiting. Carry on with work that does not depend on it, then call "check".`;

const tools = (ws: string) => {
  const known = knownKinds(ws);
  return [{
    name: 'ask',
    description: `Ask the team one question and get their answer. Returns the answer, or status "waiting" with an id for the "check" tool. Thrice looks at what equal answers have in common, and can then answer such questions right away, so be honest and consistent about the kind and the facts.${known ? ` Kinds this team already uses, with their options (reuse the exact words when they fit): ${known}.` : ''}`,
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', maxLength: 300, description: 'One short, plain question that a colleague outside the code can answer. Name the specific thing it is about.' },
        kind: { type: 'string', maxLength: 80, description: 'What sort of question this is, as a slug: "use-library", "store-personal-data", "keep-trying", "plan-sign-off". Put what differs from case to case in "facts", not here.' },
        facts: { type: 'object', additionalProperties: { type: 'string', maxLength: 60 }, maxProperties: 4, description: 'What the answer hinges on, as 1 to 4 short pairs that will come back in later questions: {"license":"MIT"}, {"data":"birthday"}, {"touches":"docs only"}. Reuse the same names and wording. No names of files, people or versions. State only what you checked. Leave it out for one-off choices.' },
        undo: { type: 'string', enum: ['easy', 'hard'], description: 'Can the result be reversed quickly and completely? "hard" for releases, deletions, money, messages to customers, data changes, security, or if unsure. Hard ones always go to a person.' },
        project: { type: 'string', maxLength: 80, description: 'Repository or product name.' },
        topic: { type: 'string', enum: [...TOPICS], description: 'Who knows the answer.' },
        options: { type: 'array', items: { type: 'string', maxLength: 60 }, minItems: 2, maxItems: 4, description: 'Short answers to tap. Put the one you recommend first. Defaults to Yes / No.' },
        pictures: { type: 'array', items: { type: 'string' }, description: 'Optional. One picture id per option, in the same order, for questions people answer by looking. Get the ids from the "picture" tool.' },
        detail: { type: 'string', maxLength: 1200, description: 'Optional. What the person needs to know to decide, in one or two sentences.' },
        link: { type: 'string', maxLength: 600, description: 'Optional. Where to look: pull request, preview, document.' },
      },
      required: ['question', 'kind', 'undo', 'project', 'topic'],
    },
  }, {
    name: 'picture',
    description: 'Get a one-time address to upload a screenshot or image, to show in a question. Run the command it returns with your file; it prints the picture id. Call this once per picture.',
    inputSchema: { type: 'object', properties: {} },
  }, {
    name: 'check',
    description: 'Get the answer to a question that was still waiting. Holds for up to 45 seconds in case the answer is about to arrive.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  }];
};

const say = (r: Row) => {
  const next = r.status === 'waiting' ? 'Nobody has answered yet. Do not guess. Carry on with other work and call "check" with this id later.'
    : r.status === 'dropped' ? 'The team dismissed this question: it no longer matters. Do not do the thing you asked about.' : undefined;
  return { content: [{ type: 'text', text: JSON.stringify(next ? { ...r, next } : r) }] };
};

export async function mcp(key: Row, msg: any, signal: AbortSignal, address: string): Promise<object | null> {
  const id = msg?.id;
  if (msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string') return { jsonrpc: '2.0', id: id ?? null, error: { code: -32600, message: 'Invalid request' } };
  if (id === undefined) return null;
  const ok = (value: object) => ({ jsonrpc: '2.0', id, result: value });
  const p = msg.params ?? {};
  switch (msg.method) {
    case 'initialize':
      return ok({ protocolVersion: VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'thrice', version: '1.0.0' }, instructions });
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: tools(key.ws) });
    case 'tools/call':
      try {
        if (p.name === 'ask') return ok(say(result(await wait(key.ws, ask(key.ws, p.arguments ?? {}, key.name).id, HOLD, signal))));
        if (p.name === 'picture') return ok({ content: [{ type: 'text', text: `curl -sS -T YOUR_FILE.png ${address}/p/${makeToken('picture', key.ws, null, 15 * 60_000)}` }] });
        if (p.name === 'check') return ok(say(result(await wait(key.ws, String(p.arguments?.id ?? ''), HOLD, signal))));
        return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Unknown tool' } };
      } catch (e) {
        if (e instanceof Oops) return ok({ isError: true, content: [{ type: 'text', text: e.message }] });
        throw e;
      }
    default: return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } };
  }
}
